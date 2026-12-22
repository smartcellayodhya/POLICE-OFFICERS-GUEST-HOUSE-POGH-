'use client';

import { getTodayIST } from './dateUtils';
import { getAuthToken } from './auth';

export interface BankBalanceRecord {
  id?: string;
  account_name: string;
  account_number: string;
  current_balance: number;
  as_of_date: string;
  notes?: string;
  updated_by: string;
  updated_at: string;
}

export interface BankBalanceHistoryItem {
  id: string;
  amount: number;
  as_of_date: string;
  notes?: string;
  updated_by: string;
  timestamp: string;
}

const STORAGE_KEY_RECORD = 'pogh_bank_balance_record';
const STORAGE_KEY_HISTORY = 'pogh_bank_balance_history';
export const BANK_BALANCE_CHANGE_EVENT = 'pogh_bank_balance_changed';
export const SINGLETON_BANK_BALANCE_ID = '00000000-0000-0000-0000-000000000001';

export const DEFAULT_BANK_BALANCE: BankBalanceRecord = {
  id: SINGLETON_BANK_BALANCE_ID,
  account_name: 'भारतीय स्टेट बैंक (SBI) - पुलिस ऑफिसर्स गेस्ट हाउस संचालन खाता',
  account_number: 'XXXX4589',
  current_balance: 0,
  as_of_date: getTodayIST(),
  notes: 'पासबुक प्रविष्टि के अनुसार',
  updated_by: 'SSP Office Administrator',
  updated_at: new Date().toISOString(),
};

export function getLocalBankBalance(): BankBalanceRecord {
  if (typeof window === 'undefined') return DEFAULT_BANK_BALANCE;
  try {
    const raw = localStorage.getItem(STORAGE_KEY_RECORD);
    if (!raw) {
      localStorage.setItem(STORAGE_KEY_RECORD, JSON.stringify(DEFAULT_BANK_BALANCE));
      return DEFAULT_BANK_BALANCE;
    }
    const parsed = JSON.parse(raw);
    return {
      id: parsed.id || SINGLETON_BANK_BALANCE_ID,
      account_name: parsed.account_name || DEFAULT_BANK_BALANCE.account_name,
      account_number: parsed.account_number || DEFAULT_BANK_BALANCE.account_number,
      current_balance: typeof parsed.current_balance === 'number' ? parsed.current_balance : DEFAULT_BANK_BALANCE.current_balance,
      as_of_date: parsed.as_of_date || DEFAULT_BANK_BALANCE.as_of_date,
      notes: parsed.notes || DEFAULT_BANK_BALANCE.notes,
      updated_by: parsed.updated_by || DEFAULT_BANK_BALANCE.updated_by,
      updated_at: parsed.updated_at || new Date().toISOString(),
    };
  } catch (err) {
    console.error('Failed to read local bank balance:', err);
    return DEFAULT_BANK_BALANCE;
  }
}

export function saveLocalBankBalance(record: BankBalanceRecord, skipHistoryAppend: boolean = false): void {
  if (typeof window === 'undefined') return;
  try {
    const updated = {
      ...record,
      id: SINGLETON_BANK_BALANCE_ID,
      updated_at: record.updated_at || new Date().toISOString(),
    };
    localStorage.setItem(STORAGE_KEY_RECORD, JSON.stringify(updated));

    if (!skipHistoryAppend) {
      // Also append to audit history
      const history = getLocalBankBalanceHistory();
      const historyItem: BankBalanceHistoryItem = {
        id: 'bb_hist_' + Date.now(),
        amount: record.current_balance,
        as_of_date: record.as_of_date,
        notes: record.notes,
        updated_by: record.updated_by || 'Admin',
        timestamp: updated.updated_at,
      };
      const newHistory = [historyItem, ...history.slice(0, 29)]; // Keep latest 30
      localStorage.setItem(STORAGE_KEY_HISTORY, JSON.stringify(newHistory));
    }

    // Dispatch custom event for real-time reactive sync across components
    window.dispatchEvent(new CustomEvent(BANK_BALANCE_CHANGE_EVENT, { detail: updated }));
  } catch (err) {
    console.error('Failed to save local bank balance:', err);
  }
}

export function getLocalBankBalanceHistory(): BankBalanceHistoryItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY_HISTORY);
    if (!raw) return [];
    return JSON.parse(raw);
  } catch (err) {
    console.error('Failed to read bank balance history:', err);
    return [];
  }
}

export async function fetchServerBankBalance(): Promise<{ record: BankBalanceRecord | null; synced: boolean; tableMissing?: boolean }> {
  if (typeof window === 'undefined') return { record: null, synced: false };
  try {
    const token = getAuthToken();
    const res = await fetch('/api/bank-balance', {
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });
    const data = await res.json();
    if (res.ok && data.success && data.data) {
      const serverRec: BankBalanceRecord = {
        id: data.data.id || SINGLETON_BANK_BALANCE_ID,
        account_name: data.data.account_name || DEFAULT_BANK_BALANCE.account_name,
        account_number: data.data.account_number || DEFAULT_BANK_BALANCE.account_number,
        current_balance: Number(data.data.current_balance) || 0,
        as_of_date: data.data.as_of_date || getTodayIST(),
        notes: data.data.notes || DEFAULT_BANK_BALANCE.notes,
        updated_by: data.data.updated_by || 'Admin',
        updated_at: data.data.updated_at || new Date().toISOString(),
      };

      localStorage.setItem(STORAGE_KEY_RECORD, JSON.stringify(serverRec));

      if (Array.isArray(data.history) && data.history.length > 0) {
        localStorage.setItem(STORAGE_KEY_HISTORY, JSON.stringify(data.history));
      }

      window.dispatchEvent(new CustomEvent(BANK_BALANCE_CHANGE_EVENT, { detail: serverRec }));
      return { record: serverRec, synced: true };
    }
    return { record: null, synced: false, tableMissing: data.tableMissing };
  } catch (err) {
    console.warn('Could not fetch remote bank balance, using local cache:', err);
    return { record: null, synced: false };
  }
}

export async function saveServerBankBalance(record: BankBalanceRecord): Promise<{
  success: boolean;
  synced: boolean;
  tableMissing?: boolean;
  error?: string;
  data?: BankBalanceRecord;
}> {
  // 1. Synchronize with server and Supabase database first so errors are never masked
  try {
    const token = getAuthToken();
    const res = await fetch('/api/bank-balance', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(record),
    });

    const result = await res.json();
    if (res.ok && result.success && result.synced) {
      const syncedRecord: BankBalanceRecord = {
        ...record,
        ...(result.data || {}),
        id: SINGLETON_BANK_BALANCE_ID,
        updated_at: result.data?.updated_at || new Date().toISOString(),
      };
      if (Array.isArray(result.history) && result.history.length > 0 && typeof window !== 'undefined') {
        localStorage.setItem(STORAGE_KEY_HISTORY, JSON.stringify(result.history));
        saveLocalBankBalance(syncedRecord, true);
      } else {
        saveLocalBankBalance(syncedRecord, false);
      }
      return { success: true, synced: true, data: syncedRecord };
    }

    if (res.status === 401 || res.status === 403) {
      return {
        success: false,
        synced: false,
        error: result.error || 'बैंक बैलेंस संशोधित करने का अधिकार नहीं है (Unauthorized)',
      };
    }

    return {
      success: false,
      synced: false,
      tableMissing: result.tableMissing || false,
      error: result.error || 'सर्वर पर सिंक नहीं हो सका',
    };
  } catch (err: any) {
    const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (isOffline) {
      saveLocalBankBalance(record, false);
      return {
        success: true,
        synced: false,
        error: 'ऑफ़लाइन होने के कारण केवल इस डिवाइस पर अस्थायी रूप से सहेजा गया',
      };
    }
    return {
      success: false,
      synced: false,
      error: err.message || 'सर्वर से संपर्क नहीं हो सका। कृपया इंटरनेट जांचकर पुनः प्रयास करें।',
    };
  }
}


