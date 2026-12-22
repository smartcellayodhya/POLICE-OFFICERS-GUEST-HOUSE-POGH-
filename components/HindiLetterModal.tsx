'use client';

import React, { useRef, useState, useEffect } from 'react';
import { Booking } from '@/lib/types';
import { formatToHindiDate, formatToDisplayDate, formatToISODate } from '@/lib/dateUtils';
import { getWhatsAppUrl } from '@/lib/whatsapp';
import { SUITS } from '@/lib/constants';
import {
  extractGroupIdFromNotes,
  extractDispatchNoFromNotes,
  extractCheckInDateFromNotes,
  extractCheckOutDateFromNotes,
  extractRatePerRoomFromNotes,
  formatGuestDisplayName,
  isHourlyBooking,
  extractStayHoursFromNotes,
  extractHourlyRateFromNotes,
  parseBookingMeta,
  getAllocatedSuiteNames,
  getBookingSuiteAmount,
  getMaxSuiteRate,
  calculateBookingRent,
} from '@/lib/bookingUtils';
import { X, Printer, Download, Share2 } from 'lucide-react';
import { downloadElementAsPDF, printDocumentDirectly } from '@/lib/pdfUtils';
import { useLanguage } from '@/lib/languageContext';

interface HindiLetterModalProps {
  isOpen: boolean;
  onClose: () => void;
  booking: Booking | null;
  relatedBookings?: Booking[];
}

export const HindiLetterModal: React.FC<HindiLetterModalProps> = ({
  isOpen,
  onClose,
  booking,
  relatedBookings = [],
}) => {
  const { language } = useLanguage();
  const printRef = useRef<HTMLDivElement>(null);
  const [downloading, setDownloading] = useState(false);

  // Dynamic In-Charge / Contact Person (Editable and persists in localStorage)
  const [contactPerson, setContactPerson] = useState<string>('उ0नि0 यदुनाथ मो0न0-8317041684');
  const [checkInTime, setCheckInTime] = useState(() => {
    const meta = parseBookingMeta(booking?.notes);
    return booking?.check_in_time || meta.checkInTime || '12:00 PM';
  });
  const [checkOutTime, setCheckOutTime] = useState(() => {
    const meta = parseBookingMeta(booking?.notes);
    return booking?.check_out_time || meta.checkOutTime || '12:00 PM';
  });

  useEffect(() => {
    if (booking) {
      const meta = parseBookingMeta(booking.notes);
      setCheckInTime(booking.check_in_time || meta.checkInTime || '12:00 PM');
      setCheckOutTime(booking.check_out_time || meta.checkOutTime || '12:00 PM');
    }
  }, [booking]);

  useEffect(() => {
    if (isOpen && typeof window !== 'undefined') {
      const saved = localStorage.getItem('pogh_contact_person');
      if (saved) setContactPerson(saved);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || !booking) return null;

  // Determine full date range and stay duration
  const allGuestBookings = relatedBookings.length > 0 ? relatedBookings : [booking];
  const sortedDates = allGuestBookings.map((b) => b.booking_date).sort();

  const isHourly = isHourlyBooking(booking);
  const stayHours = extractStayHoursFromNotes(booking.notes) || (booking.stay_hours ? Number(booking.stay_hours) : 2);
  const hourlyRate = extractHourlyRateFromNotes(booking.notes) || (booking.hourly_rate ? Number(booking.hourly_rate) : undefined);

  const notesCin = extractCheckInDateFromNotes(booking.notes);
  const notesCout = extractCheckOutDateFromNotes(booking.notes);

  const checkInDate = notesCin || sortedDates[0];
  let checkOutDate = notesCout || sortedDates[sortedDates.length - 1];

  // If no notesCout is recorded, default checkout to day after the final occupied night
  if (!isHourly && !notesCout && sortedDates.length > 1) {
    const nextDay = new Date(checkOutDate + 'T00:00:00');
    if (!isNaN(nextDay.getTime())) {
      nextDay.setDate(nextDay.getDate() + 1);
      checkOutDate = formatToISODate(nextDay);
    }
  }

  // Calculate actual nights / days (e.g. 12th to 13th = 1 day!)
  const dCin = new Date(checkInDate + 'T00:00:00');
  const dCout = new Date(checkOutDate + 'T00:00:00');
  const diffDays = Math.round((dCout.getTime() - dCin.getTime()) / 86400000);
  const totalDays = isHourly ? 1 : Math.max(diffDays > 0 ? diffDays : 1, allGuestBookings.length);

  const docYear = checkInDate?.slice(0, 4) || String(new Date().getFullYear());
  // Reference and dispatch number
  const bookingRef =
    booking.group_id ||
    extractGroupIdFromNotes(booking.notes) ||
    `POGH-${docYear}-${String(booking.id).slice(0, 4).toUpperCase()}`;

  const dispatchNo =
    booking.dispatch_no ||
    extractDispatchNoFromNotes(booking.notes) ||
    bookingRef.replace(`POGH-${docYear}-`, '') ||
    '001';

  // Identify suites booked
  const suitNames = getAllocatedSuiteNames(booking);
  let dailyRate = 0;
  SUITS.forEach((s) => {
    const amt = getBookingSuiteAmount(booking, s.id);
    if (amt > 0) dailyRate += amt;
  });

  const suitsDisplay = suitNames.length > 0 ? suitNames.join(', ') : 'Suite 1';
  const numRooms = suitNames.length || 1;
  
  // Room rent per day (handles uniform multi-room rates and mixed paid+free / mixed per-suite tariffs cleanly)
  const allocatedRates = SUITS.map((s) => getBookingSuiteAmount(booking, s.id)).filter((a) => a > 0);
  const paidSuiteRates = allocatedRates.filter((a) => a > 1);
  const hasFreeMixed = paidSuiteRates.length > 0 && allocatedRates.some((a) => a === 1);
  const isMixedRoomRates = hasFreeMixed || (paidSuiteRates.length > 1 && new Set(paidSuiteRates).size > 1);
  const metaRoomRate = extractRatePerRoomFromNotes(booking.notes);
  const suitRateFound = getMaxSuiteRate(booking);
  const calculatedRent = calculateBookingRentFallback();

  function calculateBookingRentFallback(): number {
    if (isMixedRoomRates) {
      return paidSuiteRates.reduce((acc, a) => acc + a, 0);
    }
    if (metaRoomRate > 0) {
      if (numRooms > 1 && dailyRate > 0 && metaRoomRate === dailyRate && Number(booking.total_amount) === dailyRate) {
        return Math.round(metaRoomRate / numRooms);
      }
      return metaRoomRate;
    }
    if (suitRateFound > 1) return suitRateFound;
    if (numRooms > 1 && Number(booking.total_amount) > 0) {
      return Math.round(Number(booking.total_amount) / numRooms);
    }
    return Number(booking.total_amount) || 0;
  }

  const bookingRent = calculatedRent;
  const dailyStayTotalRent = calculateBookingRent(booking) || (isMixedRoomRates ? bookingRent : bookingRent * numRooms);
  const hasRentAmount = !isNaN(bookingRent) && bookingRent > 0;
  const rentDisplay = hasRentAmount ? `₹${bookingRent.toLocaleString('en-IN')}/-` : 'As per applicable';
  const reservationVerb = numRooms > 1 ? 'आरक्षित किए गए हैं' : 'आरक्षित किया गया है';

  const getMealLabel = (st?: string) => {
    if (st === 'PAID') return 'सशुल्क';
    if (st === 'COMPLIMENTARY') return 'शासकीय / वीआईपी';
    if (st === 'NOT REQUIRED') return 'लागू नहीं';
    if (st === 'AS PER APPLICABLE' || st === 'AS_PER_APPLICABLE') return 'As per Applicable';
    if (st === 'FREE') return 'निःशुल्क';
    if (st === 'PENDING') return 'लंबित';
    return st || 'सशुल्क';
  };

  const todayHindi = formatToHindiDate(new Date());
  const cinHindi = formatToHindiDate(checkInDate);
  const coutHindi = formatToHindiDate(checkOutDate);

  const isSingleDay = checkInDate === checkOutDate;

  const letterDetails = {
    guest_name: booking.guest_name,
    mobile_number: booking.mobile_number,
    reference: booking.reference,
    booking_ref_no: bookingRef,
    dispatch_no: dispatchNo,
    check_in_date: checkInDate,
    check_out_date: checkOutDate,
    check_in_time: checkInTime,
    check_out_time: checkOutTime,
    suits: suitNames,
    total_days: totalDays,
    total_amount: dailyStayTotalRent > 0 ? dailyStayTotalRent : 0,
    meal_type_status: booking.meal_type_status || 'PAID',
    contact_person: contactPerson,
    dates: sortedDates,
    booking_type: (isHourly ? 'HOURLY' : 'STANDARD') as 'STANDARD' | 'HOURLY',
    stay_hours: stayHours,
    hourly_rate: hourlyRate,
  };

  const handlePrint = () => {
    if (printRef.current) {
      printDocumentDirectly(printRef.current, `POGH_Letter_${bookingRef}`);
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
        filename: `POGH_Letter_${bookingRef}_${(booking.guest_name || 'Guest').replace(/\s+/g, '_')}.pdf`,
      });
    } catch (err) {
      console.error('Failed to generate PDF', err);
      alert('पीडीएफ तैयार करने में समस्या आई। आप प्रिंट (Print) बटन से भी पीडीएफ सुरक्षित कर सकते हैं।');
    } finally {
      setDownloading(false);
    }
  };

  const handleWhatsApp = () => {
    const url = getWhatsAppUrl(letterDetails);
    const opened = window.open(url, '_blank', 'noopener,noreferrer');
    if (!opened) {
      window.location.href = url;
    }
  };

  return (
    <div 
      onClick={onClose}
      className="fixed inset-0 z-50 overflow-y-auto p-2 sm:p-4 bg-slate-950/70 backdrop-blur-xs flex items-start justify-center"
    >
      <div 
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-2xl shadow-2xl max-w-4xl w-full border border-slate-200 overflow-hidden my-1 sm:my-6 flex flex-col max-h-[92vh] animate-in fade-in zoom-in-95 duration-150"
      >
        
        {/* Modal Action Bar */}
        <div className="px-3.5 py-2.5 sm:px-5 sm:py-3.5 bg-slate-900 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-3 border-b border-amber-500 no-print">
          <div className="flex items-center justify-between w-full sm:w-auto">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm sm:text-base font-bold">{language === 'hi' ? 'आधिकारिक कक्ष आवंटन पत्र' : 'Official Room Allotment Letter'}</h3>
                <span className="text-[11px] sm:text-xs px-2 py-0.5 rounded bg-amber-400 text-slate-950 font-bold font-mono">
                  {bookingRef}
                </span>
              </div>
              <p className="text-[11px] sm:text-xs text-slate-300 font-hindi truncate max-w-[280px] sm:max-w-md">
                {language === 'hi' ? `वरिष्ठ पुलिस अधीक्षक, जनपद अयोध्या - आधिकारिक आवंटन पत्र (पत्रांक: ${dispatchNo})` : `Senior Superintendent of Police, Ayodhya - Official Allotment Letter (Dispatch: ${dispatchNo})`}
              </p>
            </div>

            {/* Mobile close button right in header */}
            <button
              type="button"
              onClick={onClose}
              className="sm:hidden p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer"
              title={language === 'hi' ? 'बंद करें' : 'Close'}
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto justify-between sm:justify-end">
            {/* In-Charge / Contact Person Editor (No-Print) */}
            <div className="flex items-center gap-1.5 bg-slate-800 px-2.5 py-1 rounded-xl border border-slate-700 w-full sm:w-auto">
              <span className="text-[11px] text-amber-400 font-bold whitespace-nowrap">{language === 'hi' ? 'प्रभारी:' : 'In-Charge:'}</span>
              <input
                type="text"
                value={contactPerson}
                onChange={(e) => {
                  setContactPerson(e.target.value);
                  if (typeof window !== 'undefined') {
                    localStorage.setItem('pogh_contact_person', e.target.value);
                  }
                }}
                placeholder={language === 'hi' ? 'प्रभारी का नाम व संपर्क' : 'In-Charge Name & Contact'}
                className="bg-slate-950 text-amber-300 text-xs px-2 py-1 rounded-lg border border-slate-700 focus:border-amber-400 outline-none flex-1 sm:w-52 font-sans font-semibold"
                title={language === 'hi' ? 'प्रभारी का नाम व मोबाइल नंबर' : 'In-Charge Name & Mobile'}
              />
            </div>

            {/* Desktop close button */}
            <button
              type="button"
              onClick={onClose}
              className="hidden sm:flex p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer"
              title={language === 'hi' ? 'बंद करें' : 'Close'}
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Action / Guidance Banner */}
        <div className="bg-emerald-50 border-b border-emerald-200 px-3.5 py-1.5 sm:px-5 sm:py-2 flex items-center justify-between text-[11px] sm:text-xs text-emerald-900 no-print">
          <div className="flex items-center gap-2">
            <span className="flex h-2 w-2 rounded-full bg-emerald-500 animate-pulse shrink-0"></span>
            <span className="font-bold">
              ✓ {language === 'hi' ? 'बुकिंग सुरक्षित हो चुकी है! यहाँ से पत्र का PDF डाउनलोड करें अथवा प्रिंट निकालें।' : 'Booking saved! Download PDF or print official letter below.'}
            </span>
          </div>
          <div className="hidden sm:flex items-center gap-2 text-emerald-800 text-[11px] font-mono font-semibold">
            <span>{language === 'hi' ? 'आवंटन संदर्भ:' : 'Allotment Ref:'} {bookingRef}</span>
          </div>
        </div>

        {/* Scrollable Letter Preview Area */}
        <div className="p-1 sm:p-6 md:p-8 overflow-y-auto overflow-x-auto bg-slate-100 flex justify-center">
          
          {/* A4 Printable Document Paper */}
          <div
            id="printable-letter"
            ref={printRef}
            className="w-full max-w-[210mm] bg-white p-4 sm:p-8 shadow-lg border border-slate-200 text-slate-900 font-hindi leading-relaxed text-sm select-text"
            style={{ WebkitPrintColorAdjust: 'exact', printColorAdjust: 'exact' }}
          >
            {/* Top Police Decorative Double Border */}
            <div
              className="border-t-2 border-b border-blue-900 pb-0.5 mb-5"
              style={{ borderColor: '#1e3a8a', WebkitPrintColorAdjust: 'exact', printColorAdjust: 'exact' }}
            />

            {/* Emblem and Official Header */}
            <div className="text-center mb-4">
              <div className="w-16 h-16 sm:w-20 sm:h-20 mx-auto mb-1.5 flex items-center justify-center border-0 border-none outline-none shadow-none">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/up_police_logo.png"
                  alt="UP Police Emblem"
                  className="w-full h-full object-contain border-0 border-none outline-none shadow-none"
                  style={{ border: 'none', outline: 'none', boxShadow: 'none', filter: 'none' }}
                />
              </div>
              <h1 className="text-xl sm:text-2xl font-bold text-blue-900 tracking-wide">
                कार्यालय वरिष्ठ पुलिस अधीक्षक, जनपद अयोध्या
              </h1>
              <h2 className="text-sm font-semibold text-slate-700 mt-0.5">
                पुलिस ऑफिसर्स गेस्ट हाउस, जनपद अयोध्या (उ0प्र0)
              </h2>
            </div>

            <div className="border-b border-slate-300 mb-4" />

            {/* Auto Dispatch Number & Hindi Date */}
            <div className="flex justify-between items-center text-xs font-semibold text-slate-800 mb-4">
              <div>
                पत्रांक: <span className="font-bold text-blue-900">पी.ओ.जी.एच. / {docYear} / {dispatchNo}</span>
              </div>
              <div>दिनांक: {todayHindi}</div>
            </div>

            {/* Recipient */}
            <div className="mb-4 space-y-0.5">
              <div className="font-bold text-slate-900">सेवा में,</div>
              <div className="pl-6 font-semibold text-slate-800 text-base">
                {formatGuestDisplayName(booking.guest_name || '')}
              </div>
              <div className="pl-6 text-sm text-slate-950 font-black font-mono">
                मो०नं०- {booking.mobile_number || '-'}
              </div>
            </div>

            {/* Subject */}
            <div
              className="mb-4 p-2 bg-slate-50 border-l-4 border-blue-900 text-slate-900 font-bold text-xs sm:text-sm"
              style={{ borderLeftColor: '#1e3a8a', backgroundColor: '#f8fafc', WebkitPrintColorAdjust: 'exact', printColorAdjust: 'exact' }}
            >
              विषय: पुलिस ऑफिसर्स गेस्ट हाउस में सुइट आरक्षित किये जाने की पुष्टि के संबंध में।
            </div>

            {/* Salutation and Body */}
            <div className="mb-4 space-y-2 text-slate-800">
              <p className="font-semibold">महोदय,</p>
              <p className="indent-8 text-justify leading-relaxed">
                {isHourly ? (
                  <>
                    अवगत कराना है कि पुलिस ऑफिसर्स गेस्ट हाउस में दिनांक <strong>{cinHindi} को अल्पकालिक प्रवास ({stayHours > 9 ? stayHours : `0${stayHours}`} घंटे हेतु, समय {checkInTime} से {checkOutTime} तक)</strong> आपके प्रवास हेतु <strong>{numRooms}</strong> रूम {reservationVerb}, जिसका विवरण निम्नवत है:-
                  </>
                ) : isSingleDay ? (
                  <>
                    अवगत कराना है कि पुलिस ऑफिसर्स गेस्ट हाउस में दिनांक <strong>{cinHindi} को (01 दिवस हेतु)</strong> आपके प्रवास हेतु <strong>{numRooms}</strong> रूम {reservationVerb}, जिसका विवरण निम्नवत है:-
                  </>
                ) : (
                  <>
                    अवगत कराना है कि पुलिस ऑफिसर्स गेस्ट हाउस में दिनांक <strong>{cinHindi}</strong> से{' '}
                    <strong>{coutHindi}</strong> तक (कुल <strong>{totalDays > 9 ? totalDays : `0${totalDays}`} दिवस हेतु</strong>) आपके प्रवास हेतु <strong>{numRooms}</strong> रूम {reservationVerb}, जिसका विवरण निम्नवत है:-
                  </>
                )}
              </p>
            </div>

            {/* Structured Booking Details Table */}
            <div data-pdf-block="true" className="mb-4 overflow-hidden rounded-lg border border-slate-300 shadow-xs">
              <table className="w-full border-collapse text-xs text-slate-800 bg-white" style={{ borderSpacing: 0 }}>
                <thead>
                  <tr
                    className="bg-blue-900 text-white font-bold"
                    style={{ backgroundColor: '#1e3a8a', color: '#ffffff', WebkitPrintColorAdjust: 'exact', printColorAdjust: 'exact' }}
                  >
                    <th
                      className="w-[34%] px-3.5 text-left font-bold border-r border-blue-800"
                      style={{ verticalAlign: 'middle', borderRightColor: '#1e40af', paddingTop: '6px', paddingBottom: '9px', lineHeight: '1.25' }}
                    >
                      विवरण
                    </th>
                    <th
                      className="w-[66%] px-3.5 text-left font-bold"
                      style={{ verticalAlign: 'middle', paddingTop: '6px', paddingBottom: '9px', lineHeight: '1.25' }}
                    >
                      सूचना
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  <tr className="hover:bg-slate-50">
                    <td
                      className="w-[34%] px-3.5 font-semibold text-slate-700 border-r border-slate-200"
                      style={{ verticalAlign: 'middle', borderRightColor: '#e2e8f0', paddingTop: '5px', paddingBottom: '9px', lineHeight: '1.25' }}
                    >
                      गेस्ट का नाम
                    </td>
                    <td
                      className="w-[66%] px-3.5 font-bold text-slate-900"
                      style={{ verticalAlign: 'middle', paddingTop: '5px', paddingBottom: '9px', lineHeight: '1.25' }}
                    >
                      {formatGuestDisplayName(booking.guest_name || '')}
                    </td>
                  </tr>
                  <tr className="hover:bg-slate-50">
                    <td
                      className="w-[34%] px-3.5 font-semibold text-slate-700 border-r border-slate-200"
                      style={{ verticalAlign: 'middle', borderRightColor: '#e2e8f0', paddingTop: '5px', paddingBottom: '9px', lineHeight: '1.25' }}
                    >
                      कब से कब तक
                    </td>
                    <td
                      className="w-[66%] px-3.5 text-slate-800"
                      style={{ verticalAlign: 'middle', paddingTop: '5px', paddingBottom: '9px', lineHeight: '1.25' }}
                    >
                      {isHourly
                        ? `दि० ${cinHindi} (समय ${checkInTime} से ${checkOutTime} तक)`
                        : isSingleDay
                        ? `दि० ${cinHindi} (01 दिवस)`
                        : `दि० ${cinHindi} से ${coutHindi} तक (${totalDays > 9 ? totalDays : `0${totalDays}`} दिवस)`}
                    </td>
                  </tr>
                  <tr className="hover:bg-slate-50">
                    <td
                      className="w-[34%] px-3.5 font-semibold text-slate-700 border-r border-slate-200"
                      style={{ verticalAlign: 'middle', borderRightColor: '#e2e8f0', paddingTop: '5px', paddingBottom: '9px', lineHeight: '1.25' }}
                    >
                      रूम की संख्या
                    </td>
                    <td
                      className="w-[66%] px-3.5 text-slate-800"
                      style={{ verticalAlign: 'middle', paddingTop: '5px', paddingBottom: '9px', lineHeight: '1.25' }}
                    >
                      {numRooms} रूम
                    </td>
                  </tr>
                  <tr className="hover:bg-slate-50">
                    <td
                      className="w-[34%] px-3.5 font-semibold text-slate-700 border-r border-slate-200"
                      style={{ verticalAlign: 'middle', borderRightColor: '#e2e8f0', paddingTop: '5px', paddingBottom: '9px', lineHeight: '1.25' }}
                    >
                      सुइट नम्बर
                    </td>
                    <td
                      className="w-[66%] px-3.5 font-bold text-blue-900"
                      style={{ verticalAlign: 'middle', paddingTop: '5px', paddingBottom: '9px', lineHeight: '1.25' }}
                    >
                      {suitsDisplay}
                    </td>
                  </tr>
                  <tr className="hover:bg-slate-50">
                    <td
                      className="w-[34%] px-3.5 font-semibold text-slate-700 border-r border-slate-200"
                      style={{ verticalAlign: 'middle', borderRightColor: '#e2e8f0', paddingTop: '5px', paddingBottom: '9px', lineHeight: '1.25' }}
                    >
                      चेक-इन / चेक-आउट
                    </td>
                    <td
                      className="w-[66%] px-3.5 text-slate-800"
                      style={{ verticalAlign: 'middle', paddingTop: '5px', paddingBottom: '9px', lineHeight: '1.25' }}
                    >
                      {isHourly
                        ? `समय ${checkInTime} से ${checkOutTime} (दिनांक ${cinHindi})`
                        : `${cinHindi} (${checkInTime}) / ${coutHindi} (${checkOutTime})`}
                    </td>
                  </tr>
                  <tr className="hover:bg-slate-50">
                    <td
                      className="w-[34%] px-3.5 font-semibold text-slate-700 border-r border-slate-200"
                      style={{ verticalAlign: 'middle', borderRightColor: '#e2e8f0', paddingTop: '5px', paddingBottom: '9px', lineHeight: '1.25' }}
                    >
                      {isHourly ? 'ठहराव की अवधि' : 'कुल दिन'}
                    </td>
                    <td
                      className="w-[66%] px-3.5 text-slate-800"
                      style={{ verticalAlign: 'middle', paddingTop: '5px', paddingBottom: '9px', lineHeight: '1.25' }}
                    >
                      {isHourly ? `अल्पकालिक ठहराव (${stayHours} घंटे)` : `${totalDays} दिन (${totalDays} रात्रि)`}
                    </td>
                  </tr>
                  <tr className="hover:bg-slate-50">
                    <td
                      className="w-[34%] px-3.5 font-semibold text-slate-700 border-r border-slate-200"
                      style={{ verticalAlign: 'middle', borderRightColor: '#e2e8f0', paddingTop: '5px', paddingBottom: '9px', lineHeight: '1.25' }}
                    >
                      भोजन व्यवस्था स्थिति
                    </td>
                    <td
                      className="w-[66%] px-3.5 font-semibold text-emerald-700"
                      style={{ verticalAlign: 'middle', paddingTop: '5px', paddingBottom: '9px', lineHeight: '1.25' }}
                    >
                      {getMealLabel(booking.meal_type_status)}
                    </td>
                  </tr>
                  <tr
                    className="bg-amber-50/60 font-bold text-slate-900"
                    style={{ backgroundColor: '#fef3c7', WebkitPrintColorAdjust: 'exact', printColorAdjust: 'exact' }}
                  >
                    <td
                      className="w-[34%] px-3.5 font-semibold text-amber-900 border-r border-amber-300"
                      style={{ verticalAlign: 'middle', borderRightColor: '#fde68a', paddingTop: '5px', paddingBottom: '9px', lineHeight: '1.25' }}
                    >
                      {isHourly
                        ? (hourlyRate && hourlyRate > 0 ? 'किराया (प्रति कमरा / प्रति घंटा)' : 'कमरा किराया (अल्पकालिक)')
                        : (isMixedRoomRates ? 'संयुक्त प्रति दिन किराया' : 'प्रति रूम प्रति दिन किराया')}
                    </td>
                    <td
                      className="w-[66%] px-3.5 text-amber-950 font-sans text-sm font-bold"
                      style={{ verticalAlign: 'middle', paddingTop: '5px', paddingBottom: '9px', lineHeight: '1.25' }}
                    >
                      {isHourly
                        ? (hourlyRate && hourlyRate > 0 ? `₹${hourlyRate}/- प्रति घंटा` : rentDisplay)
                        : rentDisplay}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* Contact Person (Clean text without any buttons inside letter) */}
            <div className="mb-3.5 p-2 bg-slate-50 rounded border border-slate-200 text-xs font-bold text-slate-900 leading-normal">
              संपर्क सूत्र ऑफिसर्स गेस्ट हाउस- {contactPerson}
            </div>

            {/* Closing Salutation */}
            <p className="mb-3.5 text-xs text-slate-700 italic">
              हम आपके स्वागत के लिए उत्सुक हैं और आशा करते हैं कि आपका प्रवास सुखद रहेगा।
            </p>

            {/* Bottom Row: Left has प्रतिलिपि, Right has आज्ञा से / वरिष्ठ पुलिस अधीक्षक */}
            <div data-pdf-block="true" className="flex flex-row items-start justify-between gap-4 sm:gap-6 pt-1">
              {/* Left Side: प्रतिलिपि */}
              <div className="flex-1 text-xs text-slate-800 space-y-1">
                <div className="font-bold text-slate-900">प्रतिलिपि:</div>
                <p className="pl-3 leading-relaxed text-[11px] text-slate-700">
                  प्रभारी पुलिस ऑफिसर्स गेस्ट हाउस, पुलिस लाइन, अयोध्या को संबंधित से समन्वय स्थापित करते हुए आवश्यक कार्यवाही हेतु प्रेषित।
                </p>
              </div>

              {/* Right Side: आज्ञा से / वरिष्ठ पुलिस अधीक्षक */}
              <div className="text-center text-xs font-bold text-slate-900 flex-shrink-0 self-end sm:self-auto min-w-[130px] sm:min-w-[140px]">
                <div className="space-y-0.5">
                  <div>आज्ञा से</div>
                  <div className="h-6" />
                  <div>वरिष्ठ पुलिस अधीक्षक</div>
                  <div>जनपद अयोध्या</div>
                </div>
              </div>
            </div>
          </div>

        </div>

        {/* Modal Bottom Footer */}
        <div className="p-3 sm:px-5 sm:py-3.5 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 text-sm no-print shrink-0">
          <div className="grid grid-cols-3 sm:flex sm:items-center gap-2 sm:gap-2.5 w-full sm:w-auto">
            <button
              type="button"
              onClick={handleDownloadPDF}
              disabled={downloading}
              className="h-10 sm:h-11 px-2.5 sm:px-5 rounded-xl text-xs sm:text-sm font-semibold bg-blue-700 hover:bg-blue-600 text-white transition shadow-sm disabled:opacity-50 flex items-center justify-center gap-1.5 sm:gap-2 cursor-pointer active:scale-95"
            >
              <Download className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
              <span className="truncate">{downloading ? (language === 'hi' ? 'डाउनलोड...' : 'Downloading...') : 'PDF'}</span>
            </button>
            <button
              type="button"
              onClick={handlePrint}
              className="h-10 sm:h-11 px-2.5 sm:px-5 rounded-xl text-xs sm:text-sm font-semibold bg-slate-900 hover:bg-slate-800 text-white transition shadow-sm flex items-center justify-center gap-1.5 sm:gap-2 cursor-pointer active:scale-95"
            >
              <Printer className="w-4 h-4 sm:w-5 sm:h-5 text-amber-400 shrink-0" />
              <span>{language === 'hi' ? 'प्रिंट' : 'Print'}</span>
            </button>
            <button
              type="button"
              onClick={handleWhatsApp}
              className="h-10 sm:h-11 px-2.5 sm:px-5 rounded-xl text-xs sm:text-sm font-semibold bg-emerald-600 hover:bg-emerald-500 text-white transition shadow-sm flex items-center justify-center gap-1.5 sm:gap-2 cursor-pointer active:scale-95"
            >
              <Share2 className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
              <span>WhatsApp</span>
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
