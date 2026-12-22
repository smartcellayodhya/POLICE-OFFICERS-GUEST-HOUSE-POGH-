'use client';

import React, { useState, useEffect } from 'react';
import { Booking } from '@/lib/types';
import {
  extractGroupIdFromNotes,
  extractDispatchNoFromNotes,
  extractCheckInDateFromNotes,
  extractCheckOutDateFromNotes,
  extractRatePerRoomFromNotes,
  calculateBookingFoodAmount,
  calculateBookingExpenditure,
  calculateBookingRent,
  extractPaymentModeFromNotes,
  extractCollectionNoteFromNotes,
  formatGuestDisplayName,
  isHourlyBooking,
  extractStayHoursFromNotes,
  extractHourlyRateFromNotes,
  parseBookingMeta,
  isBankPaymentMode,
  getAllocatedSuiteNames,
  getMaxSuiteRate,
  getBookingSuiteAmount,
} from '@/lib/bookingUtils';
import { calculateStayNights, formatToDisplayDate, formatToHindiDate } from '@/lib/dateUtils';
import {
  X,
  IndianRupee,
  Utensils,
  CreditCard,
  Building2,
  Calendar,
  CheckCircle2,
  Receipt,
  User,
  Phone,
  FileText,
  TrendingDown,
  Clock,
} from 'lucide-react';
import { useLanguage } from '@/lib/languageContext';

interface RecordCollectionModalProps {
  isOpen: boolean;
  onClose: () => void;
  booking: Booking | null;
  relatedBookings?: Booking[];
  currentUserDisplayName?: string;
  onSaveCollection: (data: {
    roomRentPerDay: number;
    foodAmount: number;
    expenditure: number;
    paymentMode: string;
    rentPaymentMode?: 'CASH' | 'UPI' | 'GOVT';
    foodPaymentMode?: 'CASH' | 'UPI';
    expPaymentMode?: 'CASH' | 'UPI';
    remarks?: string;
    markCheckedOut?: boolean;
  }) => Promise<void>;
}

export const RecordCollectionModal: React.FC<RecordCollectionModalProps> = ({
  isOpen,
  onClose,
  booking,
  relatedBookings = [],
  currentUserDisplayName = 'Guest House Operator',
  onSaveCollection,
}) => {
  const { language } = useLanguage();

  const [roomRentInput, setRoomRentInput] = useState<string>('');
  const [foodAmountInput, setFoodAmountInput] = useState<string>('');
  const [expenditureInput, setExpenditureInput] = useState<string>('');
  const [paymentMode, setPaymentMode] = useState<string>('CASH');
  const [rentPaymentMode, setRentPaymentMode] = useState<'CASH' | 'UPI' | 'GOVT'>('CASH');
  const [foodPaymentMode, setFoodPaymentMode] = useState<'CASH' | 'UPI'>('CASH');
  const [expPaymentMode, setExpPaymentMode] = useState<'CASH' | 'UPI'>('CASH');
  const [remarks, setRemarks] = useState<string>('');
  const [markCheckedOut, setMarkCheckedOut] = useState<boolean>(true);
  const [submitting, setSubmitting] = useState<boolean>(false);

  // Determine full stay data
  const allGuestBookings = relatedBookings.length > 0 ? relatedBookings : (booking ? [booking] : []);

  const prevIsOpenRef = React.useRef<boolean>(false);
  const initializedBookingIdRef = React.useRef<string | null>(null);

  useEffect(() => {
    const justOpened = isOpen && (!prevIsOpenRef.current || initializedBookingIdRef.current !== (booking?.id || null));
    prevIsOpenRef.current = isOpen;
    if (booking && justOpened) {
      initializedBookingIdRef.current = booking.id;
      const isHourly = isHourlyBooking(booking);
      const stayHours = booking.stay_hours || extractStayHoursFromNotes(booking.notes) || 2;
      const hourlyRate = booking.hourly_rate || extractHourlyRateFromNotes(booking.notes) || 0;
      const metaRate = extractRatePerRoomFromNotes(booking.notes);
      const suitRate = getMaxSuiteRate(booking);

      const paidSuites = ['suit_1', 'suit_2', 'suit_3', 'suit_4', 'suit_5']
        .map((id) => getBookingSuiteAmount(booking, id as any))
        .filter((amt) => amt > 1);
      const hasMixedRates = paidSuites.length > 1 && new Set(paidSuites).size > 1;
      const roomsCnt = getAllocatedSuiteNames(booking).length || 1;

      let defaultRate = metaRate > 0
        ? metaRate
        : hasMixedRates
        ? Math.round(calculateBookingRent(booking) / roomsCnt)
        : (suitRate > 1 ? suitRate : Number(booking.total_amount) || 0);

      if (isHourly && defaultRate === 0 && hourlyRate > 0) {
        defaultRate = hourlyRate * stayHours;
      }
      setRoomRentInput(defaultRate > 0 ? String(defaultRate) : '');

      const existingFood = calculateBookingFoodAmount(booking);
      setFoodAmountInput(existingFood > 0 ? String(existingFood) : '');

      const existingExp = calculateBookingExpenditure(booking);
      setExpenditureInput(existingExp > 0 ? String(existingExp) : '');

      const meta = parseBookingMeta(booking.notes);
      const existingPay = (booking.payment_mode || extractPaymentModeFromNotes(booking.notes) || 'CASH').toUpperCase();
      const defaultRent: 'CASH' | 'UPI' | 'GOVT' =
        (meta.rentPaymentMode as any) ||
        (isBankPaymentMode(existingPay) ? 'UPI' : (['GOVT', 'VIP', 'FREE', 'COMPLIMENTARY'].includes(existingPay) ? 'GOVT' : 'CASH'));
      const defaultFood: 'CASH' | 'UPI' =
        (meta.foodPaymentMode as any) ||
        (isBankPaymentMode(existingPay) ? 'UPI' : 'CASH');
      const defaultExp: 'CASH' | 'UPI' =
        (meta.expPaymentMode as any) || 'CASH';

      setPaymentMode(defaultRent);
      setRentPaymentMode(defaultRent);
      setFoodPaymentMode(defaultFood);
      setExpPaymentMode(defaultExp);

      const existingNote = extractCollectionNoteFromNotes(booking.notes);
      setRemarks(existingNote);
      setMarkCheckedOut(booking.status !== 'CHECKED_OUT');
    }
    if (!isOpen) {
      initializedBookingIdRef.current = null;
    }
  }, [booking, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose, submitting]);

  if (!isOpen || !booking) return null;

  const isHourly = isHourlyBooking(booking);
  const stayHours = booking.stay_hours || extractStayHoursFromNotes(booking.notes) || 1;
  const hourlyRate = booking.hourly_rate || extractHourlyRateFromNotes(booking.notes) || 0;

  const sortedDates = allGuestBookings.map((b) => b.booking_date).sort();
  const notesCin = extractCheckInDateFromNotes(booking.notes);
  const notesCout = extractCheckOutDateFromNotes(booking.notes);
  const checkInDate = notesCin || sortedDates[0] || booking.booking_date;
  const checkOutDate = notesCout || sortedDates[sortedDates.length - 1] || booking.booking_date;
  const stayNights = Math.max(calculateStayNights(checkInDate, checkOutDate), allGuestBookings.length, 1);

  // Suites count
  const suitNames = getAllocatedSuiteNames(booking);
  const numRooms = suitNames.length || 1;
  const suitsDisplay = suitNames.length > 0 ? suitNames.join(', ') : 'Suite 1';

  const bookingRef =
    booking.group_id ||
    extractGroupIdFromNotes(booking.notes) ||
    `POGH-2026-${String(booking.id).slice(0, 4).toUpperCase()}`;

  const dispatchNo =
    booking.dispatch_no ||
    extractDispatchNoFromNotes(booking.notes) ||
    '-';

  // Live Math (GOVT/VIP exempt room rent forces room billable to 0 so Bank+Cash reconciles 100% with Net Total)
  const isGovtRent = rentPaymentMode === 'GOVT';
  const parsedRent = Number(roomRentInput) || 0;
  // For hourly stays, parsedRent is already the per-room rent for the stay (not multiplied by nights)
  const totalRoomRent = isGovtRent ? 0 : (isHourly ? (parsedRent * numRooms) : (parsedRent * numRooms * stayNights));
  const parsedFood = Number(foodAmountInput) || 0;
  const parsedExp = Number(expenditureInput) || 0;
  const grossCollection = totalRoomRent + parsedFood;
  // User condition: If room is free/govt with 0 rent & 0 food, net shouldn't be negative!
  const netGrandTotal = grossCollection <= 0 ? 0 : Math.max(0, grossCollection - parsedExp);

  // Live itemized Bank vs Cash calculations
  const bankRent = rentPaymentMode === 'UPI' ? totalRoomRent : 0;
  const cashRent = rentPaymentMode === 'CASH' ? totalRoomRent : 0;
  const bankFood = foodPaymentMode === 'UPI' ? parsedFood : 0;
  const cashFood = foodPaymentMode === 'CASH' ? parsedFood : 0;
  const bankExp = expPaymentMode === 'UPI' ? parsedExp : 0;
  const cashExp = expPaymentMode === 'CASH' ? parsedExp : 0;
  const netBank = bankRent + bankFood - bankExp;
  const netCash = cashRent + cashFood - cashExp;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await onSaveCollection({
        roomRentPerDay: isGovtRent ? 0 : parsedRent,
        foodAmount: parsedFood,
        expenditure: parsedExp,
        paymentMode: rentPaymentMode,
        rentPaymentMode,
        foodPaymentMode,
        expPaymentMode,
        remarks: remarks.trim(),
        markCheckedOut,
      });
      onClose();
    } catch (err: any) {
      console.error('Error recording collection:', err);
      alert(
        (language === 'hi' ? 'कलेक्शन सुरक्षित करने में त्रुटि: ' : 'Error saving collection: ') +
          (err?.message || (language === 'hi' ? 'अज्ञात त्रुटि' : 'Unknown error'))
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      onClick={() => {
        if (!submitting) onClose();
      }}
      className="fixed inset-0 z-50 p-0 sm:p-4 bg-slate-950/75 backdrop-blur-xs flex items-end sm:items-center justify-center animate-in fade-in duration-150"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-t-2xl sm:rounded-2xl shadow-2xl max-w-lg w-full border border-slate-200 overflow-hidden flex flex-col max-h-[90dvh] sm:max-h-[92vh] animate-in zoom-in-95 duration-150"
      >
        {/* Fixed Header */}
        <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between border-b border-amber-500 shrink-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="p-1 rounded bg-amber-500 text-slate-950">
              <Receipt className="w-4 h-4" />
            </span>
            <h3 className="text-base font-bold">
              {language === 'hi' ? 'दैनिक कलेक्शन एवं बिलिंग' : 'Record Collection & Billing'}
            </h3>
            <span className="text-xs px-2 py-0.5 rounded bg-amber-400 text-slate-950 font-bold font-mono">
              {bookingRef}
            </span>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Container */}
        <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0 overflow-hidden text-slate-800">
          
          {/* Scrollable Body */}
          <div className="p-4 sm:p-5 space-y-3.5 overflow-y-auto flex-1">
            
            {/* Guest & Stay Summary Bar */}
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between flex-wrap gap-2 text-xs">
              <div>
                <div className="font-bold text-slate-900 text-sm flex items-center gap-1.5">
                  <User className="w-4 h-4 text-amber-600" />
                  <span>{formatGuestDisplayName(booking.guest_name)}</span>
                </div>
                <div className="text-slate-500 font-mono text-[11px] mt-0.5">
                  {booking.mobile_number} • {suitsDisplay} ({numRooms} {language === 'hi' ? 'कमरा' : (numRooms > 1 ? 'Rooms' : 'Room')})
                </div>
              </div>
              <div className="text-right text-[11px] text-slate-600 bg-white px-2.5 py-1 rounded-lg border border-slate-200 font-medium">
                <div>
                  {isHourly
                    ? (language === 'hi' ? formatToHindiDate(checkInDate) : formatToDisplayDate(checkInDate))
                    : (language === 'hi'
                        ? `${formatToHindiDate(checkInDate)} से ${formatToHindiDate(checkOutDate)}`
                        : `${formatToDisplayDate(checkInDate)} to ${formatToDisplayDate(checkOutDate)}`)}
                </div>
                <div className="font-bold text-slate-800 font-mono">
                  {isHourly
                    ? (language === 'hi'
                        ? `अल्पकालिक (${booking.check_in_time || '10:00'} - ${booking.check_out_time || '14:00'} [${stayHours} घंटे])`
                        : `Hourly (${booking.check_in_time || '10:00'} - ${booking.check_out_time || '14:00'} [${stayHours}h])`)
                    : (language === 'hi' ? `${stayNights} रात्रि / दिन` : `${stayNights} ${stayNights > 1 ? 'Nights' : 'Night'}`)}
                </div>
              </div>
            </div>

            {/* 1. Room Rent Input with Payment Mode Selector */}
            <div className="space-y-1.5 p-3 rounded-xl border border-slate-200 bg-slate-50/60">
              <div className="flex items-center justify-between flex-wrap gap-1.5">
                <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                  <IndianRupee className="w-3.5 h-3.5 text-amber-600" />
                  <span>
                    {isHourly
                      ? (language === 'hi' ? `कमरा किराया (${stayHours}h स्टे)` : `Room Rent (${stayHours}h stay)`)
                      : (language === 'hi' ? 'कमरा किराया (प्रति कमरा / दिन)' : 'Room Rent (Per Room / Day)')}
                  </span>
                </label>

                {/* Room Rent Mode Pills */}
                <div className="flex items-center gap-1 bg-white p-0.5 rounded-lg border border-slate-200 text-[11px] font-bold">
                  <button
                    type="button"
                    onClick={() => {
                      setRentPaymentMode('CASH');
                      setPaymentMode('CASH');
                    }}
                    className={`px-2.5 py-1 rounded-md transition cursor-pointer ${
                      rentPaymentMode === 'CASH'
                        ? 'bg-emerald-600 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    💵 {language === 'hi' ? 'नकद' : 'Cash'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRentPaymentMode('UPI');
                      setPaymentMode('UPI');
                    }}
                    className={`px-2.5 py-1 rounded-md transition cursor-pointer ${
                      rentPaymentMode === 'UPI'
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    🏦 {language === 'hi' ? 'बैंक / UPI' : 'Bank/UPI'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRentPaymentMode('GOVT');
                      setPaymentMode('GOVT');
                    }}
                    className={`px-2.5 py-1 rounded-md transition cursor-pointer ${
                      rentPaymentMode === 'GOVT'
                        ? 'bg-purple-600 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    🏛️ {language === 'hi' ? 'शासकीय' : 'Govt'}
                  </button>
                </div>
              </div>

              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 font-bold text-slate-400 text-sm">₹</span>
                <input
                  type="number"
                  min="0"
                  required={!isGovtRent}
                  disabled={isGovtRent}
                  value={isGovtRent ? '0' : roomRentInput}
                  onChange={(e) => setRoomRentInput(e.target.value)}
                  placeholder={language === 'hi' ? 'दैनिक कमरा दर (उदा. 500)' : 'Enter room rent per day'}
                  className="w-full pl-7 pr-3 py-2 text-base sm:text-sm rounded-lg border border-slate-300 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 outline-none transition bg-white font-mono font-semibold text-slate-900 disabled:bg-purple-50 disabled:text-purple-800"
                />
              </div>

              {isGovtRent ? (
                <div className="text-[11px] font-semibold text-purple-800 bg-purple-50 px-2 py-0.5 rounded border border-purple-200 inline-block">
                  {language === 'hi' ? 'शासकीय / निःशुल्क प्रवास: कमरा किराया ₹0' : 'Govt / Complimentary Stay: Room Rent ₹0'}
                </div>
              ) : parsedRent > 0 && (
                <div className="text-[11px] font-mono font-semibold text-amber-900 bg-amber-50 px-2 py-0.5 rounded border border-amber-200 inline-block">
                  {isHourly
                    ? (hourlyRate > 0 && parsedRent === hourlyRate * stayHours
                        ? `${numRooms} × (₹${hourlyRate}/h × ${stayHours}h) = ₹${totalRoomRent.toLocaleString('en-IN')}`
                        : `${numRooms} × ₹${parsedRent} = ₹${totalRoomRent.toLocaleString('en-IN')}`)
                    : `${numRooms} × ₹${parsedRent} × ${stayNights} = ₹${totalRoomRent.toLocaleString('en-IN')}`}
                </div>
              )}
            </div>

            {/* 2. Food & Expenditure in 2-Col Grid with Bank/Cash Selectors */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Food Box */}
              <div className="space-y-1.5 p-3 rounded-xl border border-slate-200 bg-slate-50/60">
                <div className="flex items-center justify-between flex-wrap gap-1">
                  <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <Utensils className="w-3.5 h-3.5 text-blue-600" />
                    <span>{language === 'hi' ? 'भोजन संग्रह' : 'Food Collection'}</span>
                  </label>
                  {/* Food Mode Pill Toggle */}
                  <div className="flex items-center gap-1 bg-white p-0.5 rounded-lg border border-slate-200 text-[10.5px] font-bold">
                    <button
                      type="button"
                      onClick={() => setFoodPaymentMode('CASH')}
                      className={`px-1.5 py-0.5 rounded transition cursor-pointer ${
                        foodPaymentMode === 'CASH'
                          ? 'bg-emerald-600 text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      💵 {language === 'hi' ? 'नकद' : 'Cash'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setFoodPaymentMode('UPI')}
                      className={`px-1.5 py-0.5 rounded transition cursor-pointer ${
                        foodPaymentMode === 'UPI'
                          ? 'bg-blue-600 text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      🏦 {language === 'hi' ? 'बैंक' : 'Bank'}
                    </button>
                  </div>
                </div>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 font-bold text-slate-400 text-sm">₹</span>
                  <input
                    type="number"
                    min="0"
                    value={foodAmountInput}
                    onChange={(e) => setFoodAmountInput(e.target.value)}
                    placeholder="0"
                    className="w-full pl-7 pr-3 py-2 text-base sm:text-sm rounded-lg border border-slate-300 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 outline-none transition bg-white font-mono font-semibold text-slate-900"
                  />
                </div>
              </div>

              {/* Expenditure Box */}
              <div className="space-y-1.5 p-3 rounded-xl border border-slate-200 bg-slate-50/60">
                <div className="flex items-center justify-between flex-wrap gap-1">
                  <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <TrendingDown className="w-3.5 h-3.5 text-rose-500" />
                    <span>{language === 'hi' ? 'व्यय / खर्च कटौती' : 'Expenditure'}</span>
                  </label>
                  {/* Expenditure Mode Pill Toggle */}
                  <div className="flex items-center gap-1 bg-white p-0.5 rounded-lg border border-slate-200 text-[10.5px] font-bold">
                    <button
                      type="button"
                      onClick={() => setExpPaymentMode('CASH')}
                      className={`px-1.5 py-0.5 rounded transition cursor-pointer ${
                        expPaymentMode === 'CASH'
                          ? 'bg-emerald-600 text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      💵 {language === 'hi' ? 'नकद' : 'Cash'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setExpPaymentMode('UPI')}
                      className={`px-1.5 py-0.5 rounded transition cursor-pointer ${
                        expPaymentMode === 'UPI'
                          ? 'bg-blue-600 text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      🏦 {language === 'hi' ? 'बैंक' : 'Bank'}
                    </button>
                  </div>
                </div>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 font-bold text-slate-400 text-sm">₹</span>
                  <input
                    type="number"
                    min="0"
                    value={expenditureInput}
                    onChange={(e) => setExpenditureInput(e.target.value)}
                    placeholder="0"
                    className="w-full pl-7 pr-3 py-2 text-base sm:text-sm rounded-lg border border-slate-300 focus:border-rose-500 focus:ring-2 focus:ring-rose-500/20 outline-none transition bg-white font-mono font-semibold text-slate-900"
                  />
                </div>
              </div>
            </div>

            {/* 3. Collector & Remarks */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center gap-1.5">
                  <User className="w-3.5 h-3.5 text-slate-500" />
                  <span>{language === 'hi' ? 'कलेक्शन कर्ता' : 'Collected By'}</span>
                </label>
                <input
                  type="text"
                  readOnly
                  value={currentUserDisplayName}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 bg-slate-100 text-slate-700 font-medium cursor-not-allowed outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center gap-1.5">
                  <FileText className="w-3.5 h-3.5 text-slate-500" />
                  <span>{language === 'hi' ? 'टिप्पणी (वैकल्पिक)' : 'Notes (Optional)'}</span>
                </label>
                <input
                  type="text"
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  placeholder={language === 'hi' ? 'उदा. यूपीआई संदर्भ / रसीद विवरण' : 'e.g. UPI ref or receipt details'}
                  className="w-full px-3 py-2 text-base sm:text-sm rounded-lg border border-slate-300 focus:border-amber-500 outline-none"
                />
              </div>
            </div>

            {/* 4. Check-Out Status Toggle */}
            <div className="pt-0.5">
              <label className="flex items-center gap-2 cursor-pointer text-xs text-slate-700 select-none">
                <input
                  type="checkbox"
                  checked={markCheckedOut}
                  onChange={(e) => setMarkCheckedOut(e.target.checked)}
                  className="w-4 h-4 text-amber-600 rounded border-slate-300 focus:ring-amber-500"
                />
                <span>{language === 'hi' ? 'भुगतान उपरांत स्थिति "चेक-आउट" दर्ज करें' : 'Mark status as Checked-Out on save'}</span>
              </label>
            </div>

            {/* 5. Clean Settlement Summary Strip with Bank vs Cash Breakdown */}
            <div className="p-3.5 bg-slate-900 text-white rounded-xl shadow-xs space-y-2">
              <div className="flex items-center justify-between gap-3">
                <div className="text-xs space-y-0.5">
                  <div className="text-slate-400 font-medium">
                    {language === 'hi' ? 'कुल संकलित धनराशि (शुद्ध):' : 'Net Total Amount:'}
                  </div>
                  <div className="text-[11px] text-slate-300 font-mono flex items-center gap-2 flex-wrap">
                    <span>{language === 'hi' ? 'कमरा:' : 'Rent:'} ₹{totalRoomRent.toLocaleString('en-IN')}</span>
                    {parsedFood > 0 && <span className="text-blue-300">+ {language === 'hi' ? 'भोजन:' : 'Food:'} ₹{parsedFood}</span>}
                    {parsedExp > 0 && <span className="text-rose-300">- {language === 'hi' ? 'खर्च:' : 'Exp:'} ₹{parsedExp}</span>}
                  </div>
                </div>
                <div className="text-right">
                  <span className="text-xl font-black font-mono text-emerald-400">
                    ₹{netGrandTotal.toLocaleString('en-IN')}/-
                  </span>
                </div>
              </div>

              {/* Bank vs Cash breakdown badge */}
              <div className="pt-2 border-t border-slate-800 flex items-center justify-between text-[11px] font-mono flex-wrap gap-1">
                <div className="flex items-center gap-1.5 text-blue-300 bg-blue-950/60 px-2 py-0.5 rounded border border-blue-800/60">
                  <span className="w-2 h-2 rounded-full bg-blue-400"></span>
                  <span>
                    <strong>{language === 'hi' ? 'बैंक / UPI शुद्ध:' : 'Net Bank / UPI:'}</strong>{' '}
                    {netBank < 0 ? `-₹${Math.abs(netBank).toLocaleString('en-IN')}` : `₹${netBank.toLocaleString('en-IN')}`}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 text-emerald-300 bg-emerald-950/60 px-2 py-0.5 rounded border border-emerald-800/60">
                  <span className="w-2 h-2 rounded-full bg-emerald-400"></span>
                  <span>
                    <strong>{language === 'hi' ? 'नकद शुद्ध:' : 'Net Cash:'}</strong>{' '}
                    {netCash < 0 ? `-₹${Math.abs(netCash).toLocaleString('en-IN')}` : `₹${netCash.toLocaleString('en-IN')}`}
                  </span>
                </div>
              </div>
            </div>

          </div>

          {/* Fixed Footer with Action Buttons */}
          <div className="px-4 py-3.5 pb-safe bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-3 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="h-10 sm:h-11 px-5 text-sm font-semibold text-slate-700 hover:bg-slate-200 bg-slate-100 rounded-xl transition cursor-pointer"
            >
              {language === 'hi' ? 'रद्द करें' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="h-10 sm:h-11 px-6 text-sm font-bold text-slate-950 bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 rounded-xl shadow-sm transition disabled:opacity-50 flex items-center gap-2 cursor-pointer active:scale-95"
            >
              <CheckCircle2 className="w-4 h-4 sm:w-5 sm:h-5" />
              <span>{submitting ? (language === 'hi' ? 'सुरक्षित हो रहा है...' : 'Saving...') : (language === 'hi' ? 'सुरक्षित करें' : 'Save & Close')}</span>
            </button>
          </div>

        </form>
      </div>
    </div>
  );
};
