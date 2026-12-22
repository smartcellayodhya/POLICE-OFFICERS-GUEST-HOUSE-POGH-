# Police Officers Guest House (POGH AYD) Management System

Official room allotment, booking register, billing, receipt generation, and public booking request portal for **Police Officers Guest House (POGH AYD), Ayodhya Police** (Office of SSP, Ayodhya).

Built with **Next.js 14 (App Router)**, **React**, **TypeScript**, **Tailwind CSS**, and **Supabase**.

---

## Core Modules

1. **Executive Dashboard & 5-Suite Matrix (`/`)**: Live IST day occupancy for Suite 1 to Suite 5, multi-slot hourly short-stay support, quick Check-In / Check-Out actions, and KPI cards.
2. **Booking Register & Lifecycle Management (`/bookings`)**: Consolidated stay ledger, Excel (`.xlsx`) export with CSV formula injection protection, Check-In / Check-Out workflows, and Edit/Audit support.
3. **Public Guest Request & Tracking Portal (`/request`)**: Mobile-first bilingual (`EN`/`HI`) booking request submission and real-time request tracking by Request ID or Mobile Number.
4. **Allotment Letter & Receipt PDF Engine**: A4 single-page Hindi allotment letter, payment receipt, WhatsApp confirmation sharing, and iOS/mobile-aware print & native share PDF delivery.
5. **Monthly Collection & Bank Reconciliation (`/monthly`)**: Month-wise rent/food/expenditure ledger, cash vs bank split, live SBI bank balance verification, and printable statement export.
6. **PWA & Mobile Experience**: Installable standalone Web App (`manifest.json` + static asset service worker) with iOS notched safe-area handling.

---

## Local Development Setup

### 1. Configure Environment Variables

Copy `.env.example` to `.env.local` and fill in your Supabase credentials:

```bash
NEXT_PUBLIC_SUPABASE_URL=...
NEXT_PUBLIC_SUPABASE_ANON_KEY=...
SUPABASE_SERVICE_ROLE_KEY=...
SESSION_SECRET=...
```

### 2. Install Dependencies & Run

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

---

## Verification Commands

```bash
npx tsc --noEmit
npm run lint
npm run build
```
