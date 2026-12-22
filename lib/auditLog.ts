import { getAuthToken } from './auth';

export interface ActivityLog {
  id: string;
  timestamp: string; // ISO string
  user: string; // username or display name
  action: 'CREATE' | 'UPDATE' | 'DELETE' | 'STATUS_CHANGE' | 'LOGIN' | 'MAINTENANCE';
  title: string;
  details: string;
}

const STORAGE_KEY = 'pogh_activity_logs';

export function getActivityLogs(): ActivityLog[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function resolveActiveSessionUser(): string {
  if (typeof window === 'undefined') return 'Admin';
  try {
    const raw = localStorage.getItem('pogh_session_v2');
    if (raw) {
      const parsed = JSON.parse(raw);
      return parsed?.user?.displayName || parsed?.user?.username || 'Admin';
    }
  } catch {
    // ignore storage parse failure
  }
  return 'Admin';
}

export function logActivity(
  action: ActivityLog['action'],
  title: string,
  details: string,
  user?: string
) {
  if (typeof window === 'undefined') return;
  try {
    const current = getActivityLogs();
    const resolvedUser = user && user.trim() ? user : resolveActiveSessionUser();
    const newEntry: ActivityLog = {
      id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      timestamp: new Date().toISOString(),
      user: resolvedUser,
      action,
      title,
      details,
    };
    const updated = [newEntry, ...current].slice(0, 200);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));

    // Fire-and-forget cloud sync for authenticated Admin / Operator sessions
    const token = getAuthToken();
    if (token) {
      fetch('/api/audit-log', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(newEntry),
      }).catch(() => {});
    }
  } catch (e) {
    console.error('Failed to save activity log:', e);
  }
}

export async function fetchServerActivityLogs(): Promise<{ logs: ActivityLog[]; synced: boolean }> {
  if (typeof window === 'undefined') return { logs: [], synced: false };
  try {
    const token = getAuthToken();
    const res = await fetch('/api/audit-log', {
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });
    const data = await res.json();
    if (res.ok && data?.success && Array.isArray(data.logs)) {
      if (data.logs.length > 0) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(data.logs));
      }
      return { logs: data.logs, synced: Boolean(data.synced) };
    }
  } catch {
    // Fall back silently to local storage
  }
  return { logs: getActivityLogs(), synced: false };
}

export async function clearActivityLogs() {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(STORAGE_KEY);
  try {
    const token = getAuthToken();
    if (token) {
      await fetch('/api/audit-log', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
    }
  } catch {
    // ignore offline clear failure
  }
}
