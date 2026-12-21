import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/serverAuth';
import { getServerSupabaseClient, isServiceRoleConfigured } from '@/lib/supabaseServer';
import { Booking } from '@/lib/types';
import {
  extractGroupIdFromNotes,
  mergeSuiteMetaInNotes,
  parseBookingMeta,
  findConflictingBooking,
} from '@/lib/bookingUtils';
import { SUITS } from '@/lib/constants';

// ─────────────────────────────────────────────────────────────
// GET /api/bookings: Fetch all bookings (Authenticated users only)
// ─────────────────────────────────────────────────────────────
export async function GET(req: NextRequest) {
  try {
    const user = getAuthenticatedUser(req);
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
      return NextResponse.json(
        { success: false, error: error.message },
        { status: 500 }
      );
    }

    const hydrated = (data || []).map((b: any) => ({
      ...b,
      suit_5: Number(b.suit_5) > 0
        ? Number(b.suit_5)
        : (parseBookingMeta(b.notes).suit5 || 0),
    }));

    return NextResponse.json({
      success: true,
      bookings: hydrated,
    });
  } catch (err: any) {
    console.error('GET /api/bookings error:', err);
    return NextResponse.json(
      { success: false, error: err.message || 'Internal server error' },
      { status: 500 }
    );
  }
}

// ─────────────────────────────────────────────────────────────
// POST /api/bookings: Create new booking (ADMIN ONLY)
// ─────────────────────────────────────────────────────────────
export async function POST(req: NextRequest) {
  try {
    const user = getAuthenticatedUser(req);
    if (!user) {
      return NextResponse.json(
        { success: false, error: 'अनधिकृत प्रवेश (Unauthorized: Please log in)' },
        { status: 401 }
      );
    }

    // Role Enforcement: Only Admin can create bookings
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
      return NextResponse.json(
        { success: false, error: 'Invalid JSON request body' },
        { status: 400 }
      );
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
      return NextResponse.json(
        { success: false, error: 'Database client not configured on server' },
        { status: 500 }
      );
    }

    // Server-side room conflict verification to prevent concurrent double-booking
    const stayDatesToCheck: string[] = Array.from(
      new Set((records as Booking[]).map((b) => b.booking_date).filter((d): d is string => Boolean(d)))
    );
    if (stayDatesToCheck.length > 0) {
      const { data: existingRows } = await client
        .from('pogh_bookings')
        .select('*')
        .in('booking_date', stayDatesToCheck);

      const existingBookings = (existingRows || []).map((r: any) => ({
        ...r,
        suit_5: Number(r.suit_5) > 0 ? Number(r.suit_5) : (parseBookingMeta(r.notes).suit5 || 0),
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

    // Prepare full schema payload (keeping suit_5 synced in notes meta for DBs pending migration)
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
      console.warn('suit_5 column not present in DB yet, retrying insert with notes metadata fallback');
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
        if (includeSuit5) {
          row.suit_5 = suit5Val;
        }
        return row;
      });
      let fallbackRes = await client.from('pogh_bookings').insert(corePayload);
      if (fallbackRes.error && fallbackRes.error.message?.includes('suit_5')) {
        const coreWithoutSuit5 = corePayload.map(({ suit_5: _s5, ...rest }) => rest);
        fallbackRes = await client.from('pogh_bookings').insert(coreWithoutSuit5);
      }
      if (fallbackRes.error) {
        return NextResponse.json(
          { success: false, error: fallbackRes.error.message },
          { status: 500 }
        );
      }
    }

    return NextResponse.json({
      success: true,
      message: 'Booking created successfully',
    });
  } catch (err: any) {
    console.error('POST /api/bookings error:', err);
    return NextResponse.json(
      { success: false, error: err.message || 'Internal server error' },
      { status: 500 }
    );
  }
}

// ─────────────────────────────────────────────────────────────
// PUT /api/bookings: Update existing booking (ADMIN & OPERATOR)
// ─────────────────────────────────────────────────────────────
export async function PUT(req: NextRequest) {
  try {
    const user = getAuthenticatedUser(req);
    if (!user) {
      return NextResponse.json(
        { success: false, error: 'अनधिकृत प्रवेश (Unauthorized: Please log in)' },
        { status: 401 }
      );
    }

    // Role Enforcement: Officers are strictly read-only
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
      return NextResponse.json(
        { success: false, error: 'Invalid JSON request body' },
        { status: 400 }
      );
    }
    const { id, groupId, updatedData, applyToAll, syncDates } = body || {};
    const cleanGroupId = groupId ? String(groupId).replace(/[,()"\\]/g, '').trim() : '';

    if (!id && !cleanGroupId) {
      return NextResponse.json(
        { success: false, error: 'Booking id or groupId is required' },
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
      return NextResponse.json(
        { success: false, error: 'Database client not configured on server' },
        { status: 500 }
      );
    }

    // Safe payload sanitization
    const payload: Record<string, any> = { ...updatedData };
    if (payload.suit_5 !== undefined && payload.notes !== undefined) {
      payload.notes = mergeSuiteMetaInNotes(payload.notes, Number(payload.suit_5) || 0);
    }

    // If Operator is updating: allow only status, billing/collection fields, and remarks
    // Operator is not allowed to change room allocation, dates, or guest identity
    if (user.role === 'operator') {
      delete payload.guest_name;
      delete payload.mobile_number;
      delete payload.reference;
      delete payload.suit_1;
      delete payload.suit_2;
      delete payload.suit_3;
      delete payload.suit_4;
      delete payload.suit_5;
      delete payload.booking_date;
      delete payload.group_id;
      delete payload.dispatch_no;
      delete payload.is_maintenance;
      delete payload.booking_type;
      delete payload.stay_hours;
      delete payload.hourly_rate;
    }

    let error = null;
    const hasSyncDates = user.role === 'admin' && Array.isArray(syncDates) && syncDates.length > 0;

    if ((applyToAll && cleanGroupId) || (hasSyncDates && (cleanGroupId || id))) {
      // For multi-record group or stay-range sync updates, do not overwrite booking_date across all days
      delete payload.booking_date;

      // Handle stay date extension or reduction (Admin only)
      if (hasSyncDates) {
        let existingRows: any[] = [];
        let fetchSyncError: any = null;

        if (cleanGroupId) {
          const groupOrFilter = `group_id.eq.${cleanGroupId},notes.ilike.%"group_id":"${cleanGroupId}"%,notes.ilike.%"groupId":"${cleanGroupId}"%`;
          const { data, error: gErr } = await client
            .from('pogh_bookings')
            .select('*')
            .or(groupOrFilter);
          if (gErr && gErr.message?.includes('group_id')) {
            const notesOnly = `notes.ilike.%"group_id":"${cleanGroupId}"%,notes.ilike.%"groupId":"${cleanGroupId}"%`;
            const { data: nData, error: nErr } = await client.from('pogh_bookings').select('*').or(notesOnly);
            existingRows = nData || [];
            fetchSyncError = nErr;
          } else {
            existingRows = data || [];
            fetchSyncError = gErr;
          }
        }

        if (existingRows.length === 0 && id) {
          const { data: singleData, error: singleErr } = await client
            .from('pogh_bookings')
            .select('*')
            .eq('id', id);
          existingRows = singleData || [];
          fetchSyncError = singleErr;
        }

        if (fetchSyncError) {
          return NextResponse.json(
            { success: false, error: `तिथि सिंक्रोनाइज़ करने में त्रुटि: ${fetchSyncError.message}` },
            { status: 500 }
          );
        }

        if (existingRows.length > 0) {
          const currentDates = existingRows.map((r: any) => r.booking_date);
          const datesToAdd = syncDates.filter((d: string) => !currentDates.includes(d));
          const datesToDelete = currentDates.filter((d: string) => !syncDates.includes(d));

          // Delete rows for dates no longer in stay range (only by matched existing row IDs)
          if (datesToDelete.length > 0) {
            const idsToDelete = existingRows
              .filter((r: any) => datesToDelete.includes(r.booking_date))
              .map((r: any) => r.id);
            if (idsToDelete.length > 0) {
              const { error: delSyncErr } = await client.from('pogh_bookings').delete().in('id', idsToDelete);
              if (delSyncErr) {
                return NextResponse.json(
                  { success: false, error: `हटाई गई तिथियों को अपडेट करने में त्रुटि: ${delSyncErr.message}` },
                  { status: 500 }
                );
              }
            }
          }

          // Insert newly added days for extended stay
          if (datesToAdd.length > 0) {
            const proto = existingRows[0];
            const newRows = datesToAdd.map((d: string) => {
              const copy = { ...proto, ...payload };
              delete copy.id; // DB auto-generates id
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
      }

      if (cleanGroupId) {
        // 1. Try full payload with both group_id and notes filters
        let activePayload: Record<string, any> = payload;
        const groupFilter = `group_id.eq.${cleanGroupId},notes.ilike.%"group_id":"${cleanGroupId}"%,notes.ilike.%"groupId":"${cleanGroupId}"%`;
        let res = await client
          .from('pogh_bookings')
          .update(activePayload)
          .or(groupFilter)
          .select('id');

        if (res.error && res.error.message?.includes('suit_5')) {
          const { suit_5: _s5, ...withoutSuit5 } = activePayload;
          activePayload = withoutSuit5;
          res = await client
            .from('pogh_bookings')
            .update(activePayload)
            .or(groupFilter)
            .select('id');
        }

        if (!res.error && (!res.data || res.data.length === 0) && id) {
          res = await client.from('pogh_bookings').update(activePayload).eq('id', id).select('id');
        }

        if (res.error) {
          console.warn('Full update failed, attempting resilient fallback:', res.error.message);
          const isGroupIdMissing = res.error.message.includes('group_id');
          const filterStr = isGroupIdMissing
            ? `notes.ilike.%"group_id":"${cleanGroupId}"%,notes.ilike.%"groupId":"${cleanGroupId}"%`
            : groupFilter;

          const corePayload: Record<string, any> = {
            total_amount: activePayload.total_amount,
            status: activePayload.status,
            notes: activePayload.notes,
            suit_1: activePayload.suit_1,
            suit_2: activePayload.suit_2,
            suit_3: activePayload.suit_3,
            suit_4: activePayload.suit_4,
          };
          if ('suit_5' in activePayload) {
            corePayload.suit_5 = activePayload.suit_5;
          }

          if (isGroupIdMissing) {
            res = await client.from('pogh_bookings').update(activePayload).or(filterStr).select('id');
            if (res.error && res.error.message?.includes('suit_5')) {
              const { suit_5: _s5, ...withoutSuit5 } = activePayload;
              activePayload = withoutSuit5;
              delete corePayload.suit_5;
              res = await client.from('pogh_bookings').update(activePayload).or(filterStr).select('id');
            }
          }

          if (res.error) {
            res = await client
              .from('pogh_bookings')
              .update(corePayload)
              .or(filterStr)
              .select('id');
            if (res.error && res.error.message?.includes('suit_5')) {
              delete corePayload.suit_5;
              res = await client.from('pogh_bookings').update(corePayload).or(filterStr).select('id');
            }
          }

          if ((res.error || !res.data || res.data.length === 0) && id) {
            res = await client.from('pogh_bookings').update(corePayload).eq('id', id).select('id');
          }
        }
        error = res.error;
      } else if (id) {
        let activePayload: Record<string, any> = payload;
        let res = await client.from('pogh_bookings').update(activePayload).eq('id', id);
        if (res.error && res.error.message?.includes('suit_5')) {
          const { suit_5: _s5, ...withoutSuit5 } = activePayload;
          activePayload = withoutSuit5;
          res = await client.from('pogh_bookings').update(activePayload).eq('id', id);
        }
        error = res.error;
      }
    } else {
      if (!id) {
        return NextResponse.json(
          { success: false, error: 'Booking id is required when applyToAll is false' },
          { status: 400 }
        );
      }
      let activePayload: Record<string, any> = payload;
      let res = await client
        .from('pogh_bookings')
        .update(activePayload)
        .eq('id', id);

      if (res.error && res.error.message?.includes('suit_5')) {
        const { suit_5: _s5, ...withoutSuit5 } = activePayload;
        activePayload = withoutSuit5;
        res = await client.from('pogh_bookings').update(activePayload).eq('id', id);
      }

      if (res.error) {
        console.warn('Full update failed, falling back to core columns:', res.error.message);
        const corePayload: Record<string, any> = {
          total_amount: activePayload.total_amount,
          status: activePayload.status,
          notes: activePayload.notes,
          suit_1: activePayload.suit_1,
          suit_2: activePayload.suit_2,
          suit_3: activePayload.suit_3,
          suit_4: activePayload.suit_4,
        };
        if ('suit_5' in activePayload) {
          corePayload.suit_5 = activePayload.suit_5;
        }
        if (activePayload.booking_date) {
          corePayload.booking_date = activePayload.booking_date;
        }
        res = await client.from('pogh_bookings').update(corePayload).eq('id', id);
        if (res.error && res.error.message?.includes('suit_5')) {
          delete corePayload.suit_5;
          res = await client.from('pogh_bookings').update(corePayload).eq('id', id);
        }
      }
      error = res.error;
    }

    if (error) {
      return NextResponse.json(
        { success: false, error: error.message },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      message: 'Booking updated successfully',
    });
  } catch (err: any) {
    console.error('PUT /api/bookings error:', err);
    return NextResponse.json(
      { success: false, error: err.message || 'Internal server error' },
      { status: 500 }
    );
  }
}

// ─────────────────────────────────────────────────────────────
// DELETE /api/bookings: Delete booking (ADMIN ONLY)
// ─────────────────────────────────────────────────────────────
export async function DELETE(req: NextRequest) {
  try {
    const user = getAuthenticatedUser(req);
    if (!user) {
      return NextResponse.json(
        { success: false, error: 'अनधिकृत प्रवेश (Unauthorized: Please log in)' },
        { status: 401 }
      );
    }

    // Role Enforcement: Only Admin can delete bookings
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
      return NextResponse.json(
        { success: false, error: 'id or groupId is required to delete' },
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
      return NextResponse.json(
        { success: false, error: 'Database client not configured on server' },
        { status: 500 }
      );
    }

    let error = null;

    const cleanDeleteGroupId = groupId ? String(groupId).replace(/[,()"\\]/g, '').trim() : '';

    if (cleanDeleteGroupId) {
      let res = await client
        .from('pogh_bookings')
        .delete()
        .or(`group_id.eq.${cleanDeleteGroupId},notes.ilike.%"group_id":"${cleanDeleteGroupId}"%,notes.ilike.%"groupId":"${cleanDeleteGroupId}"%`)
        .select('id');

      if (res.error && res.error.message.includes('group_id')) {
        console.warn('DELETE by group_id failed, falling back to notes filter:', res.error.message);
        res = await client
          .from('pogh_bookings')
          .delete()
          .or(`notes.ilike.%"group_id":"${cleanDeleteGroupId}"%,notes.ilike.%"groupId":"${cleanDeleteGroupId}"%`)
          .select('id');
      }

      // If synthetic fallback group_id (e.g. POGH-xxxx) matched 0 rows, delete cleanly by exact primary ID
      if ((res.error || !res.data || res.data.length === 0) && id) {
        res = await client.from('pogh_bookings').delete().eq('id', id).select('id');
      }

      error = res.error;
    } else if (id) {
      const res = await client.from('pogh_bookings').delete().eq('id', id).select('id');
      error = res.error;
    }

    if (error) {
      return NextResponse.json(
        { success: false, error: error.message },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      message: 'Booking deleted successfully',
    });
  } catch (err: any) {
    console.error('DELETE /api/bookings error:', err);
    return NextResponse.json(
      { success: false, error: err.message || 'Internal server error' },
      { status: 500 }
    );
  }
}
