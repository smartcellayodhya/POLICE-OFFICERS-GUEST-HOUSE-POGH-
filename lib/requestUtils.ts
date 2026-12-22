import { BookingRequest, Booking } from './types';
import { getAuthToken } from './auth';
import { getTodayIST } from './dateUtils';

const REQUESTS_CACHE_KEY = 'pogh_booking_requests_cache';

export function getLocalBookingRequests(): BookingRequest[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(REQUESTS_CACHE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function saveLocalBookingRequests(requests: BookingRequest[]): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(REQUESTS_CACHE_KEY, JSON.stringify(requests));
  } catch (err) {
    console.error('Failed to save booking requests cache:', err);
  }
}

export function generateRequestNumber(): string {
  const todayIST = getTodayIST();
  const yr = todayIST.slice(0, 4);
  const mo = todayIST.slice(5, 7);
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `POGH-REQ-${yr}${mo}-${rand}`;
}

function getHeaders(customHeaders?: HeadersInit): HeadersInit {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const token = getAuthToken();
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  return {
    ...headers,
    ...customHeaders,
  };
}

// 1. Fetch all requests (Admin & Operator)
export async function apiFetchBookingRequests(): Promise<{
  success: boolean;
  requests?: BookingRequest[];
  error?: string;
  warning?: string;
  unauthorized?: boolean;
}> {
  try {
    const res = await fetch('/api/booking-requests', {
      method: 'GET',
      headers: getHeaders(),
    });
    if (res.status === 401) {
      return { success: false, unauthorized: true, error: 'Unauthorized' };
    }
    const data = await res.json();
    if (data.success && Array.isArray(data.requests)) {
      saveLocalBookingRequests(data.requests);
      return { success: true, requests: data.requests, warning: data.warning };
    }
    const cached = getLocalBookingRequests();
    if (cached.length > 0) {
      return { success: true, requests: cached, error: data.error };
    }
    return data;
  } catch (err: any) {
    const cached = getLocalBookingRequests();
    if (cached.length > 0) {
      return { success: true, requests: cached };
    }
    return { success: false, error: err.message || 'Network error' };
  }
}

// 2. Submit new public booking request
export async function apiSubmitBookingRequest(
  requestData: Partial<BookingRequest>
): Promise<{
  success: boolean;
  request?: BookingRequest;
  request_number?: string;
  error?: string;
}> {
  try {
    const res = await fetch('/api/booking-requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(requestData),
    });
    const data = await res.json();
    if (data.success && data.request) {
      const existing = getLocalBookingRequests();
      saveLocalBookingRequests([data.request, ...existing]);
    }
    return data;
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || 'नेटवर्क समस्या के कारण सर्वर से संपर्क नहीं हो सका। कृपया इंटरनेट जांचकर पुनः प्रयास करें।',
    };
  }
}

// 3. Track request status (Public search by Request Number or Mobile)
export async function apiTrackBookingRequest(query: string): Promise<{
  success: boolean;
  requests?: BookingRequest[];
  error?: string;
}> {
  try {
    const res = await fetch(`/api/booking-requests?track=${encodeURIComponent(query.trim())}`);
    const data = await res.json();
    if (!res.ok) {
      return { success: false, error: data?.error || `ट्रैकिंग विफल (${res.status})`, requests: [] };
    }
    return data;
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || 'सर्वर से ट्रैकिंग स्थिति प्राप्त करने में नेटवर्क समस्या हुई।',
      requests: [],
    };
  }
}

// 4. Approve request and create confirmed booking (Admin & Operator)
export async function apiApproveBookingRequest(params: {
  requestId: string;
  assignedSuits: string[]; // ['suit_1', 'suit_2', etc]
  suitRates: Record<string, number>; // { suit_1: 800 }
  reference?: string;
  dispatchNo?: string;
  mealStatus?: string;
  notes?: string;
  stayHours?: number;
  hourlyRate?: number;
}): Promise<{
  success: boolean;
  approvedBooking?: Booking;
  error?: string;
}> {
  try {
    const res = await fetch('/api/booking-requests', {
      method: 'PUT',
      headers: getHeaders(),
      body: JSON.stringify({
        action: 'APPROVE',
        ...params,
      }),
    });
    const data = await res.json();
    return data;
  } catch (err: any) {
    return { success: false, error: err.message || 'Approval failed' };
  }
}

// 5. Reject request (Admin & Operator)
export async function apiRejectBookingRequest(params: {
  requestId: string;
  rejectionReason: string;
}): Promise<{
  success: boolean;
  error?: string;
}> {
  try {
    const res = await fetch('/api/booking-requests', {
      method: 'PUT',
      headers: getHeaders(),
      body: JSON.stringify({
        action: 'REJECT',
        ...params,
      }),
    });
    const data = await res.json();
    return data;
  } catch (err: any) {
    return { success: false, error: err.message || 'Rejection failed' };
  }
}
