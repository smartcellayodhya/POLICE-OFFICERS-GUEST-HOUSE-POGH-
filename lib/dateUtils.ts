export const HINDI_MONTHS: Record<number, string> = {
  0: 'जनवरी',
  1: 'फरवरी',
  2: 'मार्च',
  3: 'अप्रैल',
  4: 'मई',
  5: 'जून',
  6: 'जुलाई',
  7: 'अगस्त',
  8: 'सितंबर',
  9: 'अक्टूबर',
  10: 'नवंबर',
  11: 'दिसंबर',
};

export const ENGLISH_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const FULL_ENGLISH_MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

export const HINDI_DAYS = ['रविवार', 'सोमवार', 'मंगलवार', 'बुधवार', 'गुरुवार', 'शुक्रवार', 'शनिवार'];
export const ENGLISH_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const SHORT_ENGLISH_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function getDayOfWeekName(dateStr: string | Date, lang: 'hi' | 'en' = 'hi'): string {
  const d = typeof dateStr === 'string' ? new Date(dateStr + (dateStr.length === 10 ? 'T00:00:00' : '')) : dateStr;
  if (isNaN(d.getTime())) return '';
  const dayIdx = d.getDay();
  return lang === 'hi' ? HINDI_DAYS[dayIdx] : ENGLISH_DAYS[dayIdx];
}

export function formatMonthKey(monthKey: string, lang: 'hi' | 'en' = 'hi'): string {
  if (!monthKey || monthKey.length < 7) return monthKey;
  const parts = monthKey.split('-');
  const year = parts[0];
  const monthIdx = parseInt(parts[1], 10) - 1;
  if (isNaN(monthIdx) || monthIdx < 0 || monthIdx > 11) return monthKey;
  if (lang === 'hi') {
    return `${HINDI_MONTHS[monthIdx]} ${year}`;
  }
  return `${FULL_ENGLISH_MONTHS[monthIdx]} ${year}`;
}

export function formatToDisplayDate(dateStr: string | Date): string {
  const d = typeof dateStr === 'string' ? new Date(dateStr + (dateStr.length === 10 ? 'T00:00:00' : '')) : dateStr;
  if (isNaN(d.getTime())) return String(dateStr);
  const day = String(d.getDate()).padStart(2, '0');
  const month = ENGLISH_MONTHS[d.getMonth()];
  const year = d.getFullYear();
  return `${day}-${month}-${year}`;
}

export function formatToHindiDate(dateStr: string | Date): string {
  const d = typeof dateStr === 'string' ? new Date(dateStr + (dateStr.length === 10 ? 'T00:00:00' : '')) : dateStr;
  if (isNaN(d.getTime())) return String(dateStr);
  const day = String(d.getDate()).padStart(2, '0');
  const month = HINDI_MONTHS[d.getMonth()] || '';
  const year = d.getFullYear();
  return `${day} ${month} ${year}`;
}

export function formatToISODate(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Returns YYYY-MM-DD in Asia/Kolkata (IST) regardless of host/server timezone (UTC on Vercel).
 */
export function getTodayIST(): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // Fallback below
  }
  return formatToISODate(new Date());
}

export function getCurrentYearIST(): number {
  return Number(getTodayIST().slice(0, 4)) || new Date().getFullYear();
}

export function getCurrentMonthKeyIST(): string {
  return getTodayIST().slice(0, 7);
}

export function getLastMonthKeyIST(): string {
  const [yrStr, moStr] = getCurrentMonthKeyIST().split('-');
  const yr = Number(yrStr);
  const mo = Number(moStr);
  if (!yr || !mo) return getCurrentMonthKeyIST();
  const lastMonthDate = new Date(yr, mo - 2, 1);
  return `${lastMonthDate.getFullYear()}-${String(lastMonthDate.getMonth() + 1).padStart(2, '0')}`;
}

export function shiftISODate(dateStr: string, deltaDays: number): string {
  const iso = extractDateOnly(dateStr);
  const d = new Date(iso + 'T00:00:00');
  if (isNaN(d.getTime())) return iso;
  d.setDate(d.getDate() + deltaDays);
  return formatToISODate(d);
}

export function extractDateOnly(dateStr: string): string {
  return String(dateStr || '').trim().slice(0, 10);
}

export function getDatesInRange(startDateStr: string, endDateStr: string): string[] {
  const dates: string[] = [];
  const startIso = extractDateOnly(startDateStr);
  const endIso = extractDateOnly(endDateStr);
  const start = new Date(startIso + 'T00:00:00');
  const end = new Date(endIso + 'T00:00:00');

  if (isNaN(start.getTime()) || isNaN(end.getTime())) return startIso ? [startIso] : [];

  const current = new Date(start);
  while (current <= end) {
    dates.push(formatToISODate(current));
    current.setDate(current.getDate() + 1);
  }
  return dates;
}

/**
 * Calculates actual stay nights.
 * E.g. Check-in: 12.09.2026 (12 PM), Check-out: 13.09.2026 (12 PM) = 1 Night / 1 Day.
 * Same day (12th to 12th) = 1 Day.
 */
export function calculateStayNights(startDateStr: string, endDateStr: string): number {
  const startIso = extractDateOnly(startDateStr);
  const endIso = extractDateOnly(endDateStr);
  if (!startIso || !endIso) return 1;
  if (startIso === endIso) return 1;
  const start = new Date(startIso + 'T00:00:00');
  const end = new Date(endIso + 'T00:00:00');
  if (isNaN(start.getTime()) || isNaN(end.getTime())) return 1;
  const diffDays = Math.round((end.getTime() - start.getTime()) / 86400000);
  return diffDays > 0 ? diffDays : 1;
}

/**
 * Returns the exact list of stay dates occupied overnight.
 * For check-in on 12th and check-out on 13th, only the night of 12th is occupied (checkout is at noon on 13th).
 * For same day (12th to 12th), returns ['2026-09-12'].
 */
export function getStayDates(startDateStr: string, endDateStr: string): string[] {
  const startIso = extractDateOnly(startDateStr);
  const endIso = extractDateOnly(endDateStr);
  if (!startIso) return [];
  if (!endIso || startIso === endIso) return [startIso];

  const start = new Date(startIso + 'T00:00:00');
  const end = new Date(endIso + 'T00:00:00');
  if (isNaN(start.getTime()) || isNaN(end.getTime())) return [startIso];

  const dates: string[] = [];
  const current = new Date(start);
  while (current < end) {
    dates.push(formatToISODate(current));
    current.setDate(current.getDate() + 1);
  }
  return dates.length > 0 ? dates : [startIso];
}

