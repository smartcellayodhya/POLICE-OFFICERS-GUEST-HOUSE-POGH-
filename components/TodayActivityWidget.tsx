'use client';

import React, { useMemo } from 'react';
import { Booking } from '@/lib/types';
import { SUITS } from '@/lib/constants';
import { formatToISODate, formatToDisplayDate, formatToHindiDate } from '@/lib/dateUtils';
import {
  formatGuestDisplayName,
  cleanNotesText,
  isBookingOccupyingDate,
  isSuitAllocatedInBooking,
  extractGroupIdFromNotes,
  isHourlyBooking,
  extractStayHoursFromNotes,
} from '@/lib/bookingUtils';
import { useLanguage } from '@/lib/languageContext';
import {
  User,
  Phone,
  BedDouble,
  CheckCircle2,
  Clock,
  ArrowRight,
  LogIn,
  FileText,
  ShieldAlert,
} from 'lucide-react';

interface TodayActivityWidgetProps {
  bookings: Booking[];
  isAdmin: boolean;
  onSelectBooking: (booking: Booking) => void;
  onQuickBook?: (dateStr: string, suitKey: string) => void;
  onViewAllSchedule: () => void;
  onViewBookings: () => void;
}

export const TodayActivityWidget: React.FC<TodayActivityWidgetProps> = ({
  bookings,
  isAdmin,
  onSelectBooking,
  onQuickBook,
  onViewAllSchedule,
  onViewBookings,
}) => {
  const { language, t } = useLanguage();
  const todayStr = formatToISODate(new Date());

  // Today's active bookings (handles single-day records & multi-day spans)
  const todayBookings = useMemo(() => {
    const active = bookings.filter((b) => {
      const st = (b.status || '').toUpperCase();
      if (st === 'CANCELLED' || st === 'CHECKED_OUT') return false;
      return isBookingOccupyingDate(b, todayStr);
    });
    // Deduplicate multi-day rows for the same stay/group so each guest stay appears once
    const seenGroups = new Set<string>();
    const uniqueBookings: Booking[] = [];
    active.forEach((b) => {
      const isHourly = isHourlyBooking(b);
      const ref = isHourly ? `hourly_${b.id}` : (b.group_id || extractGroupIdFromNotes(b.notes) || b.id);
      if (!seenGroups.has(ref)) {
        seenGroups.add(ref);
        const exact = isHourly
          ? b
          : active.find(
              (x) =>
                (x.group_id || extractGroupIdFromNotes(x.notes) || x.id) === ref &&
                x.booking_date === todayStr
            );
        uniqueBookings.push(exact || b);
      }
    });
    return uniqueBookings;
  }, [bookings, todayStr]);

  // Which rooms are occupied vs available today
  const { suitBookingsMap, availableSuits } = useMemo(() => {
    const map = new Map<string, Booking[]>();
    todayBookings.forEach((b) => {
      SUITS.forEach((s) => {
        if (isSuitAllocatedInBooking(b, s.id)) {
          const current = map.get(s.id) || [];
          current.push(b);
          map.set(s.id, current);
        }
      });
    });

    const avail = SUITS.filter((s) => !map.has(s.id) || map.get(s.id)!.length === 0);
    return { suitBookingsMap: map, availableSuits: avail };
  }, [todayBookings]);

  return (
    <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 shadow-2xs font-sans">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-3.5 border-b border-slate-100">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-amber-100 text-amber-900 flex items-center justify-center font-bold shrink-0">
            <Clock className="w-4 h-4 text-amber-700" />
          </div>
          <div>
            <h3 className="text-sm sm:text-base font-bold text-slate-900">
              {language === 'hi' ? 'आज की गतिविधि व अतिथि' : "Today's Occupants & Activity"}
            </h3>
            <p className="text-[11px] text-slate-500 font-medium">
              {language === 'hi' ? formatToHindiDate(todayStr) : formatToDisplayDate(todayStr)} • {todayBookings.length} {language === 'hi' ? 'आरक्षण सक्रिय' : 'active bookings'} • {availableSuits.length}/{SUITS.length} {language === 'hi' ? 'कमरे खाली' : 'free'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onViewAllSchedule}
            className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition flex items-center gap-1 cursor-pointer"
          >
            <span>{language === 'hi' ? '7-दिवसीय चार्ट' : '7-Day Chart'}</span>
          </button>
          <button
            type="button"
            onClick={onViewBookings}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-xs font-bold text-amber-800 border border-amber-200 transition cursor-pointer"
          >
            <span>{language === 'hi' ? 'पूरी पंजिका' : 'View All'}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {todayBookings.length === 0 ? (
        <div className="py-6 text-center text-slate-400">
          <BedDouble className="w-9 h-9 mx-auto mb-2 opacity-30 text-emerald-600" />
          <p className="text-xs font-bold text-slate-600">
            {language === 'hi'
              ? `आज कोई कमरा आरक्षित नहीं है (सभी ${SUITS.length} कमरे उपलब्ध हैं)।`
              : `No rooms booked today (All ${SUITS.length} available).`}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {todayBookings.map((b) => {
            const suitsBooked: string[] = [];
            SUITS.forEach((s) => {
              if (isSuitAllocatedInBooking(b, s.id)) suitsBooked.push(s.name);
            });
            const isInHouse = b.status === 'CHECKED_IN';
            const cleanName = formatGuestDisplayName(b.guest_name);
            const isHourly = isHourlyBooking(b);
            const stayHours = extractStayHoursFromNotes(b.notes);

            return (
              <div
                key={b.id}
                onClick={() => onSelectBooking(b)}
                className={`p-3 rounded-xl border transition flex items-center justify-between gap-3 cursor-pointer hover:shadow-xs ${
                  isInHouse
                    ? 'bg-emerald-50/50 border-emerald-300'
                    : isHourly
                    ? 'bg-violet-50/40 border-violet-200 hover:border-violet-300'
                    : 'bg-slate-50/80 border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-bold text-slate-900 truncate">
                      {cleanName}
                    </span>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                        isInHouse
                          ? 'bg-emerald-600 text-white'
                          : 'bg-amber-100 text-amber-900 border border-amber-300'
                      }`}
                    >
                      {isInHouse ? t('checkedIn') : t('confirmed')}
                    </span>
                    {isHourly && (
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-violet-100 text-violet-800 border border-violet-300 flex items-center gap-1">
                        <Clock className="w-2.5 h-2.5 text-violet-600" />
                        <span>
                          {b.check_in_time || '10:00'} - {b.check_out_time || '14:00'} ({stayHours || 2}h)
                        </span>
                      </span>
                    )}
                  </div>

                  <div className="text-[11px] text-slate-500 font-mono mt-0.5 flex items-center gap-2 truncate">
                    <span>{b.mobile_number}</span>
                    {b.reference && (
                      <>
                        <span>•</span>
                        <span className="text-amber-800 font-semibold font-sans truncate">{b.reference}</span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <div className="flex items-center gap-1 flex-wrap justify-end">
                    {suitsBooked.map((s) => (
                      <span
                        key={s}
                        className="px-2 py-0.5 rounded bg-white text-slate-800 text-[10px] font-bold border border-slate-200 shadow-2xs"
                      >
                        {s}
                      </span>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectBooking(b);
                    }}
                    className="p-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-blue-700 transition shrink-0"
                    title={language === 'hi' ? 'आवंटन पत्र देखें' : 'View Allotment Letter'}
                  >
                    <FileText className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
