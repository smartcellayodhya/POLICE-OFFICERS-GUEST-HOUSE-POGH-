import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser, checkRateLimit, getClientIp } from '@/lib/serverAuth';
import { getServerSupabaseClient, isServiceRoleConfigured } from '@/lib/supabaseServer';
import { Booking } from '@/lib/types';
import { getStayDates, shiftISODate } from '@/lib/dateUtils';
import {
  generateBookingRef,
  generateDispatchNumber,
  encodeNotesWithMeta,
  findConflictingBooking,
  parseBookingMeta,
  calculateStayHours,
} from '@/lib/bookingUtils';
import { generateRequestNumber } from '@/lib/requestUtils';
import { SUITS } from '@/lib/constants';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const VALID_SUIT_IDS = new Set<string>(SUITS.map((s) => s.id));

// ─────────────────────────────────────────────────────────────
// GET /api/booking-requests:
// 1. If ?track=... -> Public tracking query (Exact match + Rate Limited)
// 2. Otherwise -> Authenticated Admin / Operator list of all requests
// ─────────────────────────────────────────────────────────────
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const trackQuery = searchParams.get('track');

    const client = getServerSupabaseClient();
    if (!client) {
      return NextResponse.json(
        { success: false, error: 'Database client not configured on server', requests: [] },
        { status: 200 }
      );
    }

    if (trackQuery) {
      const ip = getClientIp(req);
      const rateCheck = checkRateLimit(`track:${ip}`, 30, 60 * 1000);
      if (!rateCheck.allowed) {
        return NextResponse.json(
          {
            success: false,
            error: `अत्यधिक खोज प्रयास। कृपया ${rateCheck.retryAfterSec} सेकंड बाद पुनः प्रयास करें।`,
            requests: [],
          },
          { status: 429 }
        );
      }

      const clean = trackQuery.trim();
      const cleanMobile = clean.replace(/\D/g, '');
      const normalizedMobile = cleanMobile.length >= 10 ? cleanMobile.slice(-10) : '';
      const isMobileQuery =
        normalizedMobile.length === 10 && clean.length >= 10 && /^[\d+\-\s()]+$/.test(clean);

      const isValidReqCode = /^POGH-REQ-\d{6}-\d{3,6}$/i.test(clean);

      if (!isMobileQuery && !isValidReqCode) {
        return NextResponse.json(
          {
            success: false,
            error: 'कृपया सही 10-अंकों का मोबाइल नंबर या पूर्ण Request ID (उदा० POGH-REQ-202612-1234) दर्ज करें।',
            requests: [],
          },
          { status: 400 }
        );
      }

      let queryBuilder = client
        .from('pogh_booking_requests')
        .select(
          'id, request_number, guest_name, designation, department, mobile_number, reference, purpose, check_in_date, check_out_date, check_in_time, check_out_time, stay_type, number_of_guests, status, approved_suits, approved_booking_id, rejection_reason, action_at, created_at, updated_at'
        );

      if (isMobileQuery) {
        queryBuilder = queryBuilder.eq('mobile_number', normalizedMobile);
      } else {
        // Exact match only (prevents ILIKE wildcard enumeration via % or _)
        queryBuilder = queryBuilder.eq('request_number', clean.toUpperCase());
      }

      const { data, error } = await queryBuilder.order('created_at', { ascending: false }).limit(10);

      if (error) {
        console.error('Error tracking request:', error);
        return NextResponse.json({ success: false, error: error.message }, { status: 500 });
      }

      return NextResponse.json({
        success: true,
        requests: data || [],
      });
    }

    // Authenticated Admin / Operator Query
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return NextResponse.json(
        { success: false, error: 'अनधिकृत प्रवेश (Unauthorized: Please log in)' },
        { status: 401 }
      );
    }

    const { data, error } = await client
      .from('pogh_booking_requests')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) {
      console.error('Error fetching booking requests:', error);
      if (error.code === 'PGRST205' || error.message?.includes('schema cache')) {
        return NextResponse.json({
          success: true,
          requests: [],
          warning: 'pogh_booking_requests table not yet created in Supabase. Run RUN_IN_SUPABASE.sql to migrate.',
        });
      }
      return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      requests: data || [],
    });
  } catch (err: any) {
    console.error('GET /api/booking-requests error:', err);
    return NextResponse.json({ success: false, error: err.message || 'Internal server error' }, { status: 500 });
  }
}

// ─────────────────────────────────────────────────────────────
// POST /api/booking-requests: Submit a new booking request (PUBLIC)
// ─────────────────────────────────────────────────────────────
export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rateCheck = checkRateLimit(`req_post:${ip}`, 10, 5 * 60 * 1000);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        {
          success: false,
          error: `अत्यधिक अनुरोध। कृपया ${rateCheck.retryAfterSec} सेकंड बाद पुनः प्रयास करें।`,
        },
        { status: 429 }
      );
    }

    let body: any;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ success: false, error: 'अमान्य JSON डेटा (Invalid JSON body)' }, { status: 400 });
    }

    const {
      guest_name,
      designation,
      department,
      mobile_number,
      email,
      id_proof_type,
      id_proof_number,
      reference = 'SSP SIR',
      purpose,
      check_in_date,
      check_out_date,
      check_in_time = '12:00 PM',
      check_out_time = '12:00 PM',
      stay_type = 'STANDARD',
      number_of_guests = 1,
      notes = '',
    } = body || {};

    if (!guest_name || !mobile_number || !check_in_date || !check_out_date || !reference) {
      return NextResponse.json(
        { success: false, error: 'कृपया नाम, मोबाइल नंबर, आगमन/प्रस्थान तिथि एवं संदर्भ अवश्य दर्ज करें।' },
        { status: 400 }
      );
    }

    if (!ISO_DATE_RE.test(String(check_in_date)) || !ISO_DATE_RE.test(String(check_out_date))) {
      return NextResponse.json(
        { success: false, error: 'कृपया मान्य YYYY-MM-DD तिथि प्रारूप चुनें।' },
        { status: 400 }
      );
    }

    const cleanMobile = String(mobile_number).replace(/\D/g, '');
    if (cleanMobile.length < 10) {
      return NextResponse.json(
        { success: false, error: 'अमान्य मोबाइल नंबर। कृपया 10 अंकों का सक्रिय नंबर दर्ज करें।' },
        { status: 400 }
      );
    }

    if (String(check_out_date) < String(check_in_date)) {
      return NextResponse.json(
        { success: false, error: 'प्रस्थान तिथि (Check-out Date) आगमन तिथि से पूर्व नहीं हो सकती।' },
        { status: 400 }
      );
    }

    const client = getServerSupabaseClient();
    if (!client) {
      return NextResponse.json(
        { success: false, error: 'डेटाबेस सर्वर उपलब्ध नहीं है। कृपया एडमिन से संपर्क करें।' },
        { status: 503 }
      );
    }

    const reqNumber = generateRequestNumber();
    const requestPayload = {
      request_number: reqNumber,
      guest_name: String(guest_name).trim().slice(0, 120),
      designation: designation ? String(designation).trim().slice(0, 120) : null,
      department: department ? String(department).trim().slice(0, 120) : null,
      mobile_number: cleanMobile.slice(-10),
      email: email ? String(email).trim().slice(0, 120) : null,
      id_proof_type: id_proof_type ? String(id_proof_type).slice(0, 40) : null,
      id_proof_number: id_proof_number ? String(id_proof_number).trim().slice(0, 60) : null,
      reference: String(reference || 'SSP SIR').trim().slice(0, 120),
      purpose: purpose ? String(purpose).trim().slice(0, 200) : null,
      check_in_date: String(check_in_date),
      check_out_date: String(check_out_date),
      check_in_time: String(check_in_time || '12:00 PM').trim().slice(0, 24),
      check_out_time: String(check_out_time || '12:00 PM').trim().slice(0, 24),
      stay_type: stay_type === 'HOURLY' ? 'HOURLY' : 'STANDARD',
      requested_suits: [],
      number_of_guests: Math.min(20, Math.max(1, Number(number_of_guests) || 1)),
      status: 'PENDING',
      notes: notes ? String(notes).trim().slice(0, 500) : null,
    };

    const { data, error } = await client
      .from('pogh_booking_requests')
      .insert([requestPayload])
      .select()
      .single();

    if (error) {
      console.error('Failed to insert booking request into Supabase:', error);
      const isTableMissing = error.code === 'PGRST205' || error.message?.includes('schema cache');
      return NextResponse.json(
        {
          success: false,
          error: isTableMissing
            ? 'डेटाबेस में pogh_booking_requests टेबल अनुपलब्ध है। कृपया Supabase SQL Editor में RUN_IN_SUPABASE.sql रन करें।'
            : `डेटाबेस में सेव करने में त्रुटि: ${error.message}`,
        },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      request_number: reqNumber,
      request: data,
    });
  } catch (err: any) {
    console.error('POST /api/booking-requests error:', err);
    return NextResponse.json({ success: false, error: err.message || 'Internal server error' }, { status: 500 });
  }
}

// ─────────────────────────────────────────────────────────────
// PUT /api/booking-requests: APPROVE or REJECT (ADMIN & OPERATOR)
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

    if (user.role !== 'admin' && user.role !== 'operator') {
      return NextResponse.json(
        {
          success: false,
          error: 'निषेध: केवल प्रशासनिक (Admin) या ऑपरेटर को अनुरोध स्वीकृत या अस्वीकृत करने की अनुमति है।',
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
    const { action, requestId } = body || {};

    if (!requestId || !action) {
      return NextResponse.json({ success: false, error: 'requestId and action are required' }, { status: 400 });
    }

    if (!isServiceRoleConfigured()) {
      return NextResponse.json({ success: false, error: 'सर्वर पर SUPABASE_SERVICE_ROLE_KEY कॉन्फ़िगर नहीं है।' }, { status: 500 });
    }

    const client = getServerSupabaseClient();
    if (!client) {
      return NextResponse.json({ success: false, error: 'Database client not configured on server' }, { status: 500 });
    }

    // ACTION: REJECT
    if (action === 'REJECT') {
      const { rejectionReason = 'कमरे अनुपलब्ध हैं' } = body;
      const { data: existingReq, error: fetchErr } = await client
        .from('pogh_booking_requests')
        .select('id, status')
        .eq('id', requestId)
        .maybeSingle();

      if (fetchErr || !existingReq) {
        return NextResponse.json({ success: false, error: 'अनुरोध रिकॉर्ड नहीं मिला।' }, { status: 404 });
      }
      if (existingReq.status === 'APPROVED') {
        return NextResponse.json(
          { success: false, error: 'स्वीकृत हो चुके अनुरोध को यहाँ से अस्वीकार नहीं किया जा सकता। कृपया बुकिंग पंजिका से निरस्त करें।' },
          { status: 400 }
        );
      }

      const { error } = await client
        .from('pogh_booking_requests')
        .update({
          status: 'REJECTED',
          rejection_reason: rejectionReason,
          action_by: user.displayName || user.username,
          action_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', requestId)
        .neq('status', 'APPROVED');

      if (error) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 });
      }

      return NextResponse.json({
        success: true,
        message: 'अनुरोध सफलतापूर्वक अस्वीकृत कर दिया गया।',
      });
    }

    // ACTION: APPROVE
    if (action === 'APPROVE') {
      const rawSuits = Array.isArray(body.assignedSuits) ? body.assignedSuits : [];
      const assignedSuits: string[] = Array.from(
        new Set<string>(rawSuits.filter((s: any) => typeof s === 'string' && VALID_SUIT_IDS.has(s)))
      );

      if (assignedSuits.length === 0) {
        return NextResponse.json(
          { success: false, error: 'कृपया कम से कम एक मान्य कमरा (Suite 1-5) आवंटित करें।' },
          { status: 400 }
        );
      }

      const {
        suitRates = {},
        reference,
        dispatchNo,
        mealStatus = 'PAID',
        notes = '',
      } = body;

      const { data: request, error: reqFetchErr } = await client
        .from('pogh_booking_requests')
        .select('*')
        .eq('id', requestId)
        .single();

      if (reqFetchErr || !request) {
        return NextResponse.json({ success: false, error: 'अनुरोध रिकॉर्ड नहीं मिला।' }, { status: 404 });
      }

      if (request.status === 'APPROVED') {
        return NextResponse.json({ success: false, error: 'यह अनुरोध पहले ही स्वीकृत किया जा चुका है।' }, { status: 409 });
      }

      if (request.status === 'REJECTED') {
        return NextResponse.json({ success: false, error: 'अस्वीकृत अनुरोध को सीधे स्वीकृत नहीं किया जा सकता।' }, { status: 400 });
      }

      const checkInDate = request.check_in_date;
      const checkOutDate = request.check_out_date;
      const isHourlyReq = request.stay_type === 'HOURLY';
      const stayDates = isHourlyReq ? [checkInDate] : getStayDates(checkInDate, checkOutDate);

      // Extract requested hours from payload or request.notes fallback before defaulting to time diff
      const notesHourMatch = String(request.notes || '').match(/(\d+(?:\.\d+)?)\s*(?:घंटे|hrs?|hours?)/i);
      const parsedReqHours = notesHourMatch ? Number(notesHourMatch[1]) : 0;
      let stayHoursVal: number | undefined;
      if (isHourlyReq) {
        const calcHrs =
          request.check_in_time && request.check_out_time && request.check_in_time.trim() !== request.check_out_time.trim()
            ? calculateStayHours(request.check_in_time, request.check_out_time)
            : 0;
        stayHoursVal = Number(body.stayHours) || parsedReqHours || calcHrs || 4;
      }
      const hourlyRateVal = isHourlyReq && Number(body.hourlyRate) > 0 ? Number(body.hourlyRate) : undefined;

      // Conflict validation across widened date window
      const windowStart = shiftISODate(stayDates[0], -30);
      const windowEnd = shiftISODate(stayDates[stayDates.length - 1], 1);
      const { data: activeDayRows } = await client
        .from('pogh_bookings')
        .select('*')
        .neq('status', 'CANCELLED')
        .gte('booking_date', windowStart)
        .lte('booking_date', windowEnd);

      const existingOnDates = (activeDayRows || []).map((r: any) => ({
        ...r,
        suit_5: Number(r.suit_5) > 0 ? Number(r.suit_5) : parseBookingMeta(r.notes).suit5 || 0,
      })) as Booking[];

      for (const sId of assignedSuits) {
        const conflict = findConflictingBooking(
          existingOnDates,
          sId,
          stayDates,
          undefined,
          request.check_in_time,
          request.check_out_time,
          isHourlyReq
        );
        if (conflict.isBooked && conflict.booking) {
          const sName = SUITS.find((s) => s.id === sId)?.name || sId;
          return NextResponse.json(
            {
              success: false,
              error: `${sName} दिनांक ${conflict.conflictingDate} को ${conflict.booking.guest_name} के लिए पहले से आरक्षित है।`,
            },
            { status: 409 }
          );
        }
      }

      // Atomic conditional claim on PENDING status so concurrent approvals cannot create duplicates
      const { data: claimedReq, error: claimErr } = await client
        .from('pogh_booking_requests')
        .update({
          status: 'APPROVED',
          approved_suits: assignedSuits,
          action_by: user.displayName || user.username,
          action_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', requestId)
        .eq('status', 'PENDING')
        .select('id')
        .maybeSingle();

      if (claimErr || !claimedReq) {
        return NextResponse.json(
          { success: false, error: 'यह अनुरोध पहले ही किसी अन्य ऑपरेटर द्वारा प्रोसेस किया जा चुका है।' },
          { status: 409 }
        );
      }

      // Fetch recent bookings ordered chronologically so sequential numbers never wrap around UUID sorting
      const { data: dbBookings } = await client
        .from('pogh_bookings')
        .select('group_id, dispatch_no, notes')
        .order('created_at', { ascending: false })
        .limit(2000);

      const existingForRefs = (dbBookings || []) as Booking[];
      const groupId = generateBookingRef(existingForRefs);
      const finalDispatchNo = dispatchNo || generateDispatchNumber(existingForRefs);
      const guestReference = reference || request.reference || 'SSP SIR';

      const suit1Rate = assignedSuits.includes('suit_1') ? Math.max(0, Number(suitRates['suit_1'] ?? 800)) : 0;
      const suit2Rate = assignedSuits.includes('suit_2') ? Math.max(0, Number(suitRates['suit_2'] ?? 800)) : 0;
      const suit3Rate = assignedSuits.includes('suit_3') ? Math.max(0, Number(suitRates['suit_3'] ?? 800)) : 0;
      const suit4Rate = assignedSuits.includes('suit_4') ? Math.max(0, Number(suitRates['suit_4'] ?? 1200)) : 0;
      const suit5Rate = assignedSuits.includes('suit_5') ? Math.max(0, Number(suitRates['suit_5'] ?? 800)) : 0;

      const suit1Amt = assignedSuits.includes('suit_1') ? Math.max(1, suit1Rate) : 0;
      const suit2Amt = assignedSuits.includes('suit_2') ? Math.max(1, suit2Rate) : 0;
      const suit3Amt = assignedSuits.includes('suit_3') ? Math.max(1, suit3Rate) : 0;
      const suit4Amt = assignedSuits.includes('suit_4') ? Math.max(1, suit4Rate) : 0;
      const suit5Amt = assignedSuits.includes('suit_5') ? Math.max(1, suit5Rate) : 0;
      const perDayTotal = suit1Rate + suit2Rate + suit3Rate + suit4Rate + suit5Rate;

      const activeSuitRates = [
        assignedSuits.includes('suit_1') ? suit1Rate : null,
        assignedSuits.includes('suit_2') ? suit2Rate : null,
        assignedSuits.includes('suit_3') ? suit3Rate : null,
        assignedSuits.includes('suit_4') ? suit4Rate : null,
        assignedSuits.includes('suit_5') ? suit5Rate : null,
      ].filter((r): r is number => r !== null);
      const uniqueActiveRates = new Set(activeSuitRates);
      const uniformRoomRate = uniqueActiveRates.size === 1 ? activeSuitRates[0] : undefined;

      const encodedNotes = encodeNotesWithMeta(
        `${notes ? notes + ' | ' : ''}Approved from Request: ${request.request_number}${request.designation ? ` (${request.designation})` : ''}`,
        groupId,
        finalDispatchNo,
        checkInDate,
        checkOutDate,
        uniformRoomRate,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        request.stay_type,
        stayHoursVal,
        hourlyRateVal,
        request.check_in_time || '12:00 PM',
        request.check_out_time || '12:00 PM',
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        suit5Amt
      );

      const bookingRecords: Partial<Booking>[] = stayDates.map((dStr) => ({
        group_id: groupId,
        dispatch_no: finalDispatchNo,
        booking_date: dStr,
        guest_name: request.guest_name,
        mobile_number: request.mobile_number,
        reference: guestReference,
        suit_1: suit1Amt,
        suit_2: suit2Amt,
        suit_3: suit3Amt,
        suit_4: suit4Amt,
        suit_5: suit5Amt,
        total_amount: perDayTotal,
        meal_type_status: mealStatus,
        status: 'CONFIRMED',
        check_in_time: request.check_in_time || '12:00 PM',
        check_out_time: request.check_out_time || '12:00 PM',
        booking_type: request.stay_type || 'STANDARD',
        stay_hours: stayHoursVal,
        hourly_rate: hourlyRateVal,
        notes: encodedNotes,
      }));

      let { data: insertedBookings, error: bookingInsertErr } = await client
        .from('pogh_bookings')
        .insert(bookingRecords)
        .select();

      if (bookingInsertErr && bookingInsertErr.message?.includes('suit_5')) {
        const recordsWithoutSuit5 = bookingRecords.map(({ suit_5: _s5, ...rest }) => rest);
        const retryRes = await client.from('pogh_bookings').insert(recordsWithoutSuit5).select();
        insertedBookings = retryRes.data;
        bookingInsertErr = retryRes.error;
      }

      if (bookingInsertErr) {
        // Revert atomic claim if booking creation failed
        await client
          .from('pogh_booking_requests')
          .update({ status: 'PENDING', approved_suits: null, action_by: null, action_at: null })
          .eq('id', requestId);
        return NextResponse.json(
          { success: false, error: `बुकिंग रिकॉर्ड बनाने में त्रुटि: ${bookingInsertErr.message}` },
          { status: 500 }
        );
      }

      const primaryBookingId = insertedBookings && insertedBookings[0] ? insertedBookings[0].id : null;
      if (primaryBookingId) {
        await client
          .from('pogh_booking_requests')
          .update({ approved_booking_id: primaryBookingId, updated_at: new Date().toISOString() })
          .eq('id', requestId);
      }

      return NextResponse.json({
        success: true,
        message: 'अनुरोध स्वीकृत कर आधिकारिक बुकिंग सफलतापूर्वक दर्ज कर दी गई है।',
        approvedBooking: insertedBookings ? insertedBookings[0] : null,
      });
    }

    return NextResponse.json({ success: false, error: 'अमान्य कार्रवाई (Invalid action)' }, { status: 400 });
  } catch (err: any) {
    console.error('PUT /api/booking-requests error:', err);
    return NextResponse.json({ success: false, error: err.message || 'Internal server error' }, { status: 500 });
  }
}
