-- ====================================================================
-- POLICE OFFICERS GUEST HOUSE (POGH) AYODHYA - SUPABASE SCHEMA
-- Run this in Supabase SQL Editor (https://app.supabase.com -> SQL Editor)
-- ====================================================================

-- 1. Create Bookings Table
CREATE TABLE IF NOT EXISTS public.pogh_bookings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id TEXT,
    dispatch_no TEXT,
    booking_date DATE NOT NULL,
    guest_name TEXT NOT NULL,
    mobile_number TEXT NOT NULL,
    reference TEXT NOT NULL DEFAULT 'SSP SIR',
    suit_1 NUMERIC(10, 2) DEFAULT 0.00,
    suit_2 NUMERIC(10, 2) DEFAULT 0.00,
    suit_3 NUMERIC(10, 2) DEFAULT 0.00,
    suit_4 NUMERIC(10, 2) DEFAULT 0.00,
    suit_5 NUMERIC(10, 2) DEFAULT 0.00,
    total_amount NUMERIC(10, 2) DEFAULT 0.00,
    meal_type_status TEXT NOT NULL DEFAULT 'PAID', -- 'PAID', 'FREE', 'PENDING'
    status TEXT NOT NULL DEFAULT 'CONFIRMED',      -- 'CONFIRMED', 'CANCELLED', 'CHECKED_IN', 'CHECKED_OUT'
    check_in_time TEXT DEFAULT '12:00 PM',
    check_out_time TEXT DEFAULT '12:00 PM',
    booking_type TEXT DEFAULT 'STANDARD',         -- 'STANDARD', 'HOURLY'
    stay_hours NUMERIC(6, 2) DEFAULT 0,
    hourly_rate NUMERIC(10, 2) DEFAULT 0,
    food_amount NUMERIC(10, 2) DEFAULT 0.00,
    expenditure NUMERIC(10, 2) DEFAULT 0.00,
    payment_mode TEXT DEFAULT 'CASH',             -- 'CASH', 'UPI', 'CARD'
    collected_by TEXT,
    is_maintenance BOOLEAN DEFAULT FALSE,
    notes TEXT,
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('Asia/Kolkata', now()),
    updated_at TIMESTAMPTZ DEFAULT TIMEZONE('Asia/Kolkata', now())
);

-- 2. Indexes for fast date and guest search
CREATE INDEX IF NOT EXISTS idx_pogh_booking_date ON public.pogh_bookings (booking_date);
CREATE INDEX IF NOT EXISTS idx_pogh_guest_name ON public.pogh_bookings (guest_name);
CREATE INDEX IF NOT EXISTS idx_pogh_mobile ON public.pogh_bookings (mobile_number);

-- 3. Enable Row Level Security (RLS)
ALTER TABLE public.pogh_bookings ENABLE ROW LEVEL SECURITY;

-- 4. Create Policy allowing full read/write access with Supabase anon key
CREATE POLICY "Allow public full access" ON public.pogh_bookings
    FOR ALL
    USING (true)
    WITH CHECK (true);

-- 5. Enable Realtime Publications for instant live updates across devices
ALTER PUBLICATION supabase_realtime ADD TABLE public.pogh_bookings;

-- 6. Insert initial seed sample records (matching historical data)
INSERT INTO public.pogh_bookings 
(booking_date, guest_name, mobile_number, reference, suit_1, suit_2, suit_3, suit_4, total_amount, meal_type_status)
VALUES
('2026-08-05', 'राहुल यादव', '9411616767', 'SSP SIR', 800.0, 800.0, 0.0, 0.0, 1600.0, 'PAID'),
('2026-08-13', 'ashwani', '8090467395', 'SSP SIR', 0.0, 800.0, 1200.0, 0.0, 2000.0, 'PAID')
ON CONFLICT DO NOTHING;

-- ====================================================================
-- 7. UPGRADE / MIGRATION SCRIPT (For existing deployed databases)
-- Run this block if your table was created previously
-- ====================================================================
ALTER TABLE public.pogh_bookings 
    ADD COLUMN IF NOT EXISTS suit_5 NUMERIC(10, 2) DEFAULT 0.00,
    ADD COLUMN IF NOT EXISTS group_id TEXT,
    ADD COLUMN IF NOT EXISTS dispatch_no TEXT,
    ADD COLUMN IF NOT EXISTS check_in_time TEXT DEFAULT '12:00 PM',
    ADD COLUMN IF NOT EXISTS check_out_time TEXT DEFAULT '12:00 PM',
    ADD COLUMN IF NOT EXISTS is_maintenance BOOLEAN DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS booking_type TEXT DEFAULT 'STANDARD',
    ADD COLUMN IF NOT EXISTS stay_hours NUMERIC(6, 2) DEFAULT 0,
    ADD COLUMN IF NOT EXISTS hourly_rate NUMERIC(10, 2) DEFAULT 0,
    ADD COLUMN IF NOT EXISTS food_amount NUMERIC(10, 2) DEFAULT 0.00,
    ADD COLUMN IF NOT EXISTS expenditure NUMERIC(10, 2) DEFAULT 0.00,
    ADD COLUMN IF NOT EXISTS payment_mode TEXT DEFAULT 'CASH',
    ADD COLUMN IF NOT EXISTS collected_by TEXT;

CREATE INDEX IF NOT EXISTS idx_pogh_group_id ON public.pogh_bookings (group_id);
CREATE INDEX IF NOT EXISTS idx_pogh_reference ON public.pogh_bookings (reference);

-- ====================================================================
-- 8. PRODUCTION HARDENING / RLS LOCKDOWN (Execute in Supabase SQL Editor)
-- Running this block prevents any internet visitor from modifying or deleting
-- bookings directly via anon key. Mutations can only occur via the secure Next.js server!
-- ====================================================================
-- Drop the wide-open public full access policy
DROP POLICY IF EXISTS "Allow public full access" ON public.pogh_bookings;

-- Allow public read-only (enables live dashboards & realtime subscription across devices)
CREATE POLICY "Allow public read-only" ON public.pogh_bookings
    FOR SELECT
    USING (true);

-- Allow full access only to the backend service role (Next.js server API)
CREATE POLICY "Allow service role full access" ON public.pogh_bookings
    FOR ALL
    TO service_role
    USING (true)
    WITH CHECK (true);

-- ====================================================================
-- 9. SECURE AUTH CONFIG TABLE (Server-side hash persistence across Vercel serverless)
-- ====================================================================
CREATE TABLE IF NOT EXISTS public.pogh_auth_config (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE public.pogh_auth_config ENABLE ROW LEVEL SECURITY;

-- Deny public access, allow only service_role (Next.js server API)
DROP POLICY IF EXISTS "Service role full access to auth config" ON public.pogh_auth_config;
CREATE POLICY "Service role full access to auth config" ON public.pogh_auth_config
    FOR ALL
    TO service_role
    USING (true)
    WITH CHECK (true);

-- ====================================================================
-- 10. GUEST HOUSE BANK ACCOUNT BALANCE TABLE (Operational Fund Tracker)
-- ====================================================================
CREATE TABLE IF NOT EXISTS public.pogh_bank_balance (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    account_name TEXT NOT NULL DEFAULT 'SBI - पुलिस ऑफिसर्स गेस्ट हाउस संचालन खाता',
    account_number TEXT DEFAULT 'XXXX4589',
    current_balance NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    as_of_date DATE DEFAULT CURRENT_DATE,
    notes TEXT DEFAULT 'पासबुक प्रविष्टि के अनुसार',
    updated_by TEXT DEFAULT 'SSP Office Administrator',
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('Asia/Kolkata', now()),
    updated_at TIMESTAMPTZ DEFAULT TIMEZONE('Asia/Kolkata', now())
);

ALTER TABLE public.pogh_bank_balance ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Allow read bank balance" ON public.pogh_bank_balance
    FOR SELECT USING (true);

CREATE POLICY "Allow service role bank balance mutations" ON public.pogh_bank_balance
    FOR ALL TO service_role USING (true) WITH CHECK (true);

-- ====================================================================
-- 11. GUEST BOOKING REQUESTS TABLE (Public Request & Approval Workflow)
-- ====================================================================
CREATE TABLE IF NOT EXISTS public.pogh_booking_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    request_number TEXT UNIQUE NOT NULL,
    guest_name TEXT NOT NULL,
    designation TEXT,
    department TEXT,
    mobile_number TEXT NOT NULL,
    email TEXT,
    id_proof_type TEXT,
    id_proof_number TEXT,
    reference TEXT DEFAULT 'SSP SIR',
    purpose TEXT,
    check_in_date DATE NOT NULL,
    check_out_date DATE NOT NULL,
    check_in_time TEXT DEFAULT '12:00 PM',
    check_out_time TEXT DEFAULT '12:00 PM',
    stay_type TEXT DEFAULT 'STANDARD',
    requested_suits TEXT[],
    number_of_guests INTEGER DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'PENDING', -- 'PENDING', 'APPROVED', 'REJECTED'
    rejection_reason TEXT,
    approved_suits TEXT[],
    approved_booking_id UUID REFERENCES public.pogh_bookings(id) ON DELETE SET NULL,
    action_by TEXT,
    action_at TIMESTAMPTZ,
    notes TEXT,
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('Asia/Kolkata', now()),
    updated_at TIMESTAMPTZ DEFAULT TIMEZONE('Asia/Kolkata', now())
);

CREATE INDEX IF NOT EXISTS idx_pogh_requests_mobile ON public.pogh_booking_requests (mobile_number);
CREATE INDEX IF NOT EXISTS idx_pogh_requests_status ON public.pogh_booking_requests (status);
CREATE INDEX IF NOT EXISTS idx_pogh_requests_dates ON public.pogh_booking_requests (check_in_date, check_out_date);

ALTER TABLE public.pogh_booking_requests ENABLE ROW LEVEL SECURITY;

-- Allow anyone (public/anon) to submit a new request
CREATE POLICY "Allow public insert requests" ON public.pogh_booking_requests
    FOR INSERT
    WITH CHECK (true);

-- Allow public to view requests (for request tracking by tracking code or mobile)
CREATE POLICY "Allow public read requests" ON public.pogh_booking_requests
    FOR SELECT
    USING (true);

-- Full mutation access for service_role (Approve/Reject operations via Server API)
CREATE POLICY "Allow service role full access to requests" ON public.pogh_booking_requests
    FOR ALL
    TO service_role
    USING (true)
    WITH CHECK (true);

-- Enable Realtime for live request alerts
ALTER PUBLICATION supabase_realtime ADD TABLE public.pogh_booking_requests;
