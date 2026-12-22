'use client';

import React, { useState, useEffect, useRef } from 'react';
import { 
  X, 
  Building2, 
  Calendar, 
  FileText, 
  CheckCircle2, 
  History, 
  Pencil, 
  ShieldCheck, 
  Cloud, 
  AlertCircle,
  Loader2 
} from 'lucide-react';
import {
  BankBalanceRecord,
  BankBalanceHistoryItem,
  getLocalBankBalance,
  getLocalBankBalanceHistory,
  fetchServerBankBalance,
  saveServerBankBalance,
} from '@/lib/bankBalance';
import { formatToHindiDate, formatToDisplayDate, getTodayIST } from '@/lib/dateUtils';
import { useLanguage } from '@/lib/languageContext';

interface BankBalanceModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser?: { displayName?: string; name?: string; username?: string; role?: string };
}

export const BankBalanceModal: React.FC<BankBalanceModalProps> = ({
  isOpen,
  onClose,
  currentUser,
}) => {
  const { language } = useLanguage();
  const isHindi = language === 'hi';
  const isOfficer = currentUser?.role === 'officer';

  const [activeTab, setActiveTab] = useState<'update' | 'history'>(isOfficer ? 'history' : 'update');
  const [balanceRecord, setBalanceRecord] = useState<BankBalanceRecord>(getLocalBankBalance());
  const [historyList, setHistoryList] = useState<BankBalanceHistoryItem[]>([]);

  // Form State
  const [amountInput, setAmountInput] = useState<string>('');
  const [accountName, setAccountName] = useState<string>('');
  const [accountNumber, setAccountNumber] = useState<string>('');
  const [asOfDate, setAsOfDate] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [syncStatus, setSyncStatus] = useState<'synced' | 'local_only' | 'checking'>('checking');
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    let isActive = true;
    const todayStr = getTodayIST();
    const rec = getLocalBankBalance();
    setBalanceRecord(rec);
    setAmountInput(String(rec.current_balance || 0));
    setAccountName(rec.account_name || '');
    setAccountNumber(rec.account_number || '');
    setAsOfDate(rec.as_of_date || todayStr);
    setNotes(rec.notes || (isHindi ? 'पासबुक प्रविष्टि के अनुसार' : 'As per passbook entry'));
    setHistoryList(getLocalBankBalanceHistory());
    setSaveMessage(null);
    setErrorMsg(null);
    setActiveTab(isOfficer ? 'history' : 'update');
    setSyncStatus('checking');

    // Fetch remote bank balance from Supabase database via API
    fetchServerBankBalance()
      .then((res) => {
        if (!isActive) return;
        if (res && res.record) {
          setBalanceRecord(res.record);
          setAmountInput(String(res.record.current_balance || 0));
          setAccountName(res.record.account_name || '');
          setAccountNumber(res.record.account_number || '');
          setAsOfDate(res.record.as_of_date || todayStr);
          setNotes(res.record.notes || (isHindi ? 'पासबुक प्रविष्टि के अनुसार' : 'As per passbook entry'));
          setHistoryList(getLocalBankBalanceHistory());
          setSyncStatus('synced');
        } else {
          setSyncStatus(res?.synced ? 'synced' : 'local_only');
        }
      })
      .catch(() => {
        if (isActive) setSyncStatus('local_only');
      });

    return () => {
      isActive = false;
    };
  }, [isOpen, isHindi, isOfficer]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSaving) onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isSaving, onClose]);

  if (!isOpen) return null;

  const parsedAmount = parseFloat(amountInput);
  const displayAmount = Number.isFinite(parsedAmount) && parsedAmount >= 0 ? parsedAmount : 0;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveMessage(null);
    setErrorMsg(null);

    if (!amountInput.trim() || !Number.isFinite(parsedAmount) || parsedAmount < 0) {
      setErrorMsg(
        isHindi ? 'कृपया वैध गैर-ऋणात्मक बैंक बैलेंस राशि दर्ज करें।' : 'Please enter a valid non-negative bank balance amount.'
      );
      return;
    }

    setIsSaving(true);
    try {
      const updated: BankBalanceRecord = {
        ...balanceRecord,
        account_name: accountName.trim() || 'भारतीय स्टेट बैंक (SBI) - पुलिस ऑफिसर्स गेस्ट हाउस संचालन खाता',
        account_number: accountNumber.trim() || 'XXXX4589',
        current_balance: parsedAmount,
        as_of_date: asOfDate || getTodayIST(),
        notes: notes.trim() || (isHindi ? 'पासबुक प्रविष्टि के अनुसार' : 'As per passbook entry'),
        updated_by: currentUser?.displayName || currentUser?.name || currentUser?.username || 'SSP Office',
      };

      // Save via server API and update local store
      const result = await saveServerBankBalance(updated);

      if (result.synced) {
        setBalanceRecord(result.data || updated);
        setHistoryList(getLocalBankBalanceHistory());
        setSyncStatus('synced');
        setSaveMessage(isHindi ? 'क्लाउड सर्वर पर सफलतापूर्वक सिंक हो गया!' : 'Successfully synced to cloud database!');
        closeTimerRef.current = setTimeout(() => {
          onClose();
        }, 800);
      } else if (result.tableMissing) {
        setBalanceRecord(result.data || updated);
        setHistoryList(getLocalBankBalanceHistory());
        setSyncStatus('local_only');
        setSaveMessage(
          isHindi
            ? 'ब्राउज़र में सहेजा गया! (Supabase में pogh_bank_balance टेबल अभी बनाई जानी बाकी है)'
            : 'Saved in browser! (pogh_bank_balance table needs to be created in Supabase)'
        );
      } else {
        setErrorMsg(
          result.error ||
            (isHindi
              ? 'सर्वर पर बैंक बैलेंस सहेजा नहीं जा सका। कृपया पुनः प्रयास करें।'
              : 'Could not save bank balance to server. Please try again.')
        );
      }
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      onClick={() => !isSaving && onClose()}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/70 backdrop-blur-sm animate-in fade-in duration-200"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-t-2xl sm:rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden flex flex-col max-h-[90dvh]"
      >
        
        {/* Header */}
        <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-slate-900 text-white px-5 py-4 flex items-center justify-between border-b border-slate-700">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center text-emerald-400">
              <Building2 className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold tracking-tight">
                {isHindi ? 'गेस्ट हाउस बैंक खाता बैलेंस' : 'Guest House Bank Balance'}
              </h2>
              <p className="text-[11px] text-slate-300 font-medium">
                {isHindi ? 'पासबुक / नेट बैंकिंग अवशेष प्रबंधन' : 'Passbook / Bank Account Ledger'}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Current Balance Hero Card */}
        <div className="bg-gradient-to-br from-emerald-50 via-slate-50 to-emerald-50/50 p-4 sm:p-5 border-b border-slate-200">
          <div className="flex items-center justify-between mb-1 gap-2 flex-wrap">
            <span className="text-xs font-bold text-emerald-800 uppercase tracking-wider flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
              {isHindi ? 'वर्तमान उपलब्ध बैंक बैलेंस' : 'Current Available Bank Balance'}
            </span>
            <div className="flex items-center gap-1.5">
              {syncStatus === 'synced' ? (
                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-800 bg-emerald-100/90 px-2 py-0.5 rounded-full border border-emerald-300 shadow-2xs">
                  <Cloud className="w-3 h-3 text-emerald-600" />
                  {isHindi ? 'क्लाउड सिंक सक्रिय' : 'Cloud Synced'}
                </span>
              ) : syncStatus === 'local_only' ? (
                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-800 bg-amber-100/90 px-2 py-0.5 rounded-full border border-amber-300 shadow-2xs" title={isHindi ? 'Supabase में pogh_bank_balance टेबल बनाएं' : 'pogh_bank_balance table missing in Supabase'}>
                  <AlertCircle className="w-3 h-3 text-amber-600" />
                  {isHindi ? 'लोकल (ब्राउज़र में सीमित)' : 'Local Only'}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full">
                  <Loader2 className="w-3 h-3 animate-spin text-slate-500" />
                  {isHindi ? 'जाँच...' : 'Checking...'}
                </span>
              )}
              <span className="text-[11px] font-semibold text-slate-500 bg-white px-2 py-0.5 rounded-md border border-slate-200">
                {balanceRecord.as_of_date ? (isHindi ? formatToHindiDate(balanceRecord.as_of_date) : formatToDisplayDate(balanceRecord.as_of_date)) : ''}
              </span>
            </div>
          </div>

          <div className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight tabular-nums mt-1">
            ₹{balanceRecord.current_balance.toLocaleString('en-IN')}
          </div>

          <div className="mt-2 text-xs text-slate-600 flex items-center justify-between flex-wrap gap-2 pt-2 border-t border-emerald-100">
            <span className="font-medium text-slate-700 truncate max-w-[260px]">
              {balanceRecord.account_name}
            </span>
            <span className="text-[11px] text-slate-500 font-mono">
              A/c: {balanceRecord.account_number}
            </span>
          </div>
        </div>

        {/* Tabs: Update vs History */}
        <div className="flex border-b border-slate-200 bg-slate-50 px-5 pt-2 gap-2">
          {!isOfficer && (
            <button
              type="button"
              onClick={() => setActiveTab('update')}
              className={`pb-2 px-3 text-xs font-bold transition flex items-center gap-1.5 border-b-2 ${
                activeTab === 'update'
                  ? 'border-emerald-600 text-emerald-700'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Pencil className="w-3.5 h-3.5" />
              {isHindi ? 'बैलेंस अपडेट करें' : 'Update Balance'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`pb-2 px-3 text-xs font-bold transition flex items-center gap-1.5 border-b-2 ${
              activeTab === 'history'
                ? 'border-emerald-600 text-emerald-700'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            {isHindi ? 'इतिहास (Log)' : 'History Log'}
            {historyList.length > 0 && (
              <span className="text-[10px] bg-slate-200 text-slate-700 rounded-full px-1.5 py-0.2">
                {historyList.length}
              </span>
            )}
          </button>
        </div>

        {/* Content Body */}
        <div className="p-4 sm:p-5 overflow-y-auto flex-1 pb-safe">
          {activeTab === 'update' && !isOfficer ? (
            <form onSubmit={handleSave} className="space-y-4">
              {/* Amount Input */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  {isHindi ? 'पासबुक / नेटबैंकिंग अनुसार वर्तमान बैलेंस (₹) *' : 'Current Balance as per Passbook (₹) *'}
                </label>
                <div className="relative rounded-xl shadow-xs">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-500 font-bold">
                    ₹
                  </div>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    required
                    value={amountInput}
                    onChange={(e) => setAmountInput(e.target.value)}
                    placeholder="उदा. 145200"
                    className="w-full pl-8 pr-4 py-2.5 bg-slate-50 border border-slate-300 focus:bg-white focus:border-emerald-500 focus:ring-2 focus:ring-emerald-200 rounded-xl text-base font-bold text-slate-900 transition tabular-nums"
                  />
                </div>
                <p className="text-[11px] text-slate-500 mt-1">
                  {isHindi ? 'शब्दों में अनुमानित: ' : 'Formatted: '}
                  <span className="font-semibold text-emerald-700 tabular-nums">
                    ₹{displayAmount.toLocaleString('en-IN')}
                  </span>
                </p>
              </div>

              {/* Account Details Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isHindi ? 'बैंक एवं खाता विवरण' : 'Bank & Account Title'}
                  </label>
                  <input
                    type="text"
                    value={accountName}
                    onChange={(e) => setAccountName(e.target.value)}
                    placeholder="SBI - पुलिस ऑफिसर्स गेस्ट हाउस खाता"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 focus:bg-white focus:border-emerald-500 focus:ring-1 focus:ring-emerald-200 rounded-xl text-base sm:text-xs text-slate-900 transition"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isHindi ? 'खाता संख्या (वैकल्पिक / अंतिम 4 अंक)' : 'Account Number (Optional / Last 4)'}
                  </label>
                  <input
                    type="text"
                    value={accountNumber}
                    onChange={(e) => setAccountNumber(e.target.value)}
                    placeholder="XXXX4589"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 focus:bg-white focus:border-emerald-500 focus:ring-1 focus:ring-emerald-200 rounded-xl text-base sm:text-xs text-slate-900 font-mono transition"
                  />
                </div>
              </div>

              {/* As Of Date & Remarks */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5 text-slate-400" />
                    {isHindi ? 'सत्यापन दिनांक (As of Date)' : 'Verification Date'}
                  </label>
                  <input
                    type="date"
                    value={asOfDate}
                    onChange={(e) => setAsOfDate(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 focus:bg-white focus:border-emerald-500 focus:ring-1 focus:ring-emerald-200 rounded-xl text-base sm:text-xs text-slate-900 transition"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center gap-1">
                    <FileText className="w-3.5 h-3.5 text-slate-400" />
                    {isHindi ? 'टिप्पणी / संदर्भ' : 'Remarks / Reference'}
                  </label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="पासबुक प्रविष्टि के अनुसार"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 focus:bg-white focus:border-emerald-500 focus:ring-1 focus:ring-emerald-200 rounded-xl text-base sm:text-xs text-slate-900 transition"
                  />
                </div>
              </div>

              {/* Error banner */}
              {errorMsg && (
                <div className="p-3 rounded-xl border border-rose-300 bg-rose-50 text-rose-800 text-xs font-semibold flex items-center gap-2 animate-in fade-in duration-150">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}

              {/* Save message / feedback banner */}
              {saveMessage && (
                <div
                  className={`p-3 rounded-xl border text-xs font-semibold flex items-center gap-2 animate-in fade-in duration-150 ${
                    syncStatus === 'synced'
                      ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                      : 'bg-amber-50 border-amber-300 text-amber-900'
                  }`}
                >
                  {syncStatus === 'synced' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                  )}
                  <span>{saveMessage}</span>
                </div>
              )}

              {/* Action Buttons */}
              <div className="pt-2 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => !isSaving && onClose()}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition disabled:opacity-50"
                >
                  {isHindi ? 'रद्द करें' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className={`flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold text-white shadow-md transition active:scale-95 ${
                    isSaving
                      ? 'bg-slate-500 cursor-not-allowed'
                      : syncStatus === 'synced'
                      ? 'bg-emerald-600 hover:bg-emerald-700'
                      : 'bg-emerald-600 hover:bg-emerald-700'
                  }`}
                >
                  {isSaving ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      {isHindi ? 'सहेज रहे हैं...' : 'Saving...'}
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-4 h-4" />
                      {isHindi ? 'बैलेंस सेव करें' : 'Save Balance'}
                    </>
                  )}
                </button>
              </div>
            </form>
          ) : (
            /* History Tab */
            <div className="space-y-2">
              <p className="text-xs text-slate-500 mb-3">
                {isHindi
                  ? 'बैंक बैलेंस में किए गए पूर्व संशोधनों का रिकॉर्ड:'
                  : 'Previous bank balance modification log:'}
              </p>

              {historyList.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-400">
                  {isHindi ? 'कोई पूर्व इतिहास उपलब्ध नहीं है।' : 'No history log available.'}
                </div>
              ) : (
                <div className="space-y-2 max-h-[260px] overflow-y-auto pr-1">
                  {historyList.map((item) => (
                    <div
                      key={item.id}
                      className="p-3 bg-slate-50 hover:bg-slate-100/80 rounded-xl border border-slate-200 flex items-center justify-between gap-3 text-xs transition"
                    >
                      <div>
                        <div className="font-bold text-slate-900 tabular-nums text-sm">
                          ₹{item.amount.toLocaleString('en-IN')}
                        </div>
                        <div className="text-[11px] text-slate-500 flex items-center gap-2 mt-0.5">
                          <span>
                            {isHindi ? 'दिनांक: ' : 'Date: '}
                            {item.as_of_date ? (isHindi ? formatToHindiDate(item.as_of_date) : formatToDisplayDate(item.as_of_date)) : '-'}
                          </span>
                          {item.notes && <span>• {item.notes}</span>}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="text-[10px] font-semibold bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-md">
                          {item.updated_by}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

      </div>
    </div>
  );
};
