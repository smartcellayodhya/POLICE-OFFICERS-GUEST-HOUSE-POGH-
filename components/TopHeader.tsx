'use client';

import React, { useState, useEffect } from 'react';
import { AuthUser } from '@/lib/auth';
import { Menu, Plus, Building2, Pencil, BellRing, RefreshCw, WifiOff } from 'lucide-react';
import { NavTab } from './Sidebar';
import { formatToHindiDate, formatToDisplayDate } from '@/lib/dateUtils';
import { useLanguage } from '@/lib/languageContext';
import { UserMenu } from './UserMenu';
import {
  BankBalanceRecord,
  getLocalBankBalance,
  BANK_BALANCE_CHANGE_EVENT,
  DEFAULT_BANK_BALANCE,
  fetchServerBankBalance,
} from '@/lib/bankBalance';
import { BankBalanceModal } from './BankBalanceModal';
import { getSupabaseClient, isSupabaseConfigured } from '@/lib/supabase';

interface TopHeaderProps {
  currentUser: AuthUser;
  activeTab: NavTab;
  onOpenMobileMenu: () => void;
  onOpenBookingModal: () => void;
  onOpenAuditLog?: () => void;
  onOpenMonthlyCollection?: () => void;
  onOpenChangePassword?: () => void;
  onLogout: () => void;
  pendingRequestsCount?: number;
  onNavigateToRequests?: () => void;
  isOnline?: boolean;
  lastSyncedAt?: number | null;
  isRefreshing?: boolean;
  onManualRefresh?: () => void;
}

const TopHeaderComponent: React.FC<TopHeaderProps> = ({
  currentUser,
  activeTab,
  onOpenMobileMenu,
  onOpenBookingModal,
  onOpenAuditLog,
  onOpenMonthlyCollection,
  onOpenChangePassword,
  onLogout,
  pendingRequestsCount = 0,
  onNavigateToRequests,
  isOnline = true,
  lastSyncedAt = null,
  isRefreshing = false,
  onManualRefresh,
}) => {
  const { language, t } = useLanguage();
  const isAdmin = currentUser.role === 'admin';
  const isOfficer = currentUser.role === 'officer';
  const todayFormatted = language === 'hi' ? formatToHindiDate(new Date()) : formatToDisplayDate(new Date());

  const [bankBalance, setBankBalance] = useState<BankBalanceRecord>(DEFAULT_BANK_BALANCE);
  const [isBankModalOpen, setIsBankModalOpen] = useState(false);

  useEffect(() => {
    setBankBalance(getLocalBankBalance());
    fetchServerBankBalance().catch(() => {});

    const handleBalanceChange = (e: any) => {
      if (e?.detail) {
        setBankBalance(e.detail);
      } else {
        setBankBalance(getLocalBankBalance());
      }
    };

    window.addEventListener(BANK_BALANCE_CHANGE_EVENT, handleBalanceChange);

    // Setup Supabase Realtime channel subscription for instant live updates across devices
    let channel: any = null;
    const client = getSupabaseClient();
    if (client && isSupabaseConfigured()) {
      channel = client
        .channel('pogh_realtime_bank_balance')
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'pogh_auth_config' },
          () => {
            fetchServerBankBalance().catch(() => {});
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'pogh_bank_balance' },
          () => {
            fetchServerBankBalance().catch(() => {});
          }
        )
        .subscribe();
    }

    // Periodic cloud poll and on-focus refresh for 100% cross-device consistency
    const pollTimer = setInterval(() => {
      fetchServerBankBalance().catch(() => {});
    }, 30000);

    const handleFocus = () => {
      fetchServerBankBalance().catch(() => {});
    };
    window.addEventListener('focus', handleFocus);

    return () => {
      window.removeEventListener(BANK_BALANCE_CHANGE_EVENT, handleBalanceChange);
      window.removeEventListener('focus', handleFocus);
      clearInterval(pollTimer);
      if (client && channel) {
        client.removeChannel(channel);
      }
    };
  }, []);

  const getTitle = () => {
    switch (activeTab) {
      case 'dashboard':
        return t('dashboard');
      case 'requests':
        return language === 'hi' ? 'बुकिंग अनुरोध' : 'Booking Requests';
      case 'matrix':
        return t('matrix');
      case 'bookings':
        return t('bookings');
      case 'monthly':
        return language === 'hi' ? 'माह-वार किराया संग्रह आख्या' : 'Monthly Collection';
      default:
        return t('portalTitle');
    }
  };

  return (
    <>
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200 shadow-xs font-sans pt-safe">
        <div className="max-w-7xl mx-auto px-2.5 sm:px-6 py-2 sm:py-2.5 flex items-center justify-between gap-1.5 sm:gap-4">
          
          {/* Left: Mobile Menu Toggle & Clean Title */}
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              onClick={onOpenMobileMenu}
              className="p-2 rounded-xl text-slate-600 hover:text-slate-900 hover:bg-slate-100 lg:hidden transition border border-slate-200 shrink-0"
              aria-label={language === 'hi' ? 'साइडबार मेन्यू खोलें' : 'Open Sidebar Menu'}
            >
              <Menu className="w-5 h-5" />
            </button>

            <div className="min-w-0 sm:hidden">
              <div className="text-xs font-black text-slate-900 tracking-tight leading-tight">
                POGH AYD
              </div>
              <div className="text-[10px] text-slate-500 font-semibold leading-tight truncate max-w-[84px]">
                {getTitle()}
              </div>
            </div>

            <div className="min-w-0 hidden sm:block">
              <h1 className="text-sm sm:text-base md:text-lg font-bold text-slate-900 leading-tight truncate">
                {getTitle()}
              </h1>
              <p className="text-[11px] text-slate-500 hidden sm:block truncate font-medium">
                {todayFormatted}
              </p>
            </div>
          </div>

          {/* Right: Actions & User Dropdown Menu */}
          <div className="flex items-center gap-1 sm:gap-2.5 shrink-0">

            {/* Live Sync Status / Manual Refresh */}
            {onManualRefresh && (
              <button
                type="button"
                onClick={onManualRefresh}
                disabled={isRefreshing}
                aria-label={
                  !isOnline
                    ? language === 'hi' ? 'ऑफ़लाइन मोड' : 'Offline Mode'
                    : language === 'hi' ? 'डेटा रिफ्रेश करें' : 'Refresh Live Data'
                }
                title={
                  !isOnline
                    ? language === 'hi'
                      ? 'ऑफ़लाइन: इंटरनेट कनेक्शन उपलब्ध नहीं है'
                      : 'Offline: No internet connection'
                    : lastSyncedAt
                    ? language === 'hi'
                      ? `क्लाउड से सिंक: ${new Date(lastSyncedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })} (रिफ्रेश हेतु क्लिक करें)`
                      : `Synced at ${new Date(lastSyncedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })} (Click to refresh)`
                    : language === 'hi'
                    ? 'सर्वर से सिंक करें'
                    : 'Sync with server'
                }
                className={`flex items-center gap-1.5 p-1.5 sm:px-2 sm:py-1.5 rounded-xl border text-[11px] font-bold transition shadow-2xs shrink-0 cursor-pointer disabled:opacity-60 ${
                  !isOnline
                    ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                    : 'border-slate-200 bg-slate-50/80 text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                {!isOnline ? (
                  <>
                    <WifiOff className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    <span className="hidden md:inline">{language === 'hi' ? 'ऑफ़लाइन' : 'Offline'}</span>
                  </>
                ) : (
                  <>
                    <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0 hidden sm:inline-block" />
                    <RefreshCw className={`w-3.5 h-3.5 text-slate-600 shrink-0 ${isRefreshing ? 'animate-spin text-amber-600' : ''}`} />
                  </>
                )}
              </button>
            )}

            {/* Pending Requests Alert Button */}
            {pendingRequestsCount > 0 && onNavigateToRequests && (
              <button
                type="button"
                onClick={onNavigateToRequests}
                className="flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 transition shadow-xs cursor-pointer animate-pulse shrink-0"
                title={
                  language === 'hi'
                    ? `${pendingRequestsCount} नए आरक्षण अनुरोध (समीक्षा हेतु क्लिक करें)`
                    : `${pendingRequestsCount} pending booking request${pendingRequestsCount > 1 ? 's' : ''} (Click to review)`
                }
              >
                <BellRing className="w-4 h-4 text-amber-600 shrink-0" />
                <span className="text-xs font-black hidden sm:inline">
                  {pendingRequestsCount} {language === 'hi' ? 'नए अनुरोध' : 'Pending'}
                </span>
                <span className="text-xs font-black sm:hidden">{pendingRequestsCount}</span>
              </button>
            )}

            {/* Guest House Bank Balance Widget */}
            <button
              type="button"
              onClick={() => setIsBankModalOpen(true)}
              className="flex items-center gap-1 sm:gap-2 px-1.5 sm:px-2.5 py-1 sm:py-1.5 rounded-xl border border-emerald-200 bg-emerald-50/80 hover:bg-emerald-100/80 text-slate-800 transition shadow-xs group shrink-0"
              title={
                language === 'hi'
                  ? `गेस्ट हाउस बैंक बैलेंस: ₹${bankBalance.current_balance.toLocaleString('en-IN')} (क्लिक करके देखें या बदलें)`
                  : `Guest House Bank Balance: ₹${bankBalance.current_balance.toLocaleString('en-IN')} (Click to update)`
              }
            >
              <div className="w-5 h-5 sm:w-6 sm:h-6 rounded-lg bg-emerald-600/15 text-emerald-700 flex items-center justify-center shrink-0">
                <Building2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-emerald-700" />
              </div>
              <div className="text-left">
                <div className="text-[9px] sm:text-[10px] font-bold text-emerald-800 leading-none hidden sm:block">
                  {language === 'hi' ? 'बैंक बैलेंस' : 'Bank Balance'}
                </div>
                <div className="text-xs sm:text-[13px] font-extrabold text-slate-900 leading-tight tabular-nums flex items-center gap-1">
                  <span>₹{bankBalance.current_balance.toLocaleString('en-IN')}</span>
                  {!isOfficer && (
                    <Pencil className="w-2.5 h-2.5 text-emerald-600 opacity-60 group-hover:opacity-100 transition hidden sm:inline" />
                  )}
                </div>
              </div>
            </button>

            {/* Quick New Booking Button (Admin Only) */}

            {isAdmin && (
              <button
                onClick={onOpenBookingModal}
                className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-bold text-slate-950 bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 shadow-xs transition active:scale-95 whitespace-nowrap"
              >
                <Plus className="w-4 h-4 stroke-[2.5]" />
                <span className="sm:hidden">{language === 'hi' ? 'बुक' : 'Book'}</span>
                <span className="hidden sm:inline">{t('newBooking')}</span>
              </button>
            )}

            {/* Interactive User Dropdown Menu (Profile + Language Switcher + Logout) */}
            <UserMenu
              currentUser={currentUser}
              onLogout={onLogout}
              onOpenAuditLog={onOpenAuditLog}
              onOpenMonthlyCollection={onOpenMonthlyCollection}
              onOpenChangePassword={onOpenChangePassword}
            />

          </div>

        </div>
      </header>

      {/* Bank Balance Modal */}
      <BankBalanceModal
        isOpen={isBankModalOpen}
        onClose={() => setIsBankModalOpen(false)}
        currentUser={currentUser}
      />
    </>
  );
};

export const TopHeader = React.memo(TopHeaderComponent);


