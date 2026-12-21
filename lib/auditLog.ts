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
    // Keep latest 200 logs
    const updated = [newEntry, ...current].slice(0, 200);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
  } catch (e) {
    console.error('Failed to save activity log:', e);
  }
}

export function clearActivityLogs() {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(STORAGE_KEY);
}
