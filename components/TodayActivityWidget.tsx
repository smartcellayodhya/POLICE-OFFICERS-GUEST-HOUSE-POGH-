'use client';

import React, { useMemo, useState } from 'react';
import { Booking } from '@/lib/types';
import { SUITS } from '@/lib/constants';
import { formatToISODate, formatToDisplayDate, formatToHindiDate, getTodayIST } from '@/lib/dateUtils';
import { copyTextSafely } from '@/lib/clipboard';
import {
  isBookingOccupyingDate,
  isSuitAllocatedInBooking,
} from '@/lib/bookingUtils';
import { useLanguage } from '@/lib/languageContext';
import {
  BedDouble,
  Clock,
  ArrowRight,
  Plus,
  Share2,
  Check,
} from 'lucide-react';

interface TodayActivityWidgetProps {
  bookings: Booking[];
  isAdmin: boolean;
  onQuickBook?: (dateStr: string, suitKey: string) => void;
  onViewAllSchedule: () => void;
  onViewBookings: () => void;
}

export const TodayActivityWidget: React.FC<TodayActivityWidgetProps> = ({
  bookings,
  isAdmin,
  onQuickBook,
  onViewAllSchedule,
  onViewBookings,
}) => {
  const { language } = useLanguage();
  const [copiedLink, setCopiedLink] = useState(false);
  const todayStr = getTodayIST();

  const { availableSuits } = useMemo(() => {
    const active = bookings.filter((b) => {
      const st = (b.status || '').toUpperCase();
      if (st === 'CANCELLED' || st === 'CHECKED_OUT') return false;
      return isBookingOccupyingDate(b, todayStr);
    });
    const avail = SUITS.filter(
      (s) => !active.some((b) => isSuitAllocatedInBooking(b, s.id))
    );
    return { availableSuits: avail };
  }, [bookings, todayStr]);

  const handleCopyRequestLink = async () => {
    if (typeof window === 'undefined') return;
    const url = `${window.location.origin}/request`;
    const ok = await copyTextSafely(url);
    if (ok) {
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    }
  };

  return (
    <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 shadow-2xs font-sans space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-amber-100 text-amber-900 flex items-center justify-center font-bold shrink-0">
            <Clock className="w-4 h-4 text-amber-700" />
          </div>
          <div>
            <h3 className="text-sm sm:text-base font-bold text-slate-900">
              {language === 'hi' ? 'त्वरित डेस्क एवं उपलब्धता नियंत्रण' : 'Quick Desk Shortcuts & Availability'}
            </h3>
            <p className="text-[11px] text-slate-500 font-medium">
              {language === 'hi' ? formatToHindiDate(todayStr) : formatToDisplayDate(todayStr)} • {availableSuits.length}/{SUITS.length}{' '}
              {language === 'hi' ? 'कमरे आज बुकिंग हेतु उपलब्ध' : 'suites available today'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleCopyRequestLink}
            className="px-2.5 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer"
          >
            {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Share2 className="w-3.5 h-3.5" />}
            <span>{copiedLink ? (language === 'hi' ? 'लिंक कॉपी हुआ' : 'Link Copied') : (language === 'hi' ? 'अतिथि अनुरोध लिंक कॉपी' : 'Copy /request Link')}</span>
          </button>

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

      {/* Actionable Free Suites Row */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-bold text-slate-600 flex items-center gap-1.5 mr-1">
          <BedDouble className="w-3.5 h-3.5 text-emerald-600" />
          <span>{language === 'hi' ? 'आज खाली सुइट:' : 'Available Now:'}</span>
        </span>
        {availableSuits.length === 0 ? (
          <span className="text-xs font-bold text-rose-700 bg-rose-50 px-2.5 py-1 rounded-lg border border-rose-200">
            {language === 'hi' ? 'सभी 5 कमरे आज आरक्षित हैं' : 'All 5 suites occupied today'}
          </span>
        ) : (
          availableSuits.map((suit) =>
            isAdmin && onQuickBook ? (
              <button
                key={suit.id}
                type="button"
                onClick={() => onQuickBook(todayStr, suit.id)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition shadow-2xs active:scale-95 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{suit.name}</span>
              </button>
            ) : (
              <span
                key={suit.id}
                className="inline-flex items-center px-2.5 py-1 rounded-xl bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-bold"
              >
                {suit.name}
              </span>
            )
          )
        )}
      </div>
    </div>
  );
};
