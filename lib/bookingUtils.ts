import { Booking, SuitKey } from './types';
import { SUITS } from './constants';
import { getTodayIST, getCurrentYearIST, shiftISODate } from './dateUtils';

export function isExemptRentMode(mode?: string): boolean {
  const m = (mode || '').trim().toUpperCase();
  return ['GOVT', 'VIP', 'FREE', 'COMPLIMENTARY', 'AS PER APPLICABLE', 'AS_PER_APPLICABLE'].includes(m);
}

export function isMaintenanceBooking(b?: Booking | null): boolean {
  if (!b) return false;
  return (b.status || '').toUpperCase() === 'MAINTENANCE' || !!b.is_maintenance;
}

/**
 * Splits a full raw name into { title, cleanName } using common honorifics.
 */
export function splitGuestNameHonorific(rawName: string): { title: string; cleanName: string } {
  if (!rawName) return { title: 'श्री', cleanName: '' };
  const trimmed = rawName.trim();
  const match = trimmed.match(/^(श्रीमती|सुश्री|डॉ०|डाॅ०|डा०|डॉक्टर|Dr\.?|Mrs\.?|Ms\.?|Mr\.?|Shri|श्री|Prof\.?|Capt\.?|Col\.?)\s*(.*)$/i);
  if (match) {
    let t = match[1];
    if (/^(श्रीमती|Mrs\.?)/i.test(t)) t = 'श्रीमती';
    else if (/^(सुश्री|Ms\.?)/i.test(t)) t = 'सुश्री';
    else if (/^(डॉ०|डाॅ०|डा०|डॉक्टर|Dr\.?)/i.test(t)) t = 'डॉ०';
    else if (/^(श्री|Mr\.?|Shri)/i.test(t)) t = 'श्री';
    return { title: t, cleanName: match[2]?.trim() || '' };
  }
  return { title: '', cleanName: trimmed };
}

/**
 * Formats guest name cleanly for display without forcing 'श्री'.
 */
export function formatGuestDisplayName(rawName: string): string {
  if (!rawName) return '';
  return rawName.trim();
}

// Generate unique sequential reference number e.g. POGH-2026-003
export function generateBookingRef(existingBookings: Booking[] = []): string {
  const currentYear = getCurrentYearIST();
  let maxNum = 0;

  (existingBookings || []).forEach((b) => {

    const ref = b.group_id || extractGroupIdFromNotes(b.notes);
    if (ref && ref.startsWith(`POGH-${currentYear}-`)) {
      const parts = ref.split('-');
      const num = parseInt(parts[2], 10);
      if (!isNaN(num) && num > maxNum) {
        maxNum = num;
      }
    }
  });

  const nextNum = maxNum + 1;
  return `POGH-${currentYear}-${String(nextNum).padStart(3, '0')}`;
}

// Generate auto dispatch number e.g. 003
export function generateDispatchNumber(existingBookings: Booking[] = []): string {
  let maxNum = 0;

  (existingBookings || []).forEach((b) => {
    const disp = b.dispatch_no || extractDispatchNoFromNotes(b.notes);
    if (disp) {
      const num = parseInt(disp, 10);
      if (!isNaN(num) && num > maxNum) {
        maxNum = num;
      }
    }
  });

  return String(maxNum + 1).padStart(3, '0');
}

/**
 * Extracts balanced JSON span and raw [META:{...}] tag range cleanly even if user remarks contain brackets or braces.
 */
function findMetaTagSpan(notes?: string): { start: number; end: number; jsonStr: string } | null {
  if (!notes) return null;
  const marker = '[META:{';
  const start = notes.lastIndexOf(marker);
  if (start === -1) return null;

  const jsonStart = start + 6; // points at '{'
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = jsonStart; i < notes.length; i++) {
    const ch = notes[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (!inString) {
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          const closingBracket = notes[i + 1] === ']' ? i + 2 : i + 1;
          return {
            start,
            end: closingBracket,
            jsonStr: notes.slice(jsonStart, i + 1),
          };
        }
      }
    }
  }
  return null;
}

function parseRawMetaJson(notes?: string): Record<string, any> | null {
  const span = findMetaTagSpan(notes);
  if (!span) return null;
  try {
    return JSON.parse(span.jsonStr);
  } catch {
    return null;
  }
}

function stripMetaTags(notes?: string): string {
  if (!notes) return '';
  let result = notes;
  let guard = 0;
  while (guard < 10) {
    const span = findMetaTagSpan(result);
    if (!span) break;
    result = (result.slice(0, span.start) + ' ' + result.slice(span.end)).trim();
    guard++;
  }
  return result.replace(/\[META:.*?\]/g, '').trim();
}

// Helpers to encode/decode metadata inside notes safely
export function encodeNotesWithMeta(
  notes: string,
  groupId: string,
  dispatchNo: string,
  checkInDate?: string,
  checkOutDate?: string,
  ratePerRoom?: number,
  foodAmount?: number,
  paymentMode?: string,
  collectedBy?: string,
  collectionNote?: string,
  expenditure?: number,
  bookingType?: 'STANDARD' | 'HOURLY',
  stayHours?: number,
  hourlyRate?: number,
  checkInTime?: string,
  checkOutTime?: string,
  bankAmount?: number,
  cashAmount?: number,
  rentPaymentMode?: string,
  foodPaymentMode?: string,
  expPaymentMode?: string,
  suit5Amount?: number
): string {
  const cleanNotes = stripMetaTags(notes);
  const metaObj: Record<string, any> = {
    group_id: groupId,
    dispatch_no: dispatchNo,
  };
  if (checkInDate) metaObj.check_in_date = checkInDate;
  if (checkOutDate) metaObj.check_out_date = checkOutDate;
  if (ratePerRoom && ratePerRoom > 0) metaObj.rate_per_room = ratePerRoom;
  if (foodAmount !== undefined && foodAmount >= 0) metaObj.food_amount = foodAmount;
  if (expenditure !== undefined && expenditure >= 0) metaObj.expenditure = expenditure;
  if (paymentMode) metaObj.payment_mode = paymentMode;
  if (rentPaymentMode) metaObj.rent_payment_mode = rentPaymentMode;
  if (foodPaymentMode) metaObj.food_payment_mode = foodPaymentMode;
  if (expPaymentMode) metaObj.exp_payment_mode = expPaymentMode;
  if (collectedBy) metaObj.collected_by = collectedBy;
  if (collectionNote) metaObj.collection_note = collectionNote;
  if (bookingType) metaObj.booking_type = bookingType;
  if (stayHours !== undefined && stayHours > 0) metaObj.stay_hours = stayHours;
  if (hourlyRate !== undefined && hourlyRate > 0) metaObj.hourly_rate = hourlyRate;
  if (checkInTime) metaObj.check_in_time = checkInTime;
  if (checkOutTime) metaObj.check_out_time = checkOutTime;
  if (bankAmount !== undefined && bankAmount >= 0) metaObj.bank_amount = bankAmount;
  if (cashAmount !== undefined && cashAmount >= 0) metaObj.cash_amount = cashAmount;
  if (suit5Amount !== undefined && suit5Amount > 0) metaObj.suit_5 = suit5Amount;

  const metaTag = `[META:${JSON.stringify(metaObj)}]`;
  return cleanNotes ? `${cleanNotes} ${metaTag}` : metaTag;
}

/**
 * Ensures suit_5 allocation is preserved in [META:...] inside notes even when
 * the database column suit_5 has not yet been added via migration.
 */
export function mergeSuiteMetaInNotes(notes: string | undefined, suit5Amount?: number): string {
  const existing = notes || '';
  const cleanNotes = stripMetaTags(existing);
  const metaObj: Record<string, any> = parseRawMetaJson(existing) || {};
  if (suit5Amount !== undefined && suit5Amount > 0) {
    metaObj.suit_5 = suit5Amount;
  } else if (suit5Amount === 0) {
    delete metaObj.suit_5;
    delete metaObj.suit5;
  }
  if (Object.keys(metaObj).length === 0) {
    return cleanNotes;
  }
  const metaTag = `[META:${JSON.stringify(metaObj)}]`;
  return cleanNotes ? `${cleanNotes} ${metaTag}` : metaTag;
}

// Structured metadata interface
export interface BookingMeta {
  groupId?: string;
  dispatchNo?: string;
  checkInDate?: string;
  checkOutDate?: string;
  ratePerRoom?: number;
  foodAmount?: number;
  expenditure?: number;
  paymentMode?: string;
  rentPaymentMode?: string;
  foodPaymentMode?: string;
  expPaymentMode?: string;
  bankAmount?: number;
  cashAmount?: number;
  collectedBy?: string;
  collectionNote?: string;
  bookingType?: 'STANDARD' | 'HOURLY';
  stayHours?: number;
  hourlyRate?: number;
  checkInTime?: string;
  checkOutTime?: string;
  suit5?: number;
}

export function parseBookingMeta(notes?: string): BookingMeta {
  const parsed = parseRawMetaJson(notes);
  if (parsed) {
    return {
      groupId: parsed.group_id || parsed.groupId || '',
      dispatchNo: parsed.dispatch_no || parsed.dispatchNo || '',
      checkInDate: parsed.check_in_date || parsed.checkInDate || '',
      checkOutDate: parsed.check_out_date || parsed.checkOutDate || '',
      ratePerRoom: Number(parsed.rate_per_room || parsed.ratePerRoom) || 0,
      foodAmount: parsed.food_amount !== undefined ? Number(parsed.food_amount) : undefined,
      expenditure: parsed.expenditure !== undefined ? Number(parsed.expenditure) : undefined,
      paymentMode: parsed.payment_mode || undefined,
      rentPaymentMode: parsed.rent_payment_mode || parsed.rentPaymentMode || undefined,
      foodPaymentMode: parsed.food_payment_mode || parsed.foodPaymentMode || undefined,
      expPaymentMode: parsed.exp_payment_mode || parsed.expPaymentMode || undefined,
      bankAmount: parsed.bank_amount !== undefined ? Number(parsed.bank_amount) : undefined,
      cashAmount: parsed.cash_amount !== undefined ? Number(parsed.cash_amount) : undefined,
      collectedBy: parsed.collected_by || undefined,
      collectionNote: parsed.collection_note || undefined,
      bookingType: parsed.booking_type === 'HOURLY' ? 'HOURLY' : 'STANDARD',
      stayHours: Number(parsed.stay_hours) || 0,
      hourlyRate: Number(parsed.hourly_rate) || 0,
      checkInTime: parsed.check_in_time || parsed.checkInTime || undefined,
      checkOutTime: parsed.check_out_time || parsed.checkOutTime || undefined,
      suit5: parsed.suit_5 !== undefined ? Number(parsed.suit_5) : (parsed.suit5 !== undefined ? Number(parsed.suit5) : undefined),
    };
  }
  return {};
}

export function extractGroupIdFromNotes(notes?: string): string {
  const parsed = parseRawMetaJson(notes);
  return parsed ? (parsed.group_id || parsed.groupId || '') : '';
}

export function extractDispatchNoFromNotes(notes?: string): string {
  const parsed = parseRawMetaJson(notes);
  return parsed ? (parsed.dispatch_no || parsed.dispatchNo || '') : '';
}

export function extractCheckInDateFromNotes(notes?: string): string {
  const parsed = parseRawMetaJson(notes);
  return parsed ? (parsed.check_in_date || parsed.checkInDate || '') : '';
}

export function extractCheckOutDateFromNotes(notes?: string): string {
  const parsed = parseRawMetaJson(notes);
  return parsed ? (parsed.check_out_date || parsed.checkOutDate || '') : '';
}

export function extractRatePerRoomFromNotes(notes?: string): number {
  const parsed = parseRawMetaJson(notes);
  return parsed ? (Number(parsed.rate_per_room || parsed.ratePerRoom) || 0) : 0;
}

export function extractFoodAmountFromNotes(notes?: string): number {
  const parsed = parseRawMetaJson(notes);
  return parsed ? (Number(parsed.food_amount) || 0) : 0;
}

export function extractPaymentModeFromNotes(notes?: string): string {
  const parsed = parseRawMetaJson(notes);
  return parsed ? (parsed.payment_mode || 'CASH') : 'CASH';
}

export function extractCollectedByFromNotes(notes?: string): string {
  const parsed = parseRawMetaJson(notes);
  return parsed ? (parsed.collected_by || '') : '';
}

export function extractCollectionNoteFromNotes(notes?: string): string {
  const parsed = parseRawMetaJson(notes);
  return parsed ? (parsed.collection_note || '') : '';
}

export function extractExpenditureFromNotes(notes?: string): number {
  const parsed = parseRawMetaJson(notes);
  return parsed ? (Number(parsed.expenditure) || 0) : 0;
}

export function extractBookingTypeFromNotes(notes?: string): 'STANDARD' | 'HOURLY' {
  const parsed = parseRawMetaJson(notes);
  return parsed && parsed.booking_type === 'HOURLY' ? 'HOURLY' : 'STANDARD';
}

export function extractStayHoursFromNotes(notes?: string): number {
  const parsed = parseRawMetaJson(notes);
  return parsed ? (Number(parsed.stay_hours) || 0) : 0;
}

export function extractHourlyRateFromNotes(notes?: string): number {
  const parsed = parseRawMetaJson(notes);
  return parsed ? (Number(parsed.hourly_rate) || 0) : 0;
}

/**
 * Checks if a booking is an hourly / short stay booking.
 */
export function isHourlyBooking(b?: Booking | null): boolean {
  if (!b) return false;
  if (b.booking_type === 'HOURLY') return true;
  if (extractBookingTypeFromNotes(b.notes) === 'HOURLY') return true;
  if ((b.stay_hours || 0) > 0 || extractStayHoursFromNotes(b.notes) > 0) return true;
  return false;
}

/**
 * Parses time string (e.g. "10:00 AM", "02:30 PM", "14:30") to minutes from midnight (0-1439).
 */
export function parseTimeToMinutes(timeStr?: string): number | null {
  if (!timeStr) return null;
  const clean = timeStr.trim().toUpperCase();

  const match12 = clean.match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)$/i);
  if (match12) {
    let hours = parseInt(match12[1], 10);
    const minutes = match12[2] ? parseInt(match12[2], 10) : 0;
    if (hours < 1 || hours > 12 || minutes < 0 || minutes > 59) return null;
    const isPM = match12[3].toUpperCase() === 'PM';
    if (hours === 12) {
      hours = isPM ? 12 : 0;
    } else if (isPM) {
      hours += 12;
    }
    return hours * 60 + minutes;
  }

  const match24 = clean.match(/^(\d{1,2}):(\d{2})$/);
  if (match24) {
    const hours = parseInt(match24[1], 10);
    const minutes = parseInt(match24[2], 10);
    if (hours >= 0 && hours < 24 && minutes >= 0 && minutes < 60) {
      return hours * 60 + minutes;
    }
  }

  return null;
}

/**
 * Formats minutes from midnight to a 12-hour AM/PM string, e.g. 600 -> "10:00 AM", 840 -> "02:00 PM".
 */
export function formatMinutesToTime(totalMinutes: number): string {
  const norm = ((totalMinutes % 1440) + 1440) % 1440;
  const hours24 = Math.floor(norm / 60);
  const minutes = norm % 60;
  const isPM = hours24 >= 12;
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  const minStr = String(minutes).padStart(2, '0');
  const period = isPM ? 'PM' : 'AM';
  return `${String(hours12).padStart(2, '0')}:${minStr} ${period}`;
}

/**
 * Calculates stay duration in hours from check-in and check-out times.
 */
export function calculateStayHours(checkInTime?: string, checkOutTime?: string): number {
  const tIn = parseTimeToMinutes(checkInTime);
  const tOut = parseTimeToMinutes(checkOutTime);
  if (tIn === null || tOut === null) return 4;
  let diff = tOut - tIn;
  if (diff <= 0) diff += 1440; // overnight/past midnight
  const hrs = Math.round((diff / 60) * 10) / 10;
  return hrs > 0 ? hrs : 1;
}

/**
 * Checks whether two time slots on the same day overlap.
 */
export function doTimeSlotsOverlap(
  cin1?: string,
  cout1?: string,
  cin2?: string,
  cout2?: string,
  bufferMinutes: number = 0
): boolean {
  const s1 = parseTimeToMinutes(cin1);
  const e1 = parseTimeToMinutes(cout1);
  const s2 = parseTimeToMinutes(cin2);
  const e2 = parseTimeToMinutes(cout2);

  if (s1 === null || e1 === null || s2 === null || e2 === null) {
    return true; // Conservatively flag overlap if format invalid
  }

  const end1 = e1 <= s1 ? e1 + 1440 : e1;
  const end2 = e2 <= s2 ? e2 + 1440 : e2;

  return Math.max(s1, s2) < Math.min(end1 + bufferMinutes, end2 + bufferMinutes);
}

export function cleanNotesText(notes?: string): string {
  return stripMetaTags(notes);
}

/**
 * Returns the allocated tariff/flag amount for a given suite key,
 * falling back to [META:] in notes for suit_5 when DB column is missing or defaulted to 0.
 */
export function getBookingSuiteAmount(b: Booking, suitId: SuitKey): number {
  if (!b) return 0;
  const val = b[suitId];
  const numericVal = val !== undefined && val !== null ? (Number(val) || 0) : 0;
  if (numericVal > 0) return numericVal;
  if (suitId === 'suit_5') {
    return parseBookingMeta(b.notes).suit5 || 0;
  }
  return 0;
}

/**
 * Returns the highest per-suite tariff stored across all suites on a booking.
 */
export function getMaxSuiteRate(b: Booking): number {
  if (!b) return 0;
  return Math.max(...SUITS.map((s) => getBookingSuiteAmount(b, s.id)));
}

/**
 * Returns English suite display names (e.g. ['Suite 1', 'Suite 5']) allocated in a booking.
 */
export function getAllocatedSuiteNames(b: Booking): string[] {
  if (!b) return [];
  const names: string[] = [];
  SUITS.forEach((s) => {
    if (getBookingSuiteAmount(b, s.id) > 0) {
      names.push(s.name);
    }
  });
  return names;
}

/**
 * Preserves immutable booking metadata when non-admin roles (e.g. operator) update collection/status.
 */
export function sanitizeOperatorNotesUpdate(
  existingNotes: string | undefined,
  incomingNotes: string | undefined
): string {
  if (incomingNotes === undefined) return existingNotes || '';
  const prevMeta = parseRawMetaJson(existingNotes) || {};
  const nextMeta = parseRawMetaJson(incomingNotes) || {};
  const cleanText = stripMetaTags(incomingNotes);

  const mergedMeta: Record<string, any> = {
    ...nextMeta,
  };
  // Preserve immutable identity, room allocation & stay-type keys from DB
  const lockedKeys = ['group_id', 'groupId', 'dispatch_no', 'dispatchNo', 'booking_type', 'stay_hours', 'hourly_rate', 'suit_5', 'suit5'];
  lockedKeys.forEach((key) => {
    if (prevMeta[key] !== undefined) {
      mergedMeta[key] = prevMeta[key];
    } else {
      delete mergedMeta[key];
    }
  });

  if (Object.keys(mergedMeta).length === 0) return cleanText;
  const tag = `[META:${JSON.stringify(mergedMeta)}]`;
  return cleanText ? `${cleanText} ${tag}` : tag;
}

/**
 * Calculates the exact rent of a booking according to POGH rules and meta rates.
 */
export function calculateBookingRent(b: Booking): number {
  if (!b || b.status === 'CANCELLED' || isMaintenanceBooking(b)) return 0;

  const meta = parseBookingMeta(b.notes);
  const effectiveRentMode = meta.rentPaymentMode || b.payment_mode || meta.paymentMode;
  if (isExemptRentMode(effectiveRentMode)) {
    return 0;
  }

  const roomsCount =
    SUITS.reduce((acc, s) => acc + (getBookingSuiteAmount(b, s.id) > 0 ? 1 : 0), 0) || 1;

  const rawTotal = Number(b.total_amount) || 0;
  const suitSum = SUITS.reduce((acc, s) => {
    const amt = getBookingSuiteAmount(b, s.id);
    return acc + (amt > 1 ? amt : 0);
  }, 0);

  const metaRate = extractRatePerRoomFromNotes(b.notes);
  if (metaRate > 0) {
    // Guard against legacy approved multi-suite requests where total daily rent was saved as rate_per_room
    if (roomsCount > 1 && suitSum > 0 && metaRate === suitSum && rawTotal === suitSum) {
      return suitSum;
    }
    return metaRate * roomsCount;
  }

  if (isHourlyBooking(b)) {
    const hourlyRate = b.hourly_rate || extractHourlyRateFromNotes(b.notes);
    const stayHours = b.stay_hours || extractStayHoursFromNotes(b.notes) || calculateStayHours(b.check_in_time, b.check_out_time);
    if (hourlyRate > 0 && stayHours > 0) {
      return hourlyRate * stayHours * roomsCount;
    }
  }

  if (suitSum > 0) {
    return Math.max(rawTotal, suitSum);
  }

  return rawTotal > 0 ? rawTotal : 0;
}

export function getBookingRoomsCount(b: Booking): number {
  const count = SUITS.reduce((acc, s) => acc + (getBookingSuiteAmount(b, s.id) > 0 ? 1 : 0), 0);
  return count > 0 ? count : 1;
}

export function getBookingSuitsList(b: Booking): string[] {
  const suits: string[] = [];
  SUITS.forEach((s, idx) => {
    if (getBookingSuiteAmount(b, s.id) > 0) {
      suits.push(`सुइट ${idx + 1}`);
    }
  });
  return suits.length > 0 ? suits : ['सुइट 1'];
}

export function calculateBookingFoodAmount(b: Booking): number {
  if (!b || b.status === 'CANCELLED' || isMaintenanceBooking(b)) return 0;
  const dbVal = b.food_amount !== undefined && b.food_amount !== null ? Number(b.food_amount) : undefined;
  const noteVal = extractFoodAmountFromNotes(b.notes);
  if (dbVal !== undefined && dbVal > 0) return dbVal;
  if (noteVal > 0) return noteVal;
  return dbVal && dbVal >= 0 ? dbVal : 0;
}

export function calculateBookingTotalCollection(b: Booking): number {
  if (!b || b.status === 'CANCELLED' || isMaintenanceBooking(b)) return 0;
  const rent = calculateBookingRent(b);
  const food = calculateBookingFoodAmount(b);
  return rent + food;
}

export function calculateBookingExpenditure(b: Booking): number {
  if (!b || b.status === 'CANCELLED' || isMaintenanceBooking(b)) return 0;
  const dbVal = b.expenditure !== undefined && b.expenditure !== null ? Number(b.expenditure) : undefined;
  const noteVal = extractExpenditureFromNotes(b.notes);
  if (dbVal !== undefined && dbVal > 0) return dbVal;
  if (noteVal > 0) return noteVal;
  return dbVal && dbVal >= 0 ? dbVal : 0;
}

/**
 * Calculates net collection: (Room Rent + Food Collection) - Expenditure.
 * If gross collection is 0 (e.g. Free/Complimentary/VIP room with no rent & no food charge),
 * the net revenue is NEVER shown as negative (returns 0).
 */
export function calculateBookingNetCollection(b: Booking): number {
  if (!b || b.status === 'CANCELLED' || isMaintenanceBooking(b)) return 0;
  const rent = calculateBookingRent(b);
  const food = calculateBookingFoodAmount(b);
  const exp = calculateBookingExpenditure(b);
  const gross = rent + food;
  if (gross <= 0) return 0;
  return Math.max(0, gross - exp);
}

/**
 * Checks if a specific suit is allocated/booked in the given booking record.
 */
export function isSuitAllocatedInBooking(b: Booking, suitId: string): boolean {
  if (!b) return false;
  const val = b[suitId as keyof Booking];
  if (typeof val === 'number' && val > 0) return true;
  if (typeof val === 'string') {
    const num = parseFloat(val);
    if (!isNaN(num) && num > 0) return true;
  }
  if (typeof val === 'boolean') return val;
  if (suitId === 'suit_5') {
    return (parseBookingMeta(b.notes).suit5 || 0) > 0;
  }
  return false;
}

/**
 * Checks if a booking record occupies a specific calendar date (format: 'YYYY-MM-DD').
 * Handles single-day records, timestamped dates, and multi-day spans from metadata.
 */
export function isBookingOccupyingDate(b: Booking, targetDate: string): boolean {
  if (!b || !targetDate) return false;
  const status = (b.status || '').toUpperCase();
  if (status === 'CANCELLED') return false;

  const target = String(targetDate || '').trim().slice(0, 10);
  const bDate = String(b.booking_date || '').trim().slice(0, 10);
  const today = getTodayIST();

  // If a booking has checked out, it frees the room immediately for today and all future dates
  if (status === 'CHECKED_OUT' && target >= today) {
    return false;
  }

  // Exact date match
  if (bDate && bDate === target) return true;

  // Check date range in metadata if available
  const cin = String(extractCheckInDateFromNotes(b.notes) || bDate).trim().slice(0, 10);
  const cout = String(extractCheckOutDateFromNotes(b.notes) || bDate).trim().slice(0, 10);

  if (cin && cout) {
    if (cin === cout) {
      return cin === target;
    }
    // Overnight stay: occupant occupies from checkInDate up to (but not including checkout noon) checkOutDate
    return target >= cin && target < cout;
  }

  return false;
}

export interface SuitConflictResult {
  isBooked: boolean;
  booking?: Booking;
  conflictingDate?: string;
  conflictingTime?: string;
  guestName?: string;
  isMaintenance?: boolean;
}

/**
 * Checks whether a suit is already booked on any date of a stay dates array.
 * Optionally excludes a set of booking IDs (e.g. current booking group being edited).
 * Supports intelligent time-slot checking including midnight-crossing hourly bookings.
 */
export function findConflictingBooking(
  existingBookings: Booking[],
  suitId: string,
  stayDates: string[],
  excludeBookingIds?: Set<string>,
  targetCheckInTime?: string,
  targetCheckOutTime?: string,
  targetIsHourly?: boolean
): SuitConflictResult {
  if (!existingBookings || existingBookings.length === 0 || stayDates.length === 0) {
    return { isBooked: false };
  }

  // Check if candidate crosses midnight on single-day hourly stay (e.g. 10 PM -> 2 AM)
  const effectiveDates = [...stayDates];
  let candidateCrossesMidnight = false;
  if (targetIsHourly && stayDates.length === 1 && targetCheckInTime && targetCheckOutTime) {
    const sMin = parseTimeToMinutes(targetCheckInTime);
    const eMin = parseTimeToMinutes(targetCheckOutTime);
    if (sMin !== null && eMin !== null && eMin <= sMin) {
      candidateCrossesMidnight = true;
      const nextDate = shiftISODate(stayDates[0], 1);
      if (nextDate && !effectiveDates.includes(nextDate)) {
        effectiveDates.push(nextDate);
      }
    }
  }

  const todayIST = getTodayIST();

  // Check each day in candidate stay range
  for (let idx = 0; idx < effectiveDates.length; idx++) {
    const dateStr = effectiveDates[idx];
    const isCandidateNextDaySpillover = candidateCrossesMidnight && idx === effectiveDates.length - 1;

    for (const b of existingBookings) {
      if (excludeBookingIds && excludeBookingIds.has(b.id)) continue;
      const status = (b.status || '').toUpperCase();
      if (status === 'CANCELLED') continue;
      if (!isSuitAllocatedInBooking(b, suitId)) continue;

      const isMaint = status === 'MAINTENANCE' || !!b.is_maintenance;
      const existingIsHourly = isHourlyBooking(b);

      if (isBookingOccupyingDate(b, dateStr)) {
        if (targetIsHourly && existingIsHourly && stayDates.length === 1) {
          const bCin = b.check_in_time || '12:00 PM';
          const bCout = b.check_out_time || '12:00 PM';
          if (isCandidateNextDaySpillover) {
            // Candidate runs 00:00 -> tCoutMin on next day; check against next-day hourly slot
            const tOutMin = parseTimeToMinutes(targetCheckOutTime);
            const bInMin = parseTimeToMinutes(bCin);
            const bOutMin = parseTimeToMinutes(bCout);
            if (tOutMin !== null && bInMin !== null && bOutMin !== null) {
              const bEnd = bOutMin <= bInMin ? bOutMin + 1440 : bOutMin;
              if (!(Math.max(0, bInMin) < Math.min(tOutMin, bEnd))) {
                continue;
              }
            }
          } else {
            const tCin = targetCheckInTime || '12:00 PM';
            const tCout = targetCheckOutTime || '12:00 PM';
            if (!doTimeSlotsOverlap(tCin, tCout, bCin, bCout)) {
              continue;
            }
          }
          return {
            isBooked: true,
            booking: b,
            conflictingDate: dateStr,
            conflictingTime: `${bCin} - ${bCout}`,
            guestName: b.guest_name,
            isMaintenance: isMaint,
          };
        }

        return {
          isBooked: true,
          booking: b,
          conflictingDate: dateStr,
          conflictingTime: existingIsHourly ? `${b.check_in_time || '12:00 PM'} - ${b.check_out_time || '12:00 PM'}` : undefined,
          guestName: b.guest_name,
          isMaintenance: isMaint,
        };
      }
    }

    // Reverse check: did yesterday have an overnight hourly booking (e.g., 10 PM -> 2 AM) spilling into dateStr?
    if (!isCandidateNextDaySpillover) {
      const prevDate = shiftISODate(dateStr, -1);
      for (const b of existingBookings) {
        if (excludeBookingIds && excludeBookingIds.has(b.id)) continue;
        const status = (b.status || '').toUpperCase();
        if (status === 'CANCELLED') continue;
        if (status === 'CHECKED_OUT' && dateStr >= todayIST) continue;
        if (!isSuitAllocatedInBooking(b, suitId)) continue;
        if (!isHourlyBooking(b)) continue;
        if (!isBookingOccupyingDate(b, prevDate)) continue;

        const bInMin = parseTimeToMinutes(b.check_in_time);
        const bOutMin = parseTimeToMinutes(b.check_out_time);
        if (bInMin === null || bOutMin === null || bOutMin > bInMin) continue; // Only check midnight-crossing slots

        // Prior-day slot covers [0, bOutMin] on dateStr
        if (!targetIsHourly || stayDates.length > 1) {
          return {
            isBooked: true,
            booking: b,
            conflictingDate: prevDate,
            conflictingTime: `${b.check_in_time} - ${b.check_out_time} (+1d)`,
            guestName: b.guest_name,
            isMaintenance: status === 'MAINTENANCE' || !!b.is_maintenance,
          };
        }

        const tInMin = parseTimeToMinutes(targetCheckInTime || '12:00 PM');
        const tOutMin = parseTimeToMinutes(targetCheckOutTime || '12:00 PM');
        if (tInMin === null || tOutMin === null) {
          return {
            isBooked: true,
            booking: b,
            conflictingDate: prevDate,
            conflictingTime: `${b.check_in_time} - ${b.check_out_time}`,
            guestName: b.guest_name,
            isMaintenance: status === 'MAINTENANCE' || !!b.is_maintenance,
          };
        }
        const tEnd = tOutMin <= tInMin ? tOutMin + 1440 : tOutMin;
        if (Math.max(0, tInMin) < Math.min(bOutMin, tEnd)) {
          return {
            isBooked: true,
            booking: b,
            conflictingDate: prevDate,
            conflictingTime: `${b.check_in_time} - ${b.check_out_time} (+1d)`,
            guestName: b.guest_name,
            isMaintenance: status === 'MAINTENANCE' || !!b.is_maintenance,
          };
        }
      }
    }
  }

  return { isBooked: false };
}

export function extractBankAmountFromNotes(notes?: string): number | undefined {
  const meta = parseBookingMeta(notes);
  return meta.bankAmount;
}

export function extractCashAmountFromNotes(notes?: string): number | undefined {
  const meta = parseBookingMeta(notes);
  return meta.cashAmount;
}

export function isBankPaymentMode(mode?: string): boolean {
  if (!mode) return false;
  const m = mode.trim().toUpperCase();
  return (
    m === 'UPI' ||
    m === 'ONLINE' ||
    m === 'BANK' ||
    m === 'NETBANKING' ||
    m === 'CARD' ||
    m === 'CHEQUE' ||
    m.includes('ONLINE') ||
    m.includes('ऑनलाइन') ||
    m.includes('UPI') ||
    m.includes('BANK')
  );
}

export function isCashPaymentMode(mode?: string): boolean {
  if (!mode) return true;
  const m = mode.trim().toUpperCase();
  return m === 'CASH' || m.includes('नकद') || m.includes('CASH');
}

/**
 * Computes split of rent, food, expenditure, and net collection between Bank/Online and Cash for a booking.
 */
export function getBookingPaymentSplit(b: Booking, isPrimary: boolean = true): {
  bankRent: number;
  cashRent: number;
  bankFood: number;
  cashFood: number;
  bankExp: number;
  cashExp: number;
  bankAmount: number;
  cashAmount: number;
} {
  if (!b || b.status === 'CANCELLED' || isMaintenanceBooking(b)) {
    return {
      bankRent: 0,
      cashRent: 0,
      bankFood: 0,
      cashFood: 0,
      bankExp: 0,
      cashExp: 0,
      bankAmount: 0,
      cashAmount: 0,
    };
  }
  const rent = calculateBookingRent(b);
  const food = isPrimary ? calculateBookingFoodAmount(b) : 0;
  const exp = isPrimary ? calculateBookingExpenditure(b) : 0;

  const meta = parseBookingMeta(b.notes);
  const rawMode = (meta.paymentMode || b.payment_mode || extractPaymentModeFromNotes(b.notes) || 'CASH').toUpperCase();

  // 1. If explicit itemized payment modes (Rent, Food, Exp) are recorded in notes
  if (meta.rentPaymentMode !== undefined || meta.foodPaymentMode !== undefined || meta.expPaymentMode !== undefined) {
    const rentMode = (meta.rentPaymentMode || rawMode).toUpperCase();
    const foodMode = (meta.foodPaymentMode || rawMode).toUpperCase();
    const expMode = (meta.expPaymentMode || 'CASH').toUpperCase();

    let bRent = 0;
    let cRent = 0;
    if (isExemptRentMode(rentMode)) {
      bRent = 0;
      cRent = 0;
    } else if (isBankPaymentMode(rentMode)) {
      bRent = rent;
      cRent = 0;
    } else {
      bRent = 0;
      cRent = rent;
    }

    let bFood = 0;
    let cFood = 0;
    if (food > 0) {
      if (isBankPaymentMode(foodMode)) {
        bFood = food;
        cFood = 0;
      } else {
        bFood = 0;
        cFood = food;
      }
    }

    let bExp = 0;
    let cExp = 0;
    if (exp > 0) {
      if (isBankPaymentMode(expMode)) {
        bExp = exp;
        cExp = 0;
      } else {
        bExp = 0;
        cExp = exp;
      }
    }

    if (!isPrimary) {
      return {
        bankRent: bRent,
        cashRent: cRent,
        bankFood: 0,
        cashFood: 0,
        bankExp: 0,
        cashExp: 0,
        bankAmount: bRent,
        cashAmount: cRent,
      };
    }

    const bAmt = bRent + bFood - bExp;
    const cAmt = cRent + cFood - cExp;

    return {
      bankRent: bRent,
      cashRent: cRent,
      bankFood: bFood,
      cashFood: cFood,
      bankExp: bExp,
      cashExp: cExp,
      bankAmount: bAmt,
      cashAmount: cAmt,
    };
  }

  // 2. If explicit split is recorded in notes or booking properties
  const bankExplicit = extractBankAmountFromNotes(b.notes) ?? b.bank_amount;
  const cashExplicit = extractCashAmountFromNotes(b.notes) ?? b.cash_amount;

  if (bankExplicit !== undefined || cashExplicit !== undefined) {
    const bAmt = Number(bankExplicit) || 0;
    const cAmt = Number(cashExplicit) || 0;
    const totalExplicit = bAmt + cAmt;
    let bRent = 0;
    let cRent = 0;
    if (totalExplicit > 0) {
      bRent = Math.min(rent, Math.round((bAmt / totalExplicit) * rent));
      cRent = Math.max(0, rent - bRent);
    } else {
      bRent = Math.min(rent, bAmt);
      cRent = Math.max(0, rent - bRent);
    }

    let bFood = 0;
    let cFood = 0;
    if (food > 0) {
      if (totalExplicit > 0) {
        bFood = Math.min(food, Math.round((bAmt / totalExplicit) * food));
        cFood = Math.max(0, food - bFood);
      } else if (bAmt > 0 && cAmt === 0) {
        bFood = food;
      } else {
        cFood = food;
      }
    }

    let bExp = 0;
    let cExp = 0;
    if (exp > 0) {
      if (totalExplicit > 0 && bAmt > 0 && cAmt === 0) {
        bExp = exp;
      } else {
        cExp = exp;
      }
    }

    if (!isPrimary) {
      return {
        bankRent: bRent,
        cashRent: cRent,
        bankFood: 0,
        cashFood: 0,
        bankExp: 0,
        cashExp: 0,
        bankAmount: bRent,
        cashAmount: cRent,
      };
    }

    return {
      bankRent: bRent,
      cashRent: cRent,
      bankFood: bFood,
      cashFood: cFood,
      bankExp: bExp,
      cashExp: cExp,
      bankAmount: bAmt,
      cashAmount: cAmt,
    };
  }

  // Exempt / VIP / Govt room rent (still preserve paid food charges if any)
  if (isExemptRentMode(rawMode)) {
    const cFood = isPrimary ? food : 0;
    const cExp = isPrimary ? exp : 0;
    return {
      bankRent: 0,
      cashRent: 0,
      bankFood: 0,
      cashFood: cFood,
      bankExp: 0,
      cashExp: cExp,
      bankAmount: 0,
      cashAmount: isPrimary ? cFood - cExp : 0,
    };
  }

  if (isBankPaymentMode(rawMode)) {
    return {
      bankRent: rent,
      cashRent: 0,
      bankFood: food,
      cashFood: 0,
      bankExp: exp,
      cashExp: 0,
      bankAmount: rent + food - exp,
      cashAmount: 0,
    };
  }

  // Default to Cash
  return {
    bankRent: 0,
    cashRent: rent,
    bankFood: 0,
    cashFood: food,
    bankExp: 0,
    cashExp: exp,
    bankAmount: 0,
    cashAmount: rent + food - exp,
  };
}

export function getCurrentFormattedTime(): string {
  try {
    const formatted = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(new Date());
    if (formatted) return formatted.toUpperCase();
  } catch {
    // Fallback below
  }
  const d = new Date();
  let hours = d.getHours();
  const minutes = d.getMinutes();
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12;
  hours = hours ? hours : 12;
  const strMinutes = minutes < 10 ? '0' + minutes : minutes;
  const strHours = hours < 10 ? '0' + hours : hours;
  return `${strHours}:${strMinutes} ${ampm}`;
}

export function updateNotesWithDatesAndTimes(
  notes: string | undefined,
  updates: {
    checkInDate?: string;
    checkOutDate?: string;
    checkInTime?: string;
    checkOutTime?: string;
  }
): string {
  const meta = parseBookingMeta(notes);
  return encodeNotesWithMeta(
    notes,
    meta.groupId || '',
    meta.dispatchNo || '',
    updates.checkInDate !== undefined ? updates.checkInDate : meta.checkInDate,
    updates.checkOutDate !== undefined ? updates.checkOutDate : meta.checkOutDate,
    meta.ratePerRoom,
    meta.foodAmount,
    meta.paymentMode,
    meta.collectedBy,
    meta.collectionNote,
    meta.expenditure,
    meta.bookingType,
    meta.stayHours,
    meta.hourlyRate,
    updates.checkInTime !== undefined ? updates.checkInTime : meta.checkInTime,
    updates.checkOutTime !== undefined ? updates.checkOutTime : meta.checkOutTime,
    meta.bankAmount,
    meta.cashAmount,
    meta.rentPaymentMode,
    meta.foodPaymentMode,
    meta.expPaymentMode,
    meta.suit5
  );
}


