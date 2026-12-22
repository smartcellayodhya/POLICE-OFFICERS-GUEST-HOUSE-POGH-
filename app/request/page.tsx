'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { BookingRequest } from '@/lib/types';
import { REFERENCES } from '@/lib/constants';
import { formatToDisplayDate, formatToISODate, getTodayIST, shiftISODate } from '@/lib/dateUtils';
import { apiSubmitBookingRequest, apiTrackBookingRequest } from '@/lib/requestUtils';
import { copyTextSafely } from '@/lib/clipboard';
import {
  Send,
  Search,
  CheckCircle2,
  AlertCircle,
  Copy,
  Calendar,
  Clock,
  Phone,
  User,
  ArrowLeft,
  Loader2,
  Languages,
  Shield,
  Briefcase,
  Building,
} from 'lucide-react';

export default function BookingRequestPublicPage() {
  const [lang, setLang] = useState<'en' | 'hi'>('en');
  const isEn = lang === 'en';

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('pogh_user_selected_lang');
      if (saved === 'hi' || saved === 'en') {
        setLang(saved);
      }
    }
  }, []);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = lang;
    }
  }, [lang]);

  const computeCheckOutFromHours = (startTimeStr: string, hrs: number): string => {
    const m = startTimeStr.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
    let totalMins = 10 * 60;
    if (m) {
      let hh = parseInt(m[1], 10);
      const mm = parseInt(m[2], 10);
      const ap = m[3].toUpperCase();
      if (ap === 'PM' && hh < 12) hh += 12;
      if (ap === 'AM' && hh === 12) hh = 0;
      totalMins = hh * 60 + mm;
    }
    const endMins = (totalMins + Math.round(hrs * 60)) % (24 * 60);
    const endH24 = Math.floor(endMins / 60);
    const endM = endMins % 60;
    const suffix = endH24 >= 12 ? 'PM' : 'AM';
    const endH12 = endH24 % 12 === 0 ? 12 : endH24 % 12;
    return `${String(endH12).padStart(2, '0')}:${String(endM).padStart(2, '0')} ${suffix}`;
  };

  const togglePublicLang = () => {
    const nextLang = lang === 'en' ? 'hi' : 'en';
    setLang(nextLang);
    if (typeof window !== 'undefined') {
      localStorage.setItem('pogh_user_selected_lang', nextLang);
    }
  };

  const [activeTab, setActiveTab] = useState<'request' | 'track'>('request');

  // Form State
  const [nameHonorific, setNameHonorific] = useState('श्री');
  const [guestName, setGuestName] = useState('');
  const [mobileNumber, setMobileNumber] = useState('');
  const [designation, setDesignation] = useState('');
  const [department, setDepartment] = useState('');

  // Default dates: Today & Tomorrow using local IST calendar
  const todayISO = getTodayIST();
  const tomorrowISO = shiftISODate(todayISO, 1);

  const [checkInDate, setCheckInDate] = useState(todayISO);
  const [checkOutDate, setCheckOutDate] = useState(tomorrowISO);
  const [checkInTime, setCheckInTime] = useState('12:00 PM');
  const [checkOutTime, setCheckOutTime] = useState('12:00 PM');

  const [stayType, setStayType] = useState<'STANDARD' | 'HOURLY'>('STANDARD');
  const [hourlyHours, setHourlyHours] = useState<number>(4);

  const handleCheckInDateChange = (newCin: string) => {
    setCheckInDate(newCin);
    if (stayType === 'HOURLY') {
      setCheckOutDate(newCin);
      return;
    }
    if (!checkOutDate || checkOutDate <= newCin) {
      const d = new Date(newCin + 'T00:00:00');
      d.setDate(d.getDate() + 1);
      setCheckOutDate(formatToISODate(d));
    }
  };

  const [reference, setReference] = useState('SSP SIR');
  const [customRef, setCustomRef] = useState('');
  const [notes, setNotes] = useState('');

  // UI state
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [submittedRequest, setSubmittedRequest] = useState<BookingRequest | null>(null);
  const [copied, setCopied] = useState(false);

  // Tracking State
  const [trackQuery, setTrackQuery] = useState('');
  const [trackingLoading, setTrackingLoading] = useState(false);
  const [trackResults, setTrackResults] = useState<BookingRequest[] | null>(null);
  const [trackError, setTrackError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    const trimmedGuestName = guestName.trim();
    if (!trimmedGuestName) {
      setErrorMsg(isEn ? 'Please enter guest name.' : 'कृपया अतिथि का नाम दर्ज करें।');
      return;
    }
    const hasHonorificPrefix = /^(श्री|श्रीमती|सुश्री|डॉ०|डाॅ०|डा०|डॉक्टर|dr\.?|mrs\.?|ms\.?|mr\.?|shri)/i.test(trimmedGuestName);
    const finalGuestName = nameHonorific && !hasHonorificPrefix
      ? `${nameHonorific} ${trimmedGuestName}`
      : trimmedGuestName;

    const cleanMobile = mobileNumber.replace(/\D/g, '');
    if (cleanMobile.length < 10) {
      setErrorMsg(isEn ? 'Please enter a valid 10-digit mobile number.' : 'कृपया 10 अंकों का सक्रिय मोबाइल नंबर दर्ज करें।');
      return;
    }

    if (!checkInDate || !checkOutDate) {
      setErrorMsg(isEn ? 'Please select valid check-in and check-out dates.' : 'कृपया आगमन एवं प्रस्थान की मान्य तिथियां चुनें।');
      return;
    }

    if (checkOutDate < checkInDate) {
      setErrorMsg(isEn ? 'Check-out date cannot be before check-in date.' : 'प्रस्थान तिथि आगमन तिथि से पूर्व नहीं हो सकती।');
      return;
    }

    if (!reference.trim() || (reference === 'OTHER' && !customRef.trim())) {
      setErrorMsg(isEn ? 'Please select or enter a valid reference.' : 'कृपया संदर्भ (Reference) अवश्य चुनें अथवा दर्ज करें।');
      return;
    }

    setSubmitting(true);
    try {
      const payload: Partial<BookingRequest> = {
        guest_name: finalGuestName,
        designation: designation.trim() || undefined,
        department: department.trim() || undefined,
        mobile_number: cleanMobile.slice(-10),
        reference: reference === 'OTHER' ? customRef.trim() || 'OTHER' : reference,
        check_in_date: checkInDate,
        check_out_date: stayType === 'HOURLY' ? checkInDate : checkOutDate,
        check_in_time: checkInTime.trim() || '12:00 PM',
        check_out_time: checkOutTime.trim() || '12:00 PM',
        stay_type: stayType,
        notes: [
          notes.trim(),
          stayType === 'HOURLY' ? `अल्पकालिक प्रवास: ${hourlyHours} घंटे` : '',
        ].filter(Boolean).join(' | ') || undefined,
      };

      const res = await apiSubmitBookingRequest(payload);
      if (res.success && res.request) {
        setSubmittedRequest(res.request);
      } else {
        setErrorMsg(res.error || (isEn ? 'Failed to submit request. Please try again.' : 'अनुरोध सबमिट करने में विफल। कृपया पुनः प्रयास करें।'));
      }
    } catch (err: any) {
      setErrorMsg(err.message || (isEn ? 'Network error. Could not submit request.' : 'नेटवर्क समस्या के कारण सबमिट नहीं हो सका।'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleTrackSearch = async (e?: React.FormEvent, explicitQuery?: string) => {
    if (e) e.preventDefault();
    const clean = (explicitQuery ?? trackQuery).trim();
    if (!clean) return;

    const cleanMobile = clean.replace(/\D/g, '');
    const isMobile = cleanMobile.length >= 10;
    if (!isMobile && clean.length < 6) {
      setTrackError(
        isEn
          ? 'Please enter a valid 10-digit mobile number or complete Request ID.'
          : 'कृपया 10 अंकों का सक्रिय मोबाइल नंबर या पूर्ण Request ID दर्ज करें।'
      );
      return;
    }

    setTrackingLoading(true);
    setTrackError('');
    setTrackResults(null);

    try {
      const res = await apiTrackBookingRequest(clean);
      if (res.success && res.requests) {
        setTrackResults(res.requests);
        if (res.requests.length === 0) {
          setTrackError(isEn ? 'No booking request found with the entered details.' : 'कोई अनुरोध नहीं मिला। कृपया संदर्भ संख्या अथवा मोबाइल नंबर पुनः जांचें।');
        }
      } else {
        setTrackError(res.error || (isEn ? 'Failed to fetch tracking details.' : 'ट्रैकिंग जानकारी प्राप्त करने में विफल।'));
      }
    } catch (err: any) {
      setTrackError(isEn ? 'Server communication error.' : 'सर्वर से संपर्क करने में समस्या हुई।');
    } finally {
      setTrackingLoading(false);
    }
  };

  const copyToClipboard = async (text: string) => {
    const ok = await copyTextSafely(text);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col justify-between font-sans selection:bg-slate-900 selection:text-white">
      
      {/* Executive Clean Header */}
      <header className="border-b border-slate-200 bg-white/95 backdrop-blur-md sticky top-0 z-30 shadow-2xs pt-safe">
        <div className="max-w-4xl mx-auto px-3 sm:px-4 py-3 flex items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-white p-2 shadow-sm border border-slate-200 shrink-0 flex items-center justify-center overflow-hidden">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/up_police_logo.png" alt="UP Police" className="w-full h-full object-contain" />
            </div>
            <div className="min-w-0">
              <h1 className="text-xs sm:text-sm font-bold text-slate-900 tracking-tight leading-tight truncate">
                {isEn ? 'POGH AYD • Guest House' : 'POGH AYD • ऑफिसर्स गेस्ट हाउस'}
              </h1>
              <p className="text-[10px] sm:text-[11px] text-slate-500 font-medium truncate">
                {isEn ? 'Ayodhya Police • Booking Request Portal' : 'अयोध्या पुलिस • आरक्षण अनुरोध पोर्टल'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* Language Switcher */}
            <button
              type="button"
              onClick={togglePublicLang}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold border border-slate-200 bg-slate-100 hover:bg-slate-200 text-slate-700 transition flex items-center gap-1.5 cursor-pointer shadow-2xs"
              title={isEn ? 'Switch to Hindi (हिंदी में देखें)' : 'Switch to English'}
            >
              <Languages className="w-3.5 h-3.5 text-slate-500" />
              <span>{isEn ? 'हिंदी' : 'English'}</span>
            </button>

            <Link
              href="/"
              className="flex items-center gap-1 px-3.5 py-1.5 rounded-xl text-xs font-bold bg-slate-900 hover:bg-slate-800 text-white shadow-2xs transition"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{isEn ? 'Login' : 'लॉगिन'}</span>
            </Link>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-xl mx-auto w-full px-4 py-6 sm:py-8 flex-1">
        
        {/* Title */}
        <div className="text-center mb-6">
          <h2 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
            {isEn ? 'Guest Booking Request' : 'कमरा आरक्षण अनुरोध'}
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            {isEn
              ? 'Submit your stay details. Room allocation will be processed upon approval.'
              : 'विवरण भरें, अनुमोदन के पश्चात आपका कमरा आरक्षित कर दिया जाएगा।'}
          </p>
        </div>

        {/* Clean Pill Tab Switcher */}
        <div className="p-1 rounded-xl bg-slate-200/80 border border-slate-200 flex items-center max-w-xs mx-auto mb-6 shadow-inner">
          <button
            type="button"
            onClick={() => setActiveTab('request')}
            className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${
              activeTab === 'request'
                ? 'bg-white text-slate-900 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Send className="w-3.5 h-3.5" />
            <span>{isEn ? 'New Request' : 'नया अनुरोध'}</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('track')}
            className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${
              activeTab === 'track'
                ? 'bg-white text-slate-900 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Search className="w-3.5 h-3.5" />
            <span>{isEn ? 'Track Status' : 'स्थिति जांचें'}</span>
          </button>
        </div>

        {/* ======================================================== */}
        {/* TAB 1: MINIMAL CLEAN REQUEST FORM                       */}
        {/* ======================================================== */}
        {activeTab === 'request' && (
          <div>
            {submittedRequest ? (
              /* Success Confirmation Card */
              <div className="p-6 sm:p-8 rounded-2xl bg-white border border-slate-200 shadow-sm text-center animate-in zoom-in-95">
                <div className="w-14 h-14 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto mb-3 border border-emerald-200">
                  <CheckCircle2 className="w-8 h-8" />
                </div>
                <h3 className="text-lg sm:text-xl font-bold text-slate-900">
                  {isEn ? 'Request Submitted Successfully!' : 'अनुरोध सफलतापूर्वक दर्ज हो गया!'}
                </h3>
                <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
                  {isEn
                    ? 'Your booking request has been sent for review by SSP Office / Guest House Operator.'
                    : 'आपका आवेदन समीक्षा हेतु वरिष्ठ पुलिस अधीक्षक कार्यालय / ऑपरेटर के पास पहुंच गया है।'}
                </p>

                {/* Tracking ID Box */}
                <div className="my-5 p-4 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-[11px] text-slate-500 font-semibold block uppercase tracking-wider">
                    {isEn ? 'Booking Request Reference ID' : 'आपकी संदर्भ संख्या (Request ID)'}
                  </span>
                  <div className="flex items-center justify-center gap-2 mt-1">
                    <span className="text-xl sm:text-2xl font-bold text-slate-900 font-mono tracking-wider">
                      {submittedRequest.request_number}
                    </span>
                    <button
                      type="button"
                      onClick={() => copyToClipboard(submittedRequest.request_number)}
                      className="p-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-600 border border-slate-200 transition cursor-pointer"
                      title={isEn ? 'Copy ID' : 'कॉपी करें'}
                    >
                      {copied ? <CheckCircle2 className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                    </button>
                  </div>
                  {copied && (
                    <span className="text-xs text-emerald-600 font-semibold block mt-1">
                      {isEn ? 'Copied to clipboard!' : 'आईडी कॉपी हो गई!'}
                    </span>
                  )}
                </div>

                {/* Quick Details */}
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-left text-xs space-y-2 mb-5 text-slate-700">
                  <div className="flex justify-between">
                    <span className="text-slate-500">{isEn ? 'Guest Name:' : 'अतिथि:'}</span>
                    <span className="font-bold text-slate-900">{submittedRequest.guest_name}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">{isEn ? 'Mobile No.:' : 'मोबाइल:'}</span>
                    <span className="font-mono text-slate-900 font-medium">{submittedRequest.mobile_number}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">{isEn ? 'Dates:' : 'तारीख:'}</span>
                    <span className="font-medium text-slate-900">
                      {formatToDisplayDate(submittedRequest.check_in_date)} ({submittedRequest.check_in_time}) → {formatToDisplayDate(submittedRequest.check_out_date)} ({submittedRequest.check_out_time})
                    </span>
                  </div>
                  <div className="flex justify-between items-center pt-2 border-t border-slate-200">
                    <span className="text-slate-500">{isEn ? 'Status:' : 'स्थिति:'}</span>
                    <span className="px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-800 text-[11px] font-semibold border border-amber-200">
                      {isEn ? 'Pending Review' : 'प्रतीक्षारत (Pending)'}
                    </span>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSubmittedRequest(null);
                      setGuestName('');
                      setMobileNumber('');
                      setDesignation('');
                      setDepartment('');
                      setCheckInTime('12:00 PM');
                      setCheckOutTime('12:00 PM');
                      setNotes('');
                    }}
                    className="w-full py-2.5 rounded-xl text-xs font-semibold bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 transition cursor-pointer"
                  >
                    {isEn ? 'Submit Another Request' : 'नया अनुरोध भरें'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const reqNum = submittedRequest.request_number;
                      setTrackQuery(reqNum);
                      setActiveTab('track');
                      handleTrackSearch(undefined, reqNum);
                    }}
                    className="w-full py-2.5 rounded-xl text-xs font-bold bg-slate-900 hover:bg-slate-800 text-white transition cursor-pointer shadow-2xs"
                  >
                    {isEn ? 'Track Status' : 'स्थिति ट्रैक करें'}
                  </button>
                </div>
              </div>
            ) : (
              /* Ultra-Clean Modern Form */
              <form onSubmit={handleSubmit} className="p-5 sm:p-7 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-4">
                {errorMsg && (
                  <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                {/* 1. Name */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                    {isEn ? 'Guest Name' : 'अतिथि का नाम'} <span className="text-rose-500">*</span>
                  </label>
                  <div className="flex gap-2">
                    <select
                      value={nameHonorific}
                      onChange={(e) => setNameHonorific(e.target.value)}
                      className="w-24 px-2 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 font-bold text-base sm:text-sm focus:bg-white focus:border-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-100 transition shrink-0 cursor-pointer"
                      title={isEn ? 'Select Title' : 'उपाधि / शीर्षक'}
                    >
                      <option value="श्री">श्री</option>
                      <option value="श्रीमती">श्रीमती</option>
                      <option value="सुश्री">सुश्री</option>
                      <option value="डॉ०">डॉ०</option>
                      <option value="">{isEn ? '(None)' : '(कोई नहीं)'}</option>
                    </select>
                    <input
                      type="text"
                      required
                      value={guestName}
                      onChange={(e) => setGuestName(e.target.value)}
                      placeholder={isEn ? 'e.g. Rahul Yadav' : 'उदा. राहुल यादव'}
                      className="flex-1 min-w-0 px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 text-base sm:text-sm focus:bg-white focus:border-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-100 transition"
                    />
                  </div>
                </div>

                {/* 2. Mobile */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                    {isEn ? 'Mobile Number' : 'मोबाइल नंबर'} <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="tel"
                    required
                    maxLength={10}
                    value={mobileNumber}
                    onChange={(e) => setMobileNumber(e.target.value.replace(/\D/g, ''))}
                    placeholder={isEn ? '10-digit active mobile number' : '10 अंकों का सक्रिय मोबाइल नंबर'}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 text-base sm:text-sm focus:bg-white focus:border-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-100 transition font-mono"
                  />
                </div>

                {/* 3. Designation & Department (Split) */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                        {isEn ? 'Designation' : 'पदनाम (Designation)'}
                      </label>
                      <span className="text-[10px] text-slate-400 font-medium">{isEn ? '(Optional)' : '(वैकल्पिक)'}</span>
                    </div>
                    <input
                      type="text"
                      value={designation}
                      onChange={(e) => setDesignation(e.target.value)}
                      placeholder={isEn ? 'e.g. Dy. SP / Inspector' : 'उदा. पुलिस उपाधीक्षक / निरीक्षक'}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 text-base sm:text-sm focus:bg-white focus:border-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-100 transition"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                        {isEn ? 'Department / Unit' : 'विभाग / इकाई (Department)'}
                      </label>
                      <span className="text-[10px] text-slate-400 font-medium">{isEn ? '(Optional)' : '(वैकल्पिक)'}</span>
                    </div>
                    <input
                      type="text"
                      value={department}
                      onChange={(e) => setDepartment(e.target.value)}
                      placeholder={isEn ? 'e.g. UP Police, Varanasi' : 'उदा. यूपी पुलिस, वाराणसी'}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 text-base sm:text-sm focus:bg-white focus:border-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-100 transition"
                    />
                  </div>
                </div>

                {/* Stay Type Selector */}
                <div className="pt-1">
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                    {isEn ? 'Stay Type' : 'प्रवास का प्रकार'}
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setStayType('STANDARD');
                        setCheckOutDate(shiftISODate(checkInDate, 1));
                        setCheckInTime('12:00 PM');
                        setCheckOutTime('12:00 PM');
                      }}
                      className={`py-2 px-3 rounded-xl border text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${
                        stayType === 'STANDARD'
                          ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <span>🏨 {isEn ? 'Full Day / Night' : 'पूर्ण दिवस / रात्रि'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const startT = checkInTime === '12:00 PM' ? '10:00 AM' : checkInTime;
                        setStayType('HOURLY');
                        setCheckOutDate(checkInDate);
                        setCheckInTime(startT);
                        setCheckOutTime(computeCheckOutFromHours(startT, hourlyHours));
                      }}
                      className={`py-2 px-3 rounded-xl border text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${
                        stayType === 'HOURLY'
                          ? 'bg-amber-500 text-slate-950 border-amber-500 shadow-2xs'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <span>⏱️ {isEn ? 'Short / Hourly Stay' : 'अल्पकालिक (घंटे अनुसार)'}</span>
                    </button>
                  </div>

                  {stayType === 'HOURLY' && (
                    <div className="mt-2.5 p-2.5 rounded-xl bg-amber-50/70 border border-amber-200">
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-[11px] font-bold text-amber-900">
                          {isEn ? 'Select Expected Hours:' : 'अपेक्षित प्रवास अवधि:'}
                        </span>
                        <span className="text-xs font-black text-amber-900">{hourlyHours} {isEn ? 'Hours' : 'घंटे'}</span>
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {[2, 3, 4, 6, 8, 12].map((hrs) => (
                          <button
                            key={hrs}
                            type="button"
                            onClick={() => {
                              setHourlyHours(hrs);
                              setCheckOutTime(computeCheckOutFromHours(checkInTime, hrs));
                            }}
                            className={`px-2.5 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                              hourlyHours === hrs
                                ? 'bg-amber-600 text-white shadow-2xs'
                                : 'bg-white text-slate-700 border border-amber-200 hover:bg-amber-100/60'
                            }`}
                          >
                            {hrs} {isEn ? 'hrs' : 'घंटे'}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* 4. Arrival Date & Time */}
                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                      {isEn ? 'Check-In Date' : 'आगमन तिथि'} <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="date"
                      required
                      min={todayISO}
                      value={checkInDate}
                      onChange={(e) => handleCheckInDateChange(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 text-base sm:text-sm focus:bg-white focus:border-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-100 transition"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                      {isEn ? 'Check-In Time' : 'आगमन समय (Time)'}
                    </label>
                    <input
                      type="text"
                      value={checkInTime}
                      onChange={(e) => {
                        const val = e.target.value;
                        setCheckInTime(val);
                        if (stayType === 'HOURLY' && /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.test(val.trim())) {
                          setCheckOutTime(computeCheckOutFromHours(val, hourlyHours));
                        }
                      }}
                      placeholder="12:00 PM"
                      className="w-full px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 text-base sm:text-sm focus:bg-white focus:border-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-100 transition font-medium"
                    />
                  </div>
                </div>

                {/* 5. Departure Date & Time */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                      {isEn ? 'Check-Out Date' : 'प्रस्थान तिथि'} <span className="text-rose-500">*</span>
                    </label>
                    {stayType === 'HOURLY' ? (
                      <div className="w-full px-3 py-2.5 rounded-xl bg-slate-100 border border-slate-200 text-slate-700 text-xs sm:text-sm font-semibold flex items-center">
                        <span>{formatToDisplayDate(checkInDate)} ({isEn ? 'Same Day' : 'उसी दिन'})</span>
                      </div>
                    ) : (
                      <input
                        type="date"
                        required
                        min={checkInDate}
                        value={checkOutDate}
                        onChange={(e) => setCheckOutDate(e.target.value)}
                        className="w-full px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 text-base sm:text-sm focus:bg-white focus:border-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-100 transition"
                      />
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                      {isEn ? 'Check-Out Time' : 'प्रस्थान समय (Time)'}
                    </label>
                    <input
                      type="text"
                      value={checkOutTime}
                      onChange={(e) => setCheckOutTime(e.target.value)}
                      placeholder="12:00 PM"
                      className="w-full px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 text-base sm:text-sm focus:bg-white focus:border-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-100 transition font-medium"
                    />
                  </div>
                </div>

                {/* 6. Reference (Mandatory) */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                    {isEn ? 'Reference' : 'संदर्भ (Reference)'} <span className="text-rose-500">*</span>
                  </label>
                  <select
                    required
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 text-base sm:text-sm focus:bg-white focus:border-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-100 transition"
                  >
                    {REFERENCES.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                  {reference === 'OTHER' && (
                    <input
                      type="text"
                      required
                      value={customRef}
                      onChange={(e) => setCustomRef(e.target.value)}
                      placeholder={isEn ? 'Enter officer or reference name *' : 'अधिकारी अथवा संदर्भ का नाम दर्ज करें *'}
                      className="mt-2 w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 text-base sm:text-xs focus:bg-white focus:border-slate-400 focus:outline-none"
                    />
                  )}
                </div>

                {/* 7. Remarks (Optional) */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                      {isEn ? 'Special Remarks' : 'विशेष टिप्पणी'}
                    </label>
                    <span className="text-[10px] text-slate-400 font-medium">{isEn ? '(Optional)' : '(वैकल्पिक)'}</span>
                  </div>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder={isEn ? 'Any special requirement or notes...' : 'कोई विशेष आवश्यकता अथवा विवरण...'}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 text-base sm:text-sm focus:bg-white focus:border-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-100 transition"
                  />
                </div>

                {/* Submit Action */}
                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full py-3 rounded-xl text-sm font-bold text-white bg-slate-900 hover:bg-slate-800 shadow-sm transition active:scale-98 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin text-white" />
                        <span>{isEn ? 'Submitting request...' : 'सबमिट हो रहा है...'}</span>
                      </>
                    ) : (
                      <>
                        <Send className="w-4 h-4" />
                        <span>{isEn ? 'Submit Booking Request' : 'अनुरोध सबमिट करें'}</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        {/* ======================================================== */}
        {/* TAB 2: TRACK STATUS                                     */}
        {/* ======================================================== */}
        {activeTab === 'track' && (
          <div className="space-y-4">
            <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-sm">
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                {isEn ? 'Enter Request ID or Mobile Number:' : 'अनुरोध संदर्भ संख्या अथवा मोबाइल नंबर:'}
              </label>

              <form onSubmit={handleTrackSearch} className="flex gap-2">
                <input
                  type="text"
                  required
                  value={trackQuery}
                  onChange={(e) => setTrackQuery(e.target.value)}
                  placeholder={isEn ? 'Request ID or 10-digit Mobile No.' : 'Request ID या 10 अंकों का मोबाइल नंबर'}
                  className="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 text-base sm:text-sm focus:bg-white focus:border-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-100 transition"
                />
                <button
                  type="submit"
                  disabled={trackingLoading || !trackQuery.trim()}
                  className="px-4 py-2.5 rounded-xl text-xs font-bold bg-slate-900 hover:bg-slate-800 text-white transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shadow-2xs"
                >
                  {trackingLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                  <span>{isEn ? 'Search' : 'खोजें'}</span>
                </button>
              </form>

              {trackError && (
                <div className="mt-3 p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{trackError}</span>
                </div>
              )}
            </div>

            {/* Results */}
            {trackResults && trackResults.length > 0 && (
              <div className="space-y-3">
                {trackResults.map((req) => {
                  const isApproved = req.status === 'APPROVED';
                  const isRejected = req.status === 'REJECTED';

                  return (
                    <div
                      key={req.id}
                      className="p-4 sm:p-5 rounded-2xl bg-white border border-slate-200 shadow-2xs transition"
                    >
                      <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                        <span className="font-mono font-bold text-slate-900 text-sm">
                          {req.request_number}
                        </span>
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                            isApproved
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                              : isRejected
                              ? 'bg-rose-50 text-rose-800 border border-rose-200'
                              : 'bg-amber-50 text-amber-800 border border-amber-200'
                          }`}
                        >
                          {isApproved
                            ? (isEn ? 'Approved' : 'स्वीकृत')
                            : isRejected
                            ? (isEn ? 'Rejected' : 'अस्वीकृत')
                            : (isEn ? 'Pending Review' : 'प्रतीक्षारत')}
                        </span>
                      </div>

                      <div className="py-3 text-xs space-y-1.5 text-slate-600">
                        <div>
                          <span className="text-slate-400 font-semibold">{isEn ? 'Guest: ' : 'अतिथि: '}</span>
                          <strong className="text-slate-900">{req.guest_name}</strong>
                          {req.designation && <span> • {req.designation}</span>}
                          {req.department && <span className="text-slate-500"> ({req.department})</span>}
                        </div>
                        <div>
                          <span className="text-slate-400 font-semibold">{isEn ? 'Dates: ' : 'तारीख: '}</span>
                          <strong className="text-slate-800">{formatToDisplayDate(req.check_in_date)}</strong> → <strong className="text-slate-800">{formatToDisplayDate(req.check_out_date)}</strong>
                        </div>
                        <div>
                          <span className="text-slate-400 font-semibold">{isEn ? 'Reference: ' : 'संदर्भ: '}</span>
                          <span className="font-bold text-slate-800 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">{req.reference || '-'}</span>
                        </div>
                      </div>

                      {/* Status note */}
                      {isApproved && (
                        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900">
                          {isEn ? (
                            <>
                              🎉 <strong>Congratulations!</strong> Your booking request has been approved.
                              {req.approved_suits && req.approved_suits.length > 0 && (
                                <span className="block mt-0.5">
                                  Allocated Room(s): <strong>{req.approved_suits.map((s) => s.replace(/suit_/i, 'Suite ').replace(/^suit\s*/i, 'Suite ')).join(', ')}</strong>
                                </span>
                              )}
                            </>
                          ) : (
                            <>
                              🎉 <strong>बधाई!</strong> आपका कमरा आरक्षण स्वीकार कर लिया गया है।
                              {req.approved_suits && req.approved_suits.length > 0 && (
                                <span className="block mt-0.5">
                                  आवंटित कक्ष: <strong>{req.approved_suits.map((s) => s.replace(/suit_/i, 'Suite ').replace(/^suit\s*/i, 'Suite ')).join(', ')}</strong>
                                </span>
                              )}
                            </>
                          )}
                        </div>
                      )}

                      {isRejected && (
                        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900">
                          {isEn
                            ? 'Request was declined due to room occupancy or administrative constraints.'
                            : 'कमरे उपलब्ध न होने अथवा प्रशासनिक कारणों से अनुरोध अस्वीकृत किया गया है।'}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </main>

      {/* Clean Footer */}
      <footer className="border-t border-slate-200 bg-white py-4 pb-safe text-center text-xs text-slate-500">
        <p>&copy; {new Date().getFullYear()} {isEn ? 'Ayodhya Police • Police Officers Guest House (POGH AYD)' : 'अयोध्या पुलिस • पुलिस ऑफिसर्स गेस्ट हाउस (POGH AYD)'}</p>
      </footer>
    </div>
  );
}
