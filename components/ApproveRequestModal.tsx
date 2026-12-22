'use client';

import React, { useState, useEffect } from 'react';
import { BookingRequest, Booking } from '@/lib/types';
import { SUITS, REFERENCES, MEAL_STATUSES } from '@/lib/constants';
import { formatToDisplayDate, getStayDates, calculateStayNights } from '@/lib/dateUtils';
import { findConflictingBooking, generateDispatchNumber, calculateStayHours } from '@/lib/bookingUtils';
import { apiApproveBookingRequest } from '@/lib/requestUtils';
import { logActivity } from '@/lib/auditLog';
import { X, CheckCircle2, AlertTriangle, Phone, Loader2, Clock } from 'lucide-react';
import { useLanguage } from '@/lib/languageContext';

interface ApproveRequestModalProps {
  isOpen: boolean;
  onClose: () => void;
  request: BookingRequest | null;
  existingBookings: Booking[];
  onApproveSuccess: (approvedBooking?: Booking) => Promise<void>;
}

const DEFAULT_RATE_STRINGS: Record<string, string> = {
  suit_1: '800',
  suit_2: '800',
  suit_3: '800',
  suit_4: '1200',
  suit_5: '800',
};

export const ApproveRequestModal: React.FC<ApproveRequestModalProps> = ({
  isOpen,
  onClose,
  request,
  existingBookings,
  onApproveSuccess,
}) => {
  const { language } = useLanguage();
  const isHi = language === 'hi';

  const [selectedSuits, setSelectedSuits] = useState<Record<string, boolean>>({
    suit_1: false,
    suit_2: false,
    suit_3: false,
    suit_4: false,
    suit_5: false,
  });

  const [suitRateInputs, setSuitRateInputs] = useState<Record<string, string>>(DEFAULT_RATE_STRINGS);
  const [stayHoursInput, setStayHoursInput] = useState<string>('4');
  const [reference, setReference] = useState('SSP SIR');
  const [otherReference, setOtherReference] = useState('');
  const [dispatchNo, setDispatchNo] = useState('');
  const [mealStatus, setMealStatus] = useState('PAID');
  const [adminNotes, setAdminNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (isOpen && request) {
      const reqRef = request.reference || 'SSP SIR';
      if (REFERENCES.includes(reqRef)) {
        setReference(reqRef);
        setOtherReference('');
      } else {
        setReference('OTHER');
        setOtherReference(reqRef);
      }
      setDispatchNo(generateDispatchNumber(existingBookings));
      setSelectedSuits({
        suit_1: false,
        suit_2: false,
        suit_3: false,
        suit_4: false,
        suit_5: false,
      });
      setSuitRateInputs({ ...DEFAULT_RATE_STRINGS });

      if (request.stay_type === 'HOURLY') {
        const notesMatch = String(request.notes || '').match(/(\d+(?:\.\d+)?)\s*(?:घंटे|hrs?|hours?)/i);
        const parsedNotesHrs = notesMatch ? Number(notesMatch[1]) : 0;
        const hasDistinctTimes =
          request.check_in_time &&
          request.check_out_time &&
          request.check_in_time.trim() !== request.check_out_time.trim();
        const calcHrs = hasDistinctTimes ? calculateStayHours(request.check_in_time, request.check_out_time) : 0;
        setStayHoursInput(String(parsedNotesHrs || calcHrs || 4));
      } else {
        setStayHoursInput('4');
      }

      setMealStatus('PAID');
      setAdminNotes('');
      setErrorMsg('');
    }
  }, [isOpen, request?.id]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose, submitting]);

  if (!isOpen || !request) return null;

  const isHourlyReq = request.stay_type === 'HOURLY';
  const stayDates = isHourlyReq ? [request.check_in_date] : getStayDates(request.check_in_date, request.check_out_date);
  const stayNights = isHourlyReq ? 1 : calculateStayNights(request.check_in_date, request.check_out_date);
  const hourlyStayHours = isHourlyReq ? Math.max(1, Number(stayHoursInput) || 4) : undefined;

  const getSuitAvailability = (suitKey: string) => {
    const conflict = findConflictingBooking(
      existingBookings,
      suitKey,
      stayDates,
      undefined,
      request.check_in_time,
      request.check_out_time,
      isHourlyReq
    );
    if (conflict.isBooked && conflict.booking) {
      return {
        isBooked: true,
        conflictingDate: conflict.conflictingDate,
        booking: conflict.booking,
        guestName: conflict.booking.guest_name,
      };
    }
    return { isBooked: false };
  };

  const handleSuitToggle = (suitKey: string) => {
    const avail = getSuitAvailability(suitKey);
    if (avail.isBooked) return;
    setSelectedSuits((prev) => ({
      ...prev,
      [suitKey]: !prev[suitKey],
    }));
  };

  const handleRateChange = (suitKey: string, val: string) => {
    setSuitRateInputs((prev) => ({
      ...prev,
      [suitKey]: val,
    }));
  };

  const numericRates: Record<string, number> = {};
  SUITS.forEach((s) => {
    numericRates[s.id] = Math.max(0, Number(suitRateInputs[s.id]) || 0);
  });

  const assignedSuitKeys = Object.keys(selectedSuits).filter(
    (k) => selectedSuits[k] && !getSuitAvailability(k).isBooked
  );
  const totalDailyRent = assignedSuitKeys.reduce((sum, key) => sum + (numericRates[key] || 0), 0);
  const totalRentAmount = totalDailyRent * Math.max(1, stayNights);

  const handleApprove = async () => {
    setErrorMsg('');
    if (assignedSuitKeys.length === 0) {
      setErrorMsg(
        isHi ? 'कृपया कम से कम एक उपलब्ध सुइट आवंटित करें।' : 'Please assign at least one available suite.'
      );
      return;
    }

    if (reference === 'OTHER' && !otherReference.trim()) {
      setErrorMsg(
        isHi ? 'कृपया अन्य संदर्भ / अधिकारी का नाम दर्ज करें।' : 'Please enter officer / reference name for OTHER.'
      );
      return;
    }

    const conflictErrors: string[] = [];
    assignedSuitKeys.forEach((sKey) => {
      const avail = getSuitAvailability(sKey);
      if (avail.isBooked && avail.booking) {
        const sName = SUITS.find((s) => s.id === sKey)?.name || sKey;
        conflictErrors.push(
          isHi
            ? `${sName} दिनांक ${formatToDisplayDate(avail.conflictingDate || '')} को ${avail.guestName || avail.booking.guest_name} के लिए पहले से आरक्षित है।`
            : `${sName} is already booked on ${formatToDisplayDate(avail.conflictingDate || '')} for ${avail.guestName || avail.booking.guest_name}.`
        );
      }
    });

    if (conflictErrors.length > 0) {
      setErrorMsg(`${isHi ? 'कमरा टकराव' : 'Room conflict'}:\n${conflictErrors.join('\n')}`);
      return;
    }

    setSubmitting(true);
    try {
      const finalReference = reference === 'OTHER' && otherReference.trim() ? otherReference.trim() : reference;
      const res = await apiApproveBookingRequest({
        requestId: request.id,
        assignedSuits: assignedSuitKeys,
        suitRates: numericRates,
        reference: finalReference,
        dispatchNo,
        mealStatus,
        notes: adminNotes,
        stayHours: hourlyStayHours,
      });

      if (res.success) {
        logActivity(
          'CREATE',
          `ऑनलाइन अनुरोध स्वीकृत: ${request.request_number}`,
          `अतिथि: ${request.guest_name}, कमरे: ${assignedSuitKeys.join(', ')}`
        );
        await onApproveSuccess(res.approvedBooking);
        onClose();
      } else {
        setErrorMsg(
          res.error || (isHi ? 'अनुरोध स्वीकृत करने में विफलता।' : 'Failed to approve booking request.')
        );
      }
    } catch (err: any) {
      setErrorMsg(
        err.message || (isHi ? 'नेटवर्क त्रुटि के कारण कार्रवाई पूर्ण नहीं हो सकी।' : 'Network error prevented completion.')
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
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/70 backdrop-blur-xs overflow-y-auto"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl bg-white border border-slate-200 rounded-t-2xl sm:rounded-2xl shadow-2xl overflow-hidden sm:my-auto text-slate-800 animate-in zoom-in-95 duration-150 flex flex-col max-h-[90dvh] sm:max-h-[92vh]"
      >
        <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between border-b border-amber-500 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-amber-500 text-slate-950 flex items-center justify-center font-bold">
              <CheckCircle2 className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-bold text-white">
                {isHi ? 'आरक्षण अनुरोध स्वीकृत करें' : 'Approve Booking Request'}
              </h3>
              <p className="text-xs text-amber-300 font-mono">{request.request_number}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              if (!submitting) onClose();
            }}
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer"
            aria-label={isHi ? 'बंद करें' : 'Close'}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2 whitespace-pre-line">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Guest Summary */}
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-2">
            <div className="flex items-center justify-between flex-wrap gap-2 pb-2 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <span className="font-bold text-sm text-slate-900">{request.guest_name}</span>
                {request.designation && (
                  <span className="px-2 py-0.5 rounded-md bg-white border border-slate-200 text-slate-700 font-semibold text-[11px]">
                    {request.designation}
                  </span>
                )}
                {request.department && <span className="text-slate-500 text-[11px]">({request.department})</span>}
              </div>
              <div className="flex items-center gap-1.5 text-slate-700">
                <Phone className="w-3.5 h-3.5 text-slate-500" />
                <span className="font-semibold">{request.mobile_number}</span>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11.5px] pt-1">
              <div>
                <span className="text-slate-400 block text-[10px] uppercase font-semibold">
                  {isHi ? 'आगमन (Check-in):' : 'Check-in:'}
                </span>
                <span className="font-bold text-slate-800">{formatToDisplayDate(request.check_in_date)}</span>
                <span className="text-slate-500 block text-[10px]">{request.check_in_time}</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[10px] uppercase font-semibold">
                  {isHi ? 'प्रस्थान (Check-out):' : 'Check-out:'}
                </span>
                <span className="font-bold text-slate-800">{formatToDisplayDate(request.check_out_date)}</span>
                <span className="text-slate-500 block text-[10px]">{request.check_out_time}</span>
              </div>
              <div>
                <span className="text-slate-400 block text-[10px] uppercase font-semibold">
                  {isHi ? 'अवधि (Duration):' : 'Duration:'}
                </span>
                <span className="font-bold text-slate-800">
                  {isHourlyReq
                    ? isHi
                      ? `अल्पकालिक (${hourlyStayHours} घंटे)`
                      : `Hourly (${hourlyStayHours} hrs)`
                    : isHi
                    ? `${stayNights} रात्रि`
                    : `${stayNights} Night(s)`}
                </span>
              </div>
              <div>
                <span className="text-slate-400 block text-[10px] uppercase font-semibold">
                  {isHi ? 'संदर्भ (Reference):' : 'Reference:'}
                </span>
                <span className="font-bold text-slate-800 truncate block">{request.reference || 'SSP SIR'}</span>
              </div>
            </div>
          </div>

          {isHourlyReq && (
            <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200 flex items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-1.5 font-bold text-amber-900">
                <Clock className="w-4 h-4 text-amber-600" />
                <span>{isHi ? 'अल्पकालिक प्रवास अवधि (घंटे):' : 'Hourly Stay Duration (hrs):'}</span>
              </div>
              <input
                type="number"
                min={1}
                max={24}
                value={stayHoursInput}
                onChange={(e) => setStayHoursInput(e.target.value)}
                className="w-20 h-9 px-2.5 py-1 text-base sm:text-xs rounded-lg bg-white border border-amber-300 font-bold text-right"
              />
            </div>
          )}

          {/* Room Allocation Matrix */}
          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
              {isHi ? 'सुइट आवंटन एवं शुल्क दर' : 'Select Suite(s) & Daily Tariff'}
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {SUITS.map((suit) => {
                const isSelected = !!selectedSuits[suit.id];
                const avail = getSuitAvailability(suit.id);
                const isConflict = avail.isBooked;

                return (
                  <div
                    key={suit.id}
                    className={`p-3 rounded-xl border transition ${
                      isConflict
                        ? 'bg-rose-50 border-rose-200 text-rose-800 opacity-80'
                        : isSelected
                        ? 'bg-amber-50/70 border-amber-400 shadow-2xs'
                        : 'bg-white border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <label className="flex items-center gap-2 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          disabled={isConflict}
                          checked={isSelected && !isConflict}
                          onChange={() => handleSuitToggle(suit.id)}
                          className="w-4 h-4 rounded text-slate-900 focus:ring-0 border-slate-300 cursor-pointer"
                        />
                        <div>
                          <span className={`text-xs font-bold block ${isSelected ? 'text-slate-900' : 'text-slate-700'}`}>
                            {suit.name}
                          </span>
                          <span className="text-[10px] text-slate-400">
                            {suit.id === 'suit_4'
                              ? isHi ? 'वीआईपी सुइट' : 'VIP Suite'
                              : isHi ? 'मानक सुइट' : 'Standard Suite'}
                          </span>
                        </div>
                      </label>

                      {isConflict ? (
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 border border-rose-300">
                          {isHi ? `आरक्षित (${avail.guestName})` : `Booked (${avail.guestName})`}
                        </span>
                      ) : (
                        <div className="flex items-center gap-1">
                          <span className="text-xs text-slate-500 font-semibold">₹</span>
                          <input
                            type="number"
                            min={0}
                            step={100}
                            disabled={!isSelected}
                            value={suitRateInputs[suit.id] ?? ''}
                            onChange={(e) => handleRateChange(suit.id, e.target.value)}
                            className="w-20 h-9 px-2 py-1 text-base sm:text-xs rounded-lg bg-slate-50 border border-slate-200 text-slate-900 font-bold text-right disabled:opacity-40 focus:bg-white focus:border-slate-400 focus:outline-none"
                          />
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Reference & Dispatch */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block text-slate-600 font-semibold mb-1">
                {isHi ? 'आधिकारिक संदर्भ (Reference)' : 'Official Reference'}
              </label>
              <select
                value={reference}
                onChange={(e) => {
                  setReference(e.target.value);
                  if (e.target.value !== 'OTHER') setOtherReference('');
                }}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 text-base sm:text-xs focus:bg-white focus:border-slate-400 focus:outline-none"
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
                  value={otherReference}
                  onChange={(e) => setOtherReference(e.target.value)}
                  placeholder={isHi ? 'अधिकारी / संदर्भ का नाम दर्ज करें...' : 'Enter officer / reference name...'}
                  className="w-full mt-2 px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-slate-900 text-base sm:text-xs focus:outline-none"
                />
              )}
            </div>

            <div>
              <label className="block text-slate-600 font-semibold mb-1">
                {isHi ? 'डिस्पैच / पत्र संख्या' : 'Dispatch No.'}
              </label>
              <input
                type="text"
                value={dispatchNo}
                onChange={(e) => setDispatchNo(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 text-base sm:text-xs focus:bg-white focus:border-slate-400 focus:outline-none font-mono"
              />
            </div>

            <div>
              <label className="block text-slate-600 font-semibold mb-1">
                {isHi ? 'भोजन स्थिति' : 'Meal Status'}
              </label>
              <select
                value={mealStatus}
                onChange={(e) => setMealStatus(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 text-base sm:text-xs focus:bg-white focus:border-slate-400 focus:outline-none"
              >
                {MEAL_STATUSES.map((m) => (
                  <option key={m} value={m}>
                    {m === 'PAID'
                      ? isHi ? 'सशुल्क (Paid)' : 'Paid'
                      : m === 'FREE'
                      ? isHi ? 'निःशुल्क (Free)' : 'Free'
                      : m === 'COMPLIMENTARY'
                      ? isHi ? 'शासकीय / वीआईपी (Complimentary)' : 'Complimentary (Govt/VIP)'
                      : m === 'NOT REQUIRED'
                      ? isHi ? 'लागू नहीं (Not Required)' : 'Not Required'
                      : m === 'AS PER APPLICABLE'
                      ? isHi ? 'नियमानुसार (As per Applicable)' : 'As per Applicable'
                      : m}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-slate-600 font-semibold mb-1">
                {isHi ? 'स्वीकृति टिप्पणी' : 'Admin Notes'}
              </label>
              <input
                type="text"
                value={adminNotes}
                onChange={(e) => setAdminNotes(e.target.value)}
                placeholder={isHi ? 'विशेष निर्देश अथवा टिप्पणी...' : 'Special instructions or notes...'}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 text-base sm:text-xs focus:bg-white focus:border-slate-400 focus:outline-none"
              />
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between text-xs">
            <div>
              <span className="text-slate-500 block text-[10.5px]">
                {isHi ? 'कुल देय कमरा किराया:' : 'Total Room Rent:'}
              </span>
              <span className="font-extrabold text-slate-900 text-base tabular-nums">
                ₹{totalRentAmount.toLocaleString('en-IN')}/-
              </span>
            </div>
            <div className="text-right text-xs text-slate-500">
              <span>
                {isHi ? 'सुइट:' : 'Suites:'} <strong className="text-slate-800">{assignedSuitKeys.length}</strong>
              </span>
              <span className="mx-1.5">•</span>
              <span>
                {isHourlyReq ? (isHi ? 'घंटे:' : 'Hrs:') : isHi ? 'दिन:' : 'Days:'}{' '}
                <strong className="text-slate-800">{isHourlyReq ? hourlyStayHours : Math.max(1, stayNights)}</strong>
              </span>
            </div>
          </div>
        </div>

        <div className="p-4 bg-slate-50 border-t border-slate-200 flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-2.5 shrink-0 pb-safe">
          <button
            type="button"
            onClick={() => {
              if (!submitting) onClose();
            }}
            disabled={submitting}
            className="w-full sm:w-auto px-4 py-2.5 rounded-xl text-xs font-semibold text-slate-600 hover:text-slate-900 bg-white hover:bg-slate-100 border border-slate-200 transition cursor-pointer"
          >
            {isHi ? 'रद्द करें' : 'Cancel'}
          </button>
          <button
            type="button"
            onClick={handleApprove}
            disabled={submitting}
            className="w-full sm:w-auto px-5 py-2.5 rounded-xl text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 shadow-2xs transition flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {submitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin text-white" />
                <span>{isHi ? 'पुष्टि की जा रही है...' : 'Confirming...'}</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                <span>{isHi ? 'स्वीकार करें व सुइट आरक्षित करें' : 'Approve & Assign Suite'}</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
