import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/serverAuth';
import { getServerSupabaseClient, isServiceRoleConfigured } from '@/lib/supabaseServer';
import { Booking } from '@/lib/types';
import {
  extractGroupIdFromNotes,
  mergeSuiteMetaInNotes,
  parseBookingMeta,
  findConflictingBooking,
  sanitizeOperatorNotesUpdate,
  isExemptRentMode,
} from '@/lib/bookingUtils';
import { getTodayIST, shiftISODate } from '@/lib/dateUtils';
import { SUITS } from '@/lib/constants';

function sanitizePostgrestValue(val?: string | null): string {
  if (!val) return '';
  return String(val).replace(/[,()"\\_%]/g, '').trim();
}

// ─────────────────────────────────────────────────────────────
// GET /api/bookings: Fetch all bookings (Authenticated users only)
// ─────────────────────────────────────────────────────────────
export async function GET(req: NextRequest) {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return NextResponse.json(
        { success: false, error: 'अनधिकृत प्रवेश (Unauthorized: Please log in)' },
        { status: 401 }
      );
    }

    const client = getServerSupabaseClient();
    if (!client) {
      return NextResponse.json(
        { success: false, error: 'Database client not configured on server', bookings: [] },
        { status: 200 }
      );
    }

    const { data, error } = await client
      .from('pogh_bookings')
      .select('*')
      .order('booking_date', { ascending: false });

    if (error) {
      console.error('Error fetching bookings from Supabase:', error);
      return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }

    const hydrated = (data || []).map((b: any) => ({
      ...b,
      suit_5: Number(b.suit_5) > 0 ? Number(b.suit_5) : parseBookingMeta(b.notes).suit5 || 0,
    }));

    return NextResponse.json({
      success: true,
      bookings: hydrated,
    });
  } catch (err: any) {
    console.error('GET /api/bookings error:', err);
    return NextResponse.json({ success: false, error: err.message || 'Internal server error' }, { status: 500 });
  }
}

// ─────────────────────────────────────────────────────────────
// POST /api/bookings: Create new booking (ADMIN ONLY)
// ─────────────────────────────────────────────────────────────
export async function POST(req: NextRequest) {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return NextResponse.json(
        { success: false, error: 'अनधिकृत प्रवेश (Unauthorized: Please log in)' },
        { status: 401 }
      );
    }

    if (user.role !== 'admin') {
      return NextResponse.json(
        {
          success: false,
          error: 'निषेध: केवल प्रशासनिक (Admin) नियंत्रण को नई बुकिंग दर्ज करने की अनुमति है (403 Forbidden)',
        },
        { status: 403 }
      );
    }

    let body: any;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ success: false, error: 'Invalid JSON request body' }, { status: 400 });
    }
    const { bookings: records } = body || {};

    if (!records || !Array.isArray(records) || records.length === 0) {
      return NextResponse.json(
        { success: false, error: 'बुकिंग डेटा आवश्यक है (Invalid bookings payload)' },
        { status: 400 }
      );
    }

    if (!isServiceRoleConfigured()) {
      return NextResponse.json(
        {
          success: false,
          error: 'सुरक्षा त्रुटि: सर्वर पर SUPABASE_SERVICE_ROLE_KEY (Private Key) सेट नहीं है। कृपया Vercel Environment Variables में SUPABASE_SERVICE_ROLE_KEY जोड़ें।',
        },
        { status: 500 }
      );
    }

    const client = getServerSupabaseClient();
    if (!client) {
      return NextResponse.json({ success: false, error: 'Database client not configured on server' }, { status: 500 });
    }

    // Server-side room conflict verification (widened window covers multi-day notes spans & midnight hourly spillover)
    const stayDatesToCheck: string[] = Array.from(
      new Set((records as Booking[]).map((b) => String(b.booking_date || '').slice(0, 10)).filter(Boolean))
    ).sort();

    if (stayDatesToCheck.length > 0) {
      const windowStart = shiftISODate(stayDatesToCheck[0], -30);
      const windowEnd = shiftISODate(stayDatesToCheck[stayDatesToCheck.length - 1], 1);
      const { data: existingRows } = await client
        .from('pogh_bookings')
        .select('*')
        .neq('status', 'CANCELLED')
        .gte('booking_date', windowStart)
        .lte('booking_date', windowEnd);

      const existingBookings = (existingRows || []).map((r: any) => ({
        ...r,
        suit_5: Number(r.suit_5) > 0 ? Number(r.suit_5) : parseBookingMeta(r.notes).suit5 || 0,
      })) as Booking[];

      const firstRec = records[0] as Booking;
      const isHourlyReq = firstRec.booking_type === 'HOURLY';
      const checkedSuits = new Set<string>();
      for (const rec of records as Booking[]) {
        for (const s of SUITS) {
          const val = s.id === 'suit_5' ? Number(rec.suit_5 || 0) : Number(rec[s.id] || 0);
          if (val > 0 && !checkedSuits.has(s.id)) {
            checkedSuits.add(s.id);
            const conflict = findConflictingBooking(
              existingBookings,
              s.id,
              stayDatesToCheck,
              undefined,
              firstRec.check_in_time,
              firstRec.check_out_time,
              isHourlyReq
            );
            if (conflict.isBooked && conflict.booking) {
              return NextResponse.json(
                {
                  success: false,
                  error: `${s.name} दिनांक ${conflict.conflictingDate} को ${conflict.booking.guest_name} के लिए पहले से आरक्षित है।`,
                },
                { status: 409 }
              );
            }
          }
        }
      }
    }

    const fullPayload = records.map((b: Booking) => {
      const suit5Val = Number(b.suit_5) || 0;
      return {
        group_id: b.group_id,
        dispatch_no: b.dispatch_no,
        booking_date: b.booking_date,
        guest_name: b.guest_name,
        mobile_number: b.mobile_number,
        reference: b.reference,
        suit_1: b.suit_1,
        suit_2: b.suit_2,
        suit_3: b.suit_3,
        suit_4: b.suit_4,
        suit_5: suit5Val,
        total_amount: b.total_amount,
        meal_type_status: b.meal_type_status,
        status: b.status || 'CONFIRMED',
        check_in_time: b.check_in_time,
        check_out_time: b.check_out_time,
        booking_type: b.booking_type,
        stay_hours: b.stay_hours,
        hourly_rate: b.hourly_rate,
        is_maintenance: b.is_maintenance || false,
        food_amount: b.food_amount || 0,
        expenditure: b.expenditure || 0,
        payment_mode: b.payment_mode || 'CASH',
        collected_by: b.collected_by || null,
        notes: mergeSuiteMetaInNotes(b.notes || '', suit5Val),
      };
    });

    let { error } = await client.from('pogh_bookings').insert(fullPayload);

    if (error && error.message?.includes('suit_5')) {
      const fullWithoutSuit5 = fullPayload.map(({ suit_5: _s5, ...rest }) => rest);
      const retryRes = await client.from('pogh_bookings').insert(fullWithoutSuit5);
      error = retryRes.error;
    }

    if (error) {
      console.warn('Full payload insert failed, falling back to core columns:', error.message);
      const includeSuit5 = !error.message?.includes('suit_5');
      const corePayload = records.map((b: Booking) => {
        const suit5Val = Number(b.suit_5) || 0;
        const row: Record<string, any> = {
          booking_date: b.booking_date,
          guest_name: b.guest_name,
          mobile_number: b.mobile_number,
          reference: b.reference,
          suit_1: b.suit_1,
          suit_2: b.suit_2,
          suit_3: b.suit_3,
          suit_4: b.suit_4,
          total_amount: b.total_amount,
          meal_type_status: b.meal_type_status,
          status: b.status || 'CONFIRMED',
          notes: mergeSuiteMetaInNotes(b.notes || '', suit5Val),
        };
        if (includeSuit5) row.suit_5 = suit5Val;
        return row;
      });
      let fallbackRes = await client.from('pogh_bookings').insert(corePayload);
      if (fallbackRes.error && fallbackRes.error.message?.includes('suit_5')) {
        const coreWithoutSuit5 = corePayload.map(({ suit_5: _s5, ...rest }) => rest);
        fallbackRes = await client.from('pogh_bookings').insert(coreWithoutSuit5);
      }
      if (fallbackRes.error) {
        return NextResponse.json({ success: false, error: fallbackRes.error.message }, { status: 500 });
      }
    }

    return NextResponse.json({
      success: true,
      message: 'Booking created successfully',
    });
  } catch (err: any) {
    console.error('POST /api/bookings error:', err);
    return NextResponse.json({ success: false, error: err.message || 'Internal server error' }, { status: 500 });
  }
}

// ─────────────────────────────────────────────────────────────
// PUT /api/bookings: Update existing booking (ADMIN & OPERATOR)
// ─────────────────────────────────────────────────────────────
export async function PUT(req: NextRequest) {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return NextResponse.json(
        { success: false, error: 'अनधिकृत प्रवेश (Unauthorized: Please log in)' },
        { status: 401 }
      );
    }

    if (user.role === 'officer') {
      return NextResponse.json(
        {
          success: false,
          error: 'निषेध: अधिकारी दृश्य केवल पठन (Read-Only) हेतु अधिकृत है (403 Forbidden)',
        },
        { status: 403 }
      );
    }

    let body: any;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ success: false, error: 'Invalid JSON request body' }, { status: 400 });
    }
    const { id, groupId, updatedData, applyToAll, syncDates } = body || {};
    const cleanGroupId = sanitizePostgrestValue(groupId);

    if (!id && !cleanGroupId) {
      return NextResponse.json({ success: false, error: 'Booking id or groupId is required' }, { status: 400 });
    }

    if (!isServiceRoleConfigured()) {
      return NextResponse.json(
        {
          success: false,
          error: 'सुरक्षा त्रुटि: सर्वर पर SUPABASE_SERVICE_ROLE_KEY (Private Key) सेट नहीं है। कृपया Vercel Environment Variables में SUPABASE_SERVICE_ROLE_KEY जोड़ें।',
        },
        { status: 500 }
      );
    }

    const client = getServerSupabaseClient();
    if (!client) {
      return NextResponse.json({ success: false, error: 'Database client not configured on server' }, { status: 500 });
    }

    // Fetch existing target row(s) for operator metadata locking & admin conflict exclusions
    let existingGroupRows: any[] = [];
    if (cleanGroupId) {
      const groupOrFilter = `group_id.eq.${cleanGroupId},notes.ilike.%"group_id":"${cleanGroupId}"%,notes.ilike.%"groupId":"${cleanGroupId}"%`;
      const { data: gData, error: gErr } = await client.from('pogh_bookings').select('*').or(groupOrFilter);
      if (gErr && gErr.message?.includes('group_id')) {
        const notesOnly = `notes.ilike.%"group_id":"${cleanGroupId}"%,notes.ilike.%"groupId":"${cleanGroupId}"%`;
        const { data: nData } = await client.from('pogh_bookings').select('*').or(notesOnly);
        existingGroupRows = nData || [];
      } else {
        existingGroupRows = gData || [];
      }
    }
    if (existingGroupRows.length === 0 && id) {
      const { data: singleData } = await client.from('pogh_bookings').select('*').eq('id', id);
      existingGroupRows = singleData || [];
    }

    const payload: Record<string, any> = { ...(updatedData || {}) };
    if (payload.suit_5 !== undefined && payload.notes !== undefined) {
      payload.notes = mergeSuiteMetaInNotes(payload.notes, Number(payload.suit_5) || 0);
    }

    // Operator RBAC: strict field whitelist + preserve immutable allocation/identity metadata
    if (user.role === 'operator') {
      const existingProto = existingGroupRows[0];
      const allowedOperatorKeys = new Set([
        'status',
        'total_amount',
        'food_amount',
        'expenditure',
        'payment_mode',
        'collected_by',
        'check_in_time',
        'check_out_time',
        'notes',
      ]);
      Object.keys(payload).forEach((k) => {
        if (!allowedOperatorKeys.has(k)) {
          delete payload[k];
        }
      });

      if (existingProto) {
        if (payload.notes !== undefined) {
          payload.notes = sanitizeOperatorNotesUpdate(existingProto.notes, payload.notes);
        }
        // When operator records an exempt GOVT/VIP ₹0 rent collection, reset suite rent columns cleanly to 1
        const meta = parseBookingMeta(payload.notes || existingProto.notes);
        const effRentMode = meta.rentPaymentMode || payload.payment_mode || meta.paymentMode;
        if (isExemptRentMode(effRentMode) && Number(payload.total_amount) === 0) {
          for (const s of SUITS) {
            const curVal = s.id === 'suit_5'
              ? (Number(existingProto.suit_5) > 0 ? Number(existingProto.suit_5) : (parseBookingMeta(existingProto.notes).suit5 || 0))
              : Number(existingProto[s.id] || 0);
            if (curVal > 0 && s.id !== 'suit_5') {
              payload[s.id] = 1;
            }
          }
        }
      }
    }

    // Admin conflict guard on room/date/time changes (skip when cancelling or checking out)
    const hasSyncDates = user.role === 'admin' && Array.isArray(syncDates) && syncDates.length > 0;
    const isAdminRoomOrDateEdit =
      user.role === 'admin' &&
      (payload.status || existingGroupRows[0]?.status) !== 'CANCELLED' &&
      (payload.status || existingGroupRows[0]?.status) !== 'CHECKED_OUT' &&
      (hasSyncDates ||
        payload.booking_date !== undefined ||
        payload.suit_1 !== undefined ||
        payload.suit_2 !== undefined ||
        payload.suit_3 !== undefined ||
        payload.suit_4 !== undefined ||
        payload.suit_5 !== undefined ||
        payload.check_in_time !== undefined ||
        payload.check_out_time !== undefined);

    if (isAdminRoomOrDateEdit) {
      const candidateDates: string[] = hasSyncDates
        ? Array.from(new Set(syncDates.map((d: string) => String(d).slice(0, 10)).filter(Boolean))).sort()
        : payload.booking_date
        ? [String(payload.booking_date).slice(0, 10)]
        : existingGroupRows.map((r: any) => String(r.booking_date || '').slice(0, 10)).filter(Boolean).sort();

      if (candidateDates.length > 0) {
        const excludeIds = new Set<string>(existingGroupRows.map((r: any) => r.id));
        if (id) excludeIds.add(id);

        const windowStart = shiftISODate(candidateDates[0], -30);
        const windowEnd = shiftISODate(candidateDates[candidateDates.length - 1], 1);
        const { data: activeRows } = await client
          .from('pogh_bookings')
          .select('*')
          .neq('status', 'CANCELLED')
          .gte('booking_date', windowStart)
          .lte('booking_date', windowEnd);

        const existingOthers = (activeRows || []).map((r: any) => ({
          ...r,
          suit_5: Number(r.suit_5) > 0 ? Number(r.suit_5) : parseBookingMeta(r.notes).suit5 || 0,
        })) as Booking[];

        const proto = existingGroupRows[0] || {};
        const targetIsHourly = (payload.booking_type || proto.booking_type) === 'HOURLY';
        const targetCin = payload.check_in_time ?? proto.check_in_time;
        const targetCout = payload.check_out_time ?? proto.check_out_time;

        for (const s of SUITS) {
          const newVal =
            payload[s.id] !== undefined
              ? Number(payload[s.id])
              : s.id === 'suit_5'
              ? Number(proto.suit_5 || parseBookingMeta(proto.notes).suit5 || 0)
              : Number(proto[s.id] || 0);
          if (newVal > 0) {
            const conflict = findConflictingBooking(
              existingOthers,
              s.id,
              candidateDates,
              excludeIds,
              targetCin,
              targetCout,
              targetIsHourly
            );
            if (conflict.isBooked && conflict.booking) {
              return NextResponse.json(
                {
                  success: false,
                  error: `${s.name} दिनांक ${conflict.conflictingDate} को ${conflict.booking.guest_name} के लिए पहले से आरक्षित है।`,
                },
                { status: 409 }
              );
            }
          }
        }
      }
    }

    // Resilient update helper: drops only missing DB column (e.g. suit_5) without throwing away unrelated fields
    const executeUpdate = async (queryFn: (p: Record<string, any>) => any, initialPayload: Record<string, any>) => {
      let currentPayload = { ...initialPayload };
      for (let attempt = 0; attempt < 4; attempt++) {
        const res = await queryFn(currentPayload);
        if (!res.error) return res;
        const msg = String(res.error.message || '');
        const colMatch = msg.match(/column\s+(?:['"]?pogh_bookings['"]?\.)?['"]?([a-zA-Z0-9_]+)['"]?\s+does not exist/i)
          || msg.match(/Could not find the ['"]?([a-zA-Z0-9_]+)['"]? column/i);
        if (colMatch && colMatch[1] && colMatch[1] in currentPayload) {
          delete currentPayload[colMatch[1]];
          continue;
        }
        return res;
      }
      return { error: new Error('Update exceeded schema fallback attempts'), data: null };
    };

    let error = null;

    if ((applyToAll && cleanGroupId) || (hasSyncDates && (cleanGroupId || id))) {
      delete payload.booking_date;

      // Handle stay date extension/reduction/shift while preserving existing row IDs where possible
      if (hasSyncDates && existingGroupRows.length > 0) {
        const sortedExisting = [...existingGroupRows].sort((a: any, b: any) =>
          String(a.booking_date || '').localeCompare(String(b.booking_date || ''))
        );
        const sortedTargetDates = Array.from(new Set(syncDates.map((d: string) => String(d).slice(0, 10)).filter(Boolean))).sort();
        const existingDateSet = new Set(sortedExisting.map((r: any) => r.booking_date));
        const targetDateSet = new Set(sortedTargetDates);

        const unusedRows = sortedExisting.filter((r: any) => !targetDateSet.has(r.booking_date));
        const datesNeedingRow = sortedTargetDates.filter((d: string) => !existingDateSet.has(d));

        // Reuse existing row IDs (in-place booking_date move) before deleting/inserting leftovers so FKs stay intact
        const pairCount = Math.min(unusedRows.length, datesNeedingRow.length);
        for (let i = 0; i < pairCount; i++) {
          const { error: moveErr } = await client
            .from('pogh_bookings')
            .update({ booking_date: datesNeedingRow[i] })
            .eq('id', unusedRows[i].id);
          if (moveErr) {
            return NextResponse.json(
              { success: false, error: `तिथि अद्यतन करने में त्रुटि: ${moveErr.message}` },
              { status: 500 }
            );
          }
        }

        const remainingDeleteIds = unusedRows.slice(pairCount).map((r: any) => r.id);
        if (remainingDeleteIds.length > 0) {
          const { error: delSyncErr } = await client.from('pogh_bookings').delete().in('id', remainingDeleteIds);
          if (delSyncErr) {
            return NextResponse.json(
              { success: false, error: `हटाई गई तिथियों को अपडेट करने में त्रुटि: ${delSyncErr.message}` },
              { status: 500 }
            );
          }
        }

        const remainingAddDates = datesNeedingRow.slice(pairCount);
        if (remainingAddDates.length > 0) {
          const proto = sortedExisting[0];
          const newRows = remainingAddDates.map((d: string) => {
            const copy = { ...proto, ...payload };
            delete copy.id;
            copy.booking_date = d;
            copy.created_at = new Date().toISOString();
            copy.updated_at = new Date().toISOString();
            return copy;
          });
          let syncRes = await client.from('pogh_bookings').insert(newRows);
          if (syncRes.error && syncRes.error.message?.includes('suit_5')) {
            const rowsWithoutSuit5 = newRows.map(({ suit_5: _s5, ...rest }) => rest);
            syncRes = await client.from('pogh_bookings').insert(rowsWithoutSuit5);
          }
          if (syncRes.error) {
            return NextResponse.json(
              { success: false, error: `अतिरिक्त तिथियाँ जोड़ने में त्रुटि: ${syncRes.error.message}` },
              { status: 500 }
            );
          }
        }
      }

      if (cleanGroupId && applyToAll) {
        const groupFilter = `group_id.eq.${cleanGroupId},notes.ilike.%"group_id":"${cleanGroupId}"%,notes.ilike.%"groupId":"${cleanGroupId}"%`;
        let res = await executeUpdate(
          (p) => client.from('pogh_bookings').update(p).or(groupFilter).select('id'),
          payload
        );
        if (res.error && String(res.error.message || '').includes('group_id')) {
          const notesOnly = `notes.ilike.%"group_id":"${cleanGroupId}"%,notes.ilike.%"groupId":"${cleanGroupId}"%`;
          res = await executeUpdate((p) => client.from('pogh_bookings').update(p).or(notesOnly).select('id'), payload);
        }
        if (!res.error && (!res.data || res.data.length === 0) && id) {
          res = await executeUpdate((p) => client.from('pogh_bookings').update(p).eq('id', id).select('id'), payload);
        }
        error = res.error;
      } else if (id) {
        const res = await executeUpdate((p) => client.from('pogh_bookings').update(p).eq('id', id), payload);
        error = res.error;
      }
    } else {
      if (!id) {
        return NextResponse.json(
          { success: false, error: 'Booking id is required when applyToAll is false' },
          { status: 400 }
        );
      }
      const res = await executeUpdate((p) => client.from('pogh_bookings').update(p).eq('id', id), payload);
      error = res.error;
    }

    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      message: 'Booking updated successfully',
    });
  } catch (err: any) {
    console.error('PUT /api/bookings error:', err);
    return NextResponse.json({ success: false, error: err.message || 'Internal server error' }, { status: 500 });
  }
}

// ─────────────────────────────────────────────────────────────
// DELETE /api/bookings: Delete booking (ADMIN ONLY)
// ─────────────────────────────────────────────────────────────
export async function DELETE(req: NextRequest) {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return NextResponse.json(
        { success: false, error: 'अनधिकृत प्रवेश (Unauthorized: Please log in)' },
        { status: 401 }
      );
    }

    if (user.role !== 'admin') {
      return NextResponse.json(
        {
          success: false,
          error: 'निषेध: केवल प्रशासनिक (Admin) नियंत्रण को रिकॉर्ड हटाने की अनुमति है (403 Forbidden)',
        },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');
    const groupId = searchParams.get('groupId');

    if (!id && !groupId) {
      return NextResponse.json({ success: false, error: 'id or groupId is required to delete' }, { status: 400 });
    }

    if (!isServiceRoleConfigured()) {
      return NextResponse.json(
        {
          success: false,
          error: 'सुरक्षा त्रुटि: सर्वर पर SUPABASE_SERVICE_ROLE_KEY (Private Key) सेट नहीं है। कृपया Vercel Environment Variables में SUPABASE_SERVICE_ROLE_KEY जोड़ें।',
        },
        { status: 500 }
      );
    }

    const client = getServerSupabaseClient();
    if (!client) {
      return NextResponse.json({ success: false, error: 'Database client not configured on server' }, { status: 500 });
    }

    let error = null;
    const cleanDeleteGroupId = sanitizePostgrestValue(groupId);

    if (cleanDeleteGroupId) {
      let res = await client
        .from('pogh_bookings')
        .delete()
        .or(`group_id.eq.${cleanDeleteGroupId},notes.ilike.%"group_id":"${cleanDeleteGroupId}"%,notes.ilike.%"groupId":"${cleanDeleteGroupId}"%`)
        .select('id');

      if (res.error && res.error.message.includes('group_id')) {
        res = await client
          .from('pogh_bookings')
          .delete()
          .or(`notes.ilike.%"group_id":"${cleanDeleteGroupId}"%,notes.ilike.%"groupId":"${cleanDeleteGroupId}"%`)
          .select('id');
      }

      if ((res.error || !res.data || res.data.length === 0) && id) {
        res = await client.from('pogh_bookings').delete().eq('id', id).select('id');
      }

      error = res.error;
    } else if (id) {
      const res = await client.from('pogh_bookings').delete().eq('id', id).select('id');
      error = res.error;
    }

    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      message: 'Booking deleted successfully',
    });
  } catch (err: any) {
    console.error('DELETE /api/bookings error:', err);
    return NextResponse.json({ success: false, error: err.message || 'Internal server error' }, { status: 500 });
  }
}
