'use client';

import React, { useRef, useState } from 'react';
import { Booking } from '@/lib/types';
import { formatToHindiDate, formatToDisplayDate, formatToISODate } from '@/lib/dateUtils';
import {
  extractGroupIdFromNotes,
  extractDispatchNoFromNotes,
  extractCheckInDateFromNotes,
  extractCheckOutDateFromNotes,
  extractRatePerRoomFromNotes,
  calculateBookingFoodAmount,
  calculateBookingExpenditure,
  extractPaymentModeFromNotes,
  parseBookingMeta,
  extractCollectedByFromNotes,
  isHourlyBooking,
  extractStayHoursFromNotes,
  extractHourlyRateFromNotes,
  isBankPaymentMode,
  isExemptRentMode,
  formatGuestDisplayName,
  getAllocatedSuiteNames,
  getBookingSuiteAmount,
  getMaxSuiteRate,
  calculateBookingRent,
} from '@/lib/bookingUtils';
import { SUITS } from '@/lib/constants';
import { X, Printer, Download, Receipt, CheckCircle2 } from 'lucide-react';
import { downloadElementAsPDF, printDocumentDirectly } from '@/lib/pdfUtils';
import { useLanguage } from '@/lib/languageContext';

interface ReceiptModalProps {
  isOpen: boolean;
  onClose: () => void;
  booking: Booking | null;
  relatedBookings?: Booking[];
}

export const ReceiptModal: React.FC<ReceiptModalProps> = ({
  isOpen,
  onClose,
  booking,
  relatedBookings = [],
}) => {
  const { language } = useLanguage();
  const printRef = useRef<HTMLDivElement>(null);
  const [downloading, setDownloading] = useState(false);
  const [paymentMode, setPaymentMode] = useState<string>('CASH'); // CASH | UPI | GOVT
  const [inchargeName, setInchargeName] = useState<string>('उ0नि0 यदुनाथ (प्रभारी POGH AYD)');

  React.useEffect(() => {
    if (booking && isOpen) {
      const meta = parseBookingMeta(booking.notes);
      const mode =
        meta.rentPaymentMode ||
        booking.payment_mode ||
        meta.paymentMode ||
        extractPaymentModeFromNotes(booking.notes) ||
        'CASH';
      setPaymentMode(mode);
    }
  }, [booking, isOpen]);

  React.useEffect(() => {
    if (isOpen && typeof window !== 'undefined') {
      const saved = localStorage.getItem('pogh_contact_person');
      if (saved) {
        setInchargeName(saved);
      }
    }
  }, [isOpen]);

  React.useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || !booking) return null;

  // Determine full date range and stay duration
  const allGuestBookings = [...(relatedBookings.length > 0 ? relatedBookings : [booking])].sort((a, b) =>
    (a.booking_date || '').localeCompare(b.booking_date || '')
  );
  const primaryRecord = allGuestBookings[0] || booking;
  const sortedDates = allGuestBookings.map((b) => b.booking_date);

  const isHourly = isHourlyBooking(primaryRecord);
  const stayHours = extractStayHoursFromNotes(primaryRecord.notes) || (primaryRecord.stay_hours ? Number(primaryRecord.stay_hours) : 2);
  const hourlyRate = extractHourlyRateFromNotes(primaryRecord.notes) || (primaryRecord.hourly_rate ? Number(primaryRecord.hourly_rate) : undefined);

  const notesCin = extractCheckInDateFromNotes(primaryRecord.notes);
  const notesCout = extractCheckOutDateFromNotes(primaryRecord.notes);

  const checkInDate = notesCin || sortedDates[0];
  let checkOutDate = notesCout || sortedDates[sortedDates.length - 1];

  if (!isHourly && !notesCout && sortedDates.length > 1) {
    const nextDay = new Date(checkOutDate + 'T00:00:00');
    if (!isNaN(nextDay.getTime())) {
      nextDay.setDate(nextDay.getDate() + 1);
      checkOutDate = formatToISODate(nextDay);
    }
  }

  const dCin = new Date(checkInDate + 'T00:00:00');
  const dCout = new Date(checkOutDate + 'T00:00:00');
  const diffDays = Math.round((dCout.getTime() - dCin.getTime()) / 86400000);
  const totalDays = isHourly ? 1 : Math.max(diffDays > 0 ? diffDays : 1, allGuestBookings.length);

  const docYear = checkInDate?.slice(0, 4) || String(new Date().getFullYear());
  const bookingRef =
    primaryRecord.group_id ||
    extractGroupIdFromNotes(primaryRecord.notes) ||
    `POGH-${docYear}-${String(primaryRecord.id).slice(0, 4).toUpperCase()}`;

  const dispatchNo =
    primaryRecord.dispatch_no ||
    extractDispatchNoFromNotes(primaryRecord.notes) ||
    bookingRef.replace(`POGH-${docYear}-`, '') ||
    '001';

  const receiptNo = `RCP-${docYear}-${dispatchNo}`;

  const suitNames = getAllocatedSuiteNames(primaryRecord);
  const suitsDisplay = suitNames.length > 0 ? suitNames.join(', ') : 'Suite 1';
  const numRooms = suitNames.length || 1;

  const allocatedRates = SUITS.map((s) => getBookingSuiteAmount(primaryRecord, s.id)).filter((a) => a > 0);
  const paidSuiteRates = allocatedRates.filter((a) => a > 1);
  const hasFreeMixed = paidSuiteRates.length > 0 && allocatedRates.some((a) => a === 1);
  const isMixedRoomRates = hasFreeMixed || (paidSuiteRates.length > 1 && new Set(paidSuiteRates).size > 1);
  const metaRoomRate = extractRatePerRoomFromNotes(primaryRecord.notes);
  const suitRateFound = getMaxSuiteRate(primaryRecord);

  // Temporarily ignore GOVT override in calculateBookingRent only if user manually switches receipt selector away from GOVT
  const normalizedMode = (paymentMode || 'CASH').toUpperCase();
  const isGovtFreeMode = isExemptRentMode(normalizedMode);
  const dailyTotalRent = isGovtFreeMode
    ? 0
    : calculateBookingRent({
        ...primaryRecord,
        payment_mode: paymentMode,
        notes: primaryRecord.notes,
      });

  const singleRoomRent = isGovtFreeMode || isMixedRoomRates
    ? 0
    : numRooms > 0 && dailyTotalRent > 0
    ? Math.round(dailyTotalRent / numRooms)
    : metaRoomRate > 0
    ? metaRoomRate
    : suitRateFound > 1
    ? suitRateFound
    : 0;

  let totalRentAmount = 0;
  if (!isGovtFreeMode) {
    if (isHourly) {
      if (dailyTotalRent > 0) {
        totalRentAmount = dailyTotalRent;
      } else if (hourlyRate && hourlyRate > 0) {
        totalRentAmount = hourlyRate * stayHours * numRooms;
      } else if (Number(primaryRecord.total_amount) > 0) {
        totalRentAmount = Number(primaryRecord.total_amount);
      }
    } else {
      totalRentAmount =
        allGuestBookings.length > 1
          ? allGuestBookings.reduce((acc, dayB) => acc + calculateBookingRent({ ...dayB, payment_mode: paymentMode }), 0)
          : dailyTotalRent * totalDays;
    }
  }

  const foodAmount = Math.max(
    calculateBookingFoodAmount(primaryRecord),
    ...allGuestBookings.map((b) => calculateBookingFoodAmount(b))
  );
  const expenditure = Math.max(
    calculateBookingExpenditure(primaryRecord),
    ...allGuestBookings.map((b) => calculateBookingExpenditure(b))
  );
  const grossTotal = totalRentAmount + foodAmount;
  const grandTotal = grossTotal <= 0 ? 0 : Math.max(0, grossTotal - expenditure);
  const collectedBy = primaryRecord.collected_by || extractCollectedByFromNotes(primaryRecord.notes);

  const meta = parseBookingMeta(primaryRecord.notes);
  const isBankRent = !isGovtFreeMode && isBankPaymentMode(normalizedMode);
  const bankRent = isBankRent ? totalRentAmount : 0;
  const cashRent = !isGovtFreeMode && !isBankRent ? totalRentAmount : 0;

  const foodMode = (meta.foodPaymentMode || normalizedMode).toUpperCase();
  const isBankFood = foodAmount > 0 && isBankPaymentMode(foodMode === 'GOVT' ? 'CASH' : foodMode);
  const bankFood = isBankFood ? foodAmount : 0;
  const cashFood = foodAmount > 0 && !isBankFood ? foodAmount : 0;

  const getPaymentModeLabel = (mode?: string) => {
    const m = (mode || '').toUpperCase();
    if (m === 'CASH') return 'नकद (Cash)';
    if (['GOVT', 'VIP', 'FREE', 'COMPLIMENTARY'].includes(m)) return 'शासकीय / वीआईपी';
    if (isBankPaymentMode(m)) return m === 'UPI' ? 'ऑनलाइन (UPI)' : 'ऑनलाइन / बैंक अंतरण (Bank Transfer)';
    return m || 'नकद (Cash)';
  };

  const todayHindi = formatToHindiDate(new Date());
  const cinHindi = formatToHindiDate(checkInDate);
  const coutHindi = formatToHindiDate(checkOutDate);

  const checkInTime = booking.check_in_time || '12:00 PM';
  const checkOutTime = booking.check_out_time || '12:00 PM';

  const handlePrint = () => {
    if (printRef.current) {
      printDocumentDirectly(printRef.current, `POGH_Receipt_${receiptNo}`);
    } else {
      window.print();
    }
  };

  const handleDownloadPDF = async () => {
    if (!printRef.current) return;
    setDownloading(true);
    try {
      await downloadElementAsPDF({
        element: printRef.current,
        filename: `POGH_Receipt_${receiptNo}.pdf`,
      });
    } catch (err) {
      console.error('PDF export failed:', err);
      alert('रसीद डाउनलोड करने में त्रुटि उत्पन्न हुई।');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div 
      onClick={onClose}
      className="fixed inset-0 z-50 overflow-y-auto p-2 sm:p-4 bg-slate-950/70 backdrop-blur-xs flex items-start justify-center"
    >
      <div 
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-2xl shadow-2xl max-w-3xl w-full border border-slate-200 overflow-hidden my-1 sm:my-6 flex flex-col max-h-[92vh] animate-in fade-in zoom-in-95 duration-150"
      >
        
        {/* Action Bar */}
        <div className="px-5 py-3.5 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-3 border-b border-amber-500 no-print">
          <div className="flex items-center gap-2">
            <div className="p-2 rounded-lg bg-amber-400 text-slate-950">
              <Receipt className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold">{language === 'hi' ? 'आधिकारिक किराया भुगतान रसीद' : 'Official Rent Payment Receipt'}</h3>
              <p className="text-xs text-slate-300">
                {language === 'hi' ? 'रसीद सं०:' : 'Receipt No:'} <span className="font-mono text-amber-400 font-bold">{receiptNo}</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Payment Mode Selector */}
            <select
              value={paymentMode}
              onChange={(e) => setPaymentMode(e.target.value)}
              className="bg-slate-800 text-amber-300 text-xs px-2.5 py-1.5 rounded-lg border border-slate-700 outline-none font-semibold cursor-pointer"
              title={language === 'hi' ? 'भुगतान माध्यम' : 'Payment Mode'}
            >
              <option value="CASH">{language === 'hi' ? 'नकद' : 'Cash'}</option>
              <option value="UPI">{language === 'hi' ? 'ऑनलाइन (UPI)' : 'Online (UPI)'}</option>
              <option value="BANK">{language === 'hi' ? 'बैंक अंतरण (Bank)' : 'Bank Transfer'}</option>
              <option value="GOVT">{language === 'hi' ? 'शासकीय' : 'Govt'}</option>
            </select>

            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Receipt Area */}
        <div className="p-2 sm:p-6 md:p-8 overflow-y-auto bg-slate-100 flex justify-center">
          
          {/* Printable Receipt Card */}
          <div
            id="printable-receipt"
            ref={printRef}
            className="w-full max-w-[210mm] bg-white p-4 sm:p-8 shadow-md border-2 border-slate-800 text-slate-900 font-hindi text-sm select-text"
            style={{ WebkitPrintColorAdjust: 'exact', printColorAdjust: 'exact' }}
          >
            {/* Header with Emblem */}
            <div className="text-center border-b-2 border-slate-800 pb-3 mb-4">
              <div className="w-14 h-14 mx-auto mb-1 flex items-center justify-center border-0 border-none outline-none shadow-none">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/up_police_logo.png"
                  alt="UP Police Crest"
                  className="w-full h-full object-contain border-0 border-none outline-none shadow-none"
                  style={{ border: 'none', outline: 'none', boxShadow: 'none', filter: 'none' }}
                />
              </div>
              <h1 className="text-lg sm:text-xl font-bold text-blue-900">
                कार्यालय वरिष्ठ पुलिस अधीक्षक, जनपद अयोध्या
              </h1>
              <h2 className="text-sm font-bold text-slate-800 mt-0.5">
                पुलिस ऑफिसर्स गेस्ट हाउस (POGH AYD) • किराया एवं भुगतान रसीद
              </h2>
            </div>

            {/* Receipt Meta */}
            <div className="grid grid-cols-2 gap-4 text-xs font-semibold pb-3 mb-3 border-b border-slate-200">
              <div>
                <p>रसीद संख्या: <span className="font-bold text-blue-900 font-mono">{receiptNo}</span></p>
                <p className="mt-0.5">बुकिंग संदर्भ: <span className="font-bold text-slate-900 font-mono">{bookingRef}</span></p>
              </div>
              <div className="text-right">
                <p>दिनांक: <span className="font-bold text-slate-900">{todayHindi}</span></p>
                <p className="mt-0.5">भुगतान माध्यम: <span className="font-bold text-emerald-800">{getPaymentModeLabel(paymentMode)}</span></p>
              </div>
            </div>

            {/* Guest Details */}
            <div className="bg-slate-50 p-3 rounded-lg border border-slate-200 mb-4 text-xs space-y-1.5">
              <div className="grid grid-cols-2 gap-1">
                <p><span className="font-bold text-slate-700">अतिथि का नाम:</span> <span className="font-bold text-slate-900 text-sm">{formatGuestDisplayName(primaryRecord.guest_name || '')}</span></p>
                <p className="text-right"><span className="font-bold text-slate-700">मोबाइल नं०:</span> <span className="font-bold font-mono">{primaryRecord.mobile_number}</span></p>
              </div>
              <div className="grid grid-cols-2 gap-1">
                <p><span className="font-bold text-slate-700">किसके संदर्भ से:</span> {primaryRecord.reference}</p>
                <p className="text-right"><span className="font-bold text-slate-700">आवंटित सुइट:</span> <span className="font-bold text-blue-900">{suitsDisplay}</span></p>
              </div>
              <div className="grid grid-cols-2 gap-1 pt-1 border-t border-slate-200">
                <p>
                  <span className="font-bold text-slate-700">अवधि:</span>{' '}
                  {isHourly
                    ? `${cinHindi} (समय ${checkInTime} से ${checkOutTime})`
                    : checkInDate === checkOutDate ? cinHindi : `${cinHindi} से ${coutHindi}`}
                </p>
                <p className="text-right">
                  <span className="font-bold text-slate-700">{isHourly ? 'प्रकार / समय:' : 'कुल दिन:'}</span>{' '}
                  <span className="font-bold">
                    {isHourly ? `अल्पकालिक ठहराव (${stayHours} घंटे)` : `${totalDays} दिवस (${totalDays} रात्रि)`}
                  </span>
                </p>
              </div>
            </div>

            {/* Charges Table (fits mobile container & A4 PDF identically without clipping) */}
            <div data-pdf-block="true" className="w-full mb-4">
              <table className="w-full text-[11px] sm:text-xs border border-slate-300">
                <thead>
                  <tr className="bg-slate-800 text-white font-bold text-left">
                    <th className="p-2 border border-slate-300">क्र०</th>
                    <th className="p-2 border border-slate-300">मद / विवरण</th>
                    <th className="p-2 border border-slate-300 text-center">{isHourly ? 'अवधि' : 'दिन'}</th>
                    <th className="p-2 border border-slate-300 text-right">{isHourly ? 'दर' : 'दर (प्रति दिन)'}</th>
                    <th className="p-2 border border-slate-300 text-right">कुल धनराशि (₹)</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="p-2 border border-slate-300 text-center font-bold" rowSpan={3}>1</td>
                    <td className="p-2 border border-slate-300 font-semibold">
                      कमरा किराया {isHourly ? '(अल्पकालिक)' : ''}: {suitsDisplay} ({numRooms} कमरा)
                    </td>
                    <td className="p-2 border border-slate-300 text-center font-bold" rowSpan={3}>
                      {isHourly ? `${stayHours} घंटे` : totalDays}
                    </td>
                    <td className="p-2 border border-slate-300 text-right font-mono" rowSpan={3}>
                      {isGovtFreeMode ? (
                        'शासकीय / निःशुल्क'
                      ) : isHourly ? (
                        hourlyRate && hourlyRate > 0 ? (
                          numRooms > 1
                            ? `₹${hourlyRate.toLocaleString('en-IN')}/घंटा × ${numRooms}`
                            : `₹${hourlyRate.toLocaleString('en-IN')}/घंटा`
                        ) : (
                          `₹${totalRentAmount.toLocaleString('en-IN')} (फ्लैट दर)`
                        )
                      ) : dailyTotalRent > 0 ? (
                        isMixedRoomRates
                          ? `₹${dailyTotalRent.toLocaleString('en-IN')} (${numRooms} कमरे)`
                          : numRooms > 1
                          ? `₹${singleRoomRent.toLocaleString('en-IN')} × ${numRooms} = ₹${dailyTotalRent.toLocaleString('en-IN')}`
                          : `₹${singleRoomRent.toLocaleString('en-IN')}`
                      ) : (
                        'As per applicable'
                      )}
                    </td>
                    <td className="p-2 border border-slate-300 text-right font-bold font-mono">
                      {totalRentAmount > 0 ? `₹${totalRentAmount.toLocaleString('en-IN')}` : 'As per applicable'}
                    </td>
                  </tr>
                  <tr data-no-break="true" className="bg-blue-50/40 text-[11px]">
                    <td className="p-1.5 pl-4 border border-slate-300 text-blue-900 font-medium">
                      ↳ (क) बैंक / ऑनलाइन (Bank / Online)
                    </td>
                    <td className="p-1.5 border border-slate-300 text-right font-mono font-bold text-blue-900">
                      ₹{bankRent.toLocaleString('en-IN')}
                    </td>
                  </tr>
                  <tr data-no-break="true" className="bg-emerald-50/40 text-[11px]">
                    <td className="p-1.5 pl-4 border border-slate-300 text-emerald-900 font-medium">
                      ↳ (ख) नकद (Cash)
                    </td>
                    <td className="p-1.5 border border-slate-300 text-right font-mono font-bold text-emerald-900">
                      ₹{cashRent.toLocaleString('en-IN')}
                    </td>
                  </tr>
                  <tr className="bg-slate-50">
                    <td className="p-2 border border-slate-300 text-center font-bold">2</td>
                    <td className="p-2 border border-slate-300">
                      खान-पान / भोजन व्यवस्था संग्रह (Food Charges)
                      {foodAmount > 0 && (
                        <span className="block text-[10px] text-slate-500">
                          ({isBankFood ? `बैंक / ऑनलाइन: ₹${bankFood.toLocaleString('en-IN')}` : `नकद: ₹${cashFood.toLocaleString('en-IN')}`})
                        </span>
                      )}
                    </td>
                    <td className="p-2 border border-slate-300 text-center">-</td>
                    <td className="p-2 border border-slate-300 text-right font-medium">
                      {foodAmount > 0
                        ? `₹${foodAmount.toLocaleString('en-IN')}`
                        : (booking.meal_type_status === 'FREE'
                          ? 'निःशुल्क'
                          : (booking.meal_type_status === 'COMPLIMENTARY'
                            ? 'शासकीय'
                            : (booking.meal_type_status === 'NOT REQUIRED'
                              ? 'लागू नहीं'
                              : (booking.meal_type_status === 'AS PER APPLICABLE' || booking.meal_type_status === 'AS_PER_APPLICABLE'
                                ? 'As per Applicable'
                                : 'सशुल्क'))))}
                    </td>
                    <td className="p-2 border border-slate-300 text-right font-bold font-mono">
                      {foodAmount > 0
                        ? `₹${foodAmount.toLocaleString('en-IN')}`
                        : (booking.meal_type_status === 'FREE' || booking.meal_type_status === 'COMPLIMENTARY' || booking.meal_type_status === 'NOT REQUIRED'
                          ? 'निःशुल्क'
                          : (booking.meal_type_status === 'AS PER APPLICABLE' || booking.meal_type_status === 'AS_PER_APPLICABLE'
                            ? 'As per Applicable'
                            : '₹0'))}
                    </td>
                  </tr>
                  {expenditure > 0 && (
                    <tr className="bg-rose-50/60">
                      <td className="p-2 border border-slate-300 text-center font-bold text-rose-700">3</td>
                      <td className="p-2 border border-slate-300 text-rose-800 font-medium">
                        घटाएं: व्यय / खर्च कटौती
                      </td>
                      <td className="p-2 border border-slate-300 text-center text-rose-700">-</td>
                      <td className="p-2 border border-slate-300 text-right font-mono text-rose-700">
                        -₹{expenditure.toLocaleString('en-IN')}
                      </td>
                      <td className="p-2 border border-slate-300 text-right font-bold font-mono text-rose-700">
                        -₹{expenditure.toLocaleString('en-IN')}
                      </td>
                    </tr>
                  )}
                  <tr className="bg-amber-50/80 font-bold text-sm">
                    <td colSpan={4} className="p-2.5 border border-slate-300 text-right text-slate-900">
                      {expenditure > 0
                        ? 'सर्वकुल शुद्ध प्राप्त धनराशि:'
                        : 'कुल प्राप्त धनराशि:'}
                    </td>
                    <td className="p-2.5 border border-slate-300 text-right font-mono text-base font-bold text-blue-900">
                      {grandTotal > 0
                        ? `₹${grandTotal.toLocaleString('en-IN')}/-`
                        : (grossTotal === 0 && expenditure > 0
                          ? '₹0/- (निःशुल्क कक्ष)'
                          : (totalRentAmount > 0 ? `₹${totalRentAmount.toLocaleString('en-IN')}/-` : 'As per applicable'))}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* Footer Signature Blocks */}
            <div data-pdf-block="true" className="pt-8 grid grid-cols-2 gap-4 sm:gap-8 text-center text-xs">
              <div>
                <div className="border-b border-slate-400 w-28 sm:w-40 mx-auto mb-1" />
                <p className="font-bold text-slate-800">हस्ताक्षर अतिथि / अधिकारी</p>
              </div>

              <div>
                <div className="border-b border-slate-400 w-28 sm:w-40 mx-auto mb-1" />
                <p className="font-bold text-blue-950">{collectedBy ? `${collectedBy} (कलेक्शन कर्ता)` : inchargeName}</p>
                <p className="text-[11px] text-slate-500">कार्यालय वरिष्ठ पुलिस अधीक्षक, अयोध्या</p>
              </div>
            </div>

            {/* Bottom note */}
            <div className="mt-6 pt-2 border-t border-slate-300 text-[10px] text-slate-500 text-center">
              यह रसीद पुलिस ऑफिसर्स गेस्ट हाउस (POGH AYD), जनपद अयोध्या द्वारा कंप्यूटर से स्वतः उत्पन्न है।
            </div>

          </div>
        </div>

        {/* Fixed Footer Action Bar */}
        <div className="p-3 sm:px-5 sm:py-3.5 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 text-sm no-print shrink-0">
          <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 sm:gap-2.5 w-full sm:w-auto">
            <button
              type="button"
              onClick={handleDownloadPDF}
              disabled={downloading}
              className="h-10 sm:h-11 px-3 sm:px-5 rounded-xl text-xs sm:text-sm font-semibold bg-blue-700 hover:bg-blue-600 text-white transition shadow-sm disabled:opacity-50 flex items-center justify-center gap-1.5 sm:gap-2 cursor-pointer active:scale-95"
            >
              <Download className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
              <span className="truncate">{downloading ? (language === 'hi' ? 'डाउनलोड...' : 'Downloading...') : (language === 'hi' ? 'PDF रसीद' : 'PDF Receipt')}</span>
            </button>
            <button
              type="button"
              onClick={handlePrint}
              className="h-10 sm:h-11 px-3 sm:px-5 rounded-xl text-xs sm:text-sm font-semibold bg-slate-900 hover:bg-slate-800 text-white transition shadow-sm flex items-center justify-center gap-1.5 sm:gap-2 cursor-pointer active:scale-95"
            >
              <Printer className="w-4 h-4 sm:w-5 sm:h-5 text-amber-400 shrink-0" />
              <span>{language === 'hi' ? 'प्रिंट करें' : 'Print'}</span>
            </button>
          </div>

          <button
            onClick={onClose}
            className="h-10 sm:h-11 px-5 sm:px-6 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs sm:text-sm font-semibold transition cursor-pointer w-full sm:w-auto"
          >
            {language === 'hi' ? 'बंद करें' : 'Close'}
          </button>
        </div>

      </div>
    </div>
  );
};
