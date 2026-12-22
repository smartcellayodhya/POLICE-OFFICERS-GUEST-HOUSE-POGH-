'use client';

import React, { useState, useMemo, useCallback, useRef, useDeferredValue } from 'react';
import { flushSync } from 'react-dom';
import { Booking } from '@/lib/types';
import { formatMonthKey, formatToHindiDate, getTodayIST, getCurrentMonthKeyIST, getLastMonthKeyIST } from '@/lib/dateUtils';
import {
  calculateBookingRent,
  getBookingRoomsCount,
  getBookingSuitsList,
  getAllocatedSuiteNames,
  extractDispatchNoFromNotes,
  extractGroupIdFromNotes,
  calculateBookingFoodAmount,
  calculateBookingExpenditure,
  extractPaymentModeFromNotes,
  isHourlyBooking,
  isMaintenanceBooking,
  getBookingPaymentSplit,
  parseBookingMeta,
  extractCheckInDateFromNotes,
  extractCheckOutDateFromNotes,
  formatGuestDisplayName,
} from '@/lib/bookingUtils';
import { useLanguage } from '@/lib/languageContext';
import { printDocumentDirectly, downloadElementAsPDF } from '@/lib/pdfUtils';
import { sanitizeExcelCell } from '@/lib/excel';
import { getLocalBankBalance, BANK_BALANCE_CHANGE_EVENT, BankBalanceRecord } from '@/lib/bankBalance';
import {
  Calendar,
  IndianRupee,
  Download,
  Printer,
  ChevronDown,
  ChevronUp,
  Search,
  Building2,
  TrendingDown,
  FileText,
  BarChart3,
  Utensils,
  Smartphone,
  Wallet,
  X,
} from 'lucide-react';

interface MonthlyCollectionPageProps {
  bookings: Booking[];
  onSelectBooking?: (booking: Booking) => void;
}

export const MonthlyCollectionPage: React.FC<MonthlyCollectionPageProps> = ({
  bookings,
  onSelectBooking,
}) => {
  const { language } = useLanguage();
  const printRef = useRef<HTMLDivElement>(null);
  const [expandedMonth, setExpandedMonth] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearch = useDeferredValue(searchQuery);
  const [selectedPrintMonth, setSelectedPrintMonth] = useState<string>('ALL');
  const [activePrintingMonth, setActivePrintingMonth] = useState<string>('ALL');

  // Live Bank Balance Sync State
  const [bankRecord, setBankRecord] = useState<BankBalanceRecord>(() => getLocalBankBalance());

  React.useEffect(() => {
    const updateBalance = (e?: any) => {
      if (e?.detail) {
        setBankRecord(e.detail);
      } else {
        setBankRecord(getLocalBankBalance());
      }
    };
    window.addEventListener(BANK_BALANCE_CHANGE_EVENT, updateBalance);
    updateBalance();
    return () => window.removeEventListener(BANK_BALANCE_CHANGE_EVENT, updateBalance);
  }, []);

  // Format suits array cleanly to avoid repetitive text overflowing (e.g. ['सुइट 1', 'सुइट 2'] -> 'सुइट 1, 2')
  const formatSuitsDisplay = (suitsList: string[]) => {
    if (!suitsList || suitsList.length === 0) return '-';
    if (suitsList.length === 1) return suitsList[0];
    const allHindiSuite = suitsList.every((s) => s.startsWith('सुइट ') || s.startsWith('सूट '));
    if (allHindiSuite) {
      const nums = suitsList.map((s) => s.replace(/सुइट\s*|सूट\s*/g, '').trim()).join(', ');
      return `सुइट ${nums}`;
    }
    const allSuite = suitsList.every((s) => s.startsWith('Suite ') || s.startsWith('Suit '));
    if (allSuite) {
      const nums = suitsList.map((s) => s.replace(/Suite\s*|Suit\s*/i, '').trim()).join(', ');
      return `Suite ${nums}`;
    }
    return suitsList.join(', ');
  };

  // Determine current and last month keys dynamically in IST
  const { currentMonthKey, lastMonthKey } = useMemo(() => {
    return {
      currentMonthKey: getCurrentMonthKeyIST(),
      lastMonthKey: getLastMonthKeyIST(),
    };
  }, []);

  // Map of groupId -> primary bookingId that carries the food & expenditure for the stay
  const primaryGroupMap = useMemo(() => {
    const map: Record<string, string> = {};
    const sorted = [...bookings]
      .filter((b) => b.status !== 'CANCELLED' && !isMaintenanceBooking(b))
      .sort((a, b) => (a.booking_date || '').localeCompare(b.booking_date || ''));
    for (const b of sorted) {
      const ref = b.group_id || extractGroupIdFromNotes(b.notes);
      if (ref && !map[ref]) {
        map[ref] = b.id;
      }
    }
    return map;
  }, [bookings]);

  const isPrimaryForStayCharges = useCallback(
    (b: Booking) => {
      const ref = b.group_id || extractGroupIdFromNotes(b.notes);
      if (!ref) return true;
      return primaryGroupMap[ref] === b.id;
    },
    [primaryGroupMap]
  );

  // Aggregate active non-maintenance bookings by month (YYYY-MM)
  const monthlyData = useMemo(() => {
    const active = bookings.filter((b) => b.status !== 'CANCELLED' && !isMaintenanceBooking(b));
    const monthMap: Record<
      string,
      {
        monthKey: string;
        bookings: Booking[];
        totalRent: number;
        totalFood: number;
        totalExpenditure: number;
        grandTotal: number;
        roomsCount: number;
        totalBankRent: number;
        totalCashRent: number;
        totalBankFood: number;
        totalCashFood: number;
        totalBankExp: number;
        totalCashExp: number;
        totalBankCollection: number;
        totalCashCollection: number;
      }
    > = {};

    active.forEach((b) => {
      const monthKey = (b.booking_date || '').slice(0, 7);
      if (!monthKey || monthKey.length < 7) return;

      if (!monthMap[monthKey]) {
        monthMap[monthKey] = {
          monthKey,
          bookings: [],
          totalRent: 0,
          totalFood: 0,
          totalExpenditure: 0,
          grandTotal: 0,
          roomsCount: 0,
          totalBankRent: 0,
          totalCashRent: 0,
          totalBankFood: 0,
          totalCashFood: 0,
          totalBankExp: 0,
          totalCashExp: 0,
          totalBankCollection: 0,
          totalCashCollection: 0,
        };
      }

      const isPrimary = isPrimaryForStayCharges(b);
      const rent = calculateBookingRent(b);
      const food = isPrimary ? calculateBookingFoodAmount(b) : 0;
      const exp = isPrimary ? calculateBookingExpenditure(b) : 0;
      const rooms = getBookingRoomsCount(b);
      const gross = rent + food;
      // Free rooms with 0 rent and 0 food must never go negative
      const net = gross <= 0 ? 0 : Math.max(0, gross - exp);

      const paySplit = getBookingPaymentSplit(b, isPrimary);

      monthMap[monthKey].bookings.push(b);
      monthMap[monthKey].totalRent += rent;
      monthMap[monthKey].totalFood += food;
      monthMap[monthKey].totalExpenditure += exp;
      monthMap[monthKey].roomsCount += rooms;
      monthMap[monthKey].totalBankRent += paySplit.bankRent;
      monthMap[monthKey].totalCashRent += paySplit.cashRent;
      monthMap[monthKey].totalBankFood += paySplit.bankFood;
      monthMap[monthKey].totalCashFood += paySplit.cashFood;
      monthMap[monthKey].totalBankExp += paySplit.bankExp;
      monthMap[monthKey].totalCashExp += paySplit.cashExp;
      monthMap[monthKey].totalBankCollection += paySplit.bankAmount;
      monthMap[monthKey].totalCashCollection += paySplit.cashAmount;
    });

    // Convert to sorted array (latest month first)
    const list = Object.values(monthMap).sort((a, b) => b.monthKey.localeCompare(a.monthKey));

    // Compute consistent monthly net grand total: Math.max(0, (totalRent + totalFood) - totalExpenditure)
    // and sort bookings within each month descending by date
    list.forEach((m) => {
      const monthGross = m.totalRent + m.totalFood;
      m.grandTotal = Math.max(0, monthGross - m.totalExpenditure);
      m.bookings.sort((a, b) => b.booking_date.localeCompare(a.booking_date));
    });

    return list;
  }, [bookings, isPrimaryForStayCharges]);

  // Overall KPIs
  const overallStats = useMemo(() => {
    let grandTotalRent = 0;
    let grandTotalFood = 0;
    let grandTotalExpenditure = 0;
    let grandTotalRevenue = 0;
    let grandTotalBankRent = 0;
    let grandTotalCashRent = 0;
    let grandTotalBankFood = 0;
    let grandTotalCashFood = 0;
    let grandTotalBankExp = 0;
    let grandTotalCashExp = 0;
    let grandTotalBankCollection = 0;
    let grandTotalCashCollection = 0;
    let totalBookingsCount = 0;
    let totalRoomsCount = 0;
    let peakRent = 0;
    let peakMonthKey = '';
    let currentMonthRent = 0;
    let currentMonthFood = 0;
    let currentMonthExpenditure = 0;
    let currentMonthGrandTotal = 0;
    let currentMonthBankRent = 0;
    let currentMonthCashRent = 0;
    let currentMonthBankCollection = 0;
    let currentMonthCashCollection = 0;
    let lastMonthRent = 0;
    let lastMonthFood = 0;
    let lastMonthExpenditure = 0;
    let lastMonthGrandTotal = 0;
    let currentMonthCount = 0;
    let lastMonthCount = 0;

    monthlyData.forEach((m) => {
      grandTotalRent += m.totalRent;
      grandTotalFood += m.totalFood;
      grandTotalExpenditure += m.totalExpenditure;
      grandTotalRevenue += m.grandTotal;
      grandTotalBankRent += m.totalBankRent;
      grandTotalCashRent += m.totalCashRent;
      grandTotalBankFood += m.totalBankFood;
      grandTotalCashFood += m.totalCashFood;
      grandTotalBankExp += m.totalBankExp;
      grandTotalCashExp += m.totalCashExp;
      grandTotalBankCollection += m.totalBankCollection;
      grandTotalCashCollection += m.totalCashCollection;
      totalBookingsCount += m.bookings.length;
      totalRoomsCount += m.roomsCount;

      if (m.totalRent > peakRent) {
        peakRent = m.totalRent;
        peakMonthKey = m.monthKey;
      }

      if (m.monthKey === currentMonthKey) {
        currentMonthRent = m.totalRent;
        currentMonthFood = m.totalFood;
        currentMonthExpenditure = m.totalExpenditure;
        currentMonthGrandTotal = m.grandTotal;
        currentMonthBankRent = m.totalBankRent;
        currentMonthCashRent = m.totalCashRent;
        currentMonthBankCollection = m.totalBankCollection;
        currentMonthCashCollection = m.totalCashCollection;
        currentMonthCount = m.bookings.length;
      } else if (m.monthKey === lastMonthKey) {
        lastMonthRent = m.totalRent;
        lastMonthFood = m.totalFood;
        lastMonthExpenditure = m.totalExpenditure;
        lastMonthGrandTotal = m.grandTotal;
        lastMonthCount = m.bookings.length;
      }
    });

    const overallNetRevenue = Math.max(0, grandTotalRent + grandTotalFood - grandTotalExpenditure);

    return {
      grandTotal: overallNetRevenue,
      grandTotalRent,
      grandTotalFood,
      grandTotalExpenditure,
      grandTotalRevenue: overallNetRevenue,
      grandTotalBankRent,
      grandTotalCashRent,
      grandTotalBankFood,
      grandTotalCashFood,
      grandTotalBankExp,
      grandTotalCashExp,
      grandTotalBankCollection: Math.max(0, grandTotalBankCollection),
      grandTotalCashCollection: Math.max(0, grandTotalCashCollection),
      totalBookingsCount,
      totalRoomsCount,
      peakRent,
      peakMonthKey,
      currentMonthRent,
      currentMonthFood,
      currentMonthExpenditure,
      currentMonthGrandTotal,
      currentMonthBankRent,
      currentMonthCashRent,
      currentMonthBankCollection,
      currentMonthCashCollection,
      lastMonthRent,
      lastMonthFood,
      lastMonthExpenditure,
      lastMonthGrandTotal,
      currentMonthCount,
      lastMonthCount,
      activeMonthsCount: monthlyData.length,
    };
  }, [monthlyData, currentMonthKey, lastMonthKey]);

  // Toggle month expansion
  const toggleExpand = (monthKey: string) => {
    setExpandedMonth((prev) => (prev === monthKey ? null : monthKey));
  };

  // Export to Excel (Dynamically loaded on-demand)
  const handleExportExcel = async () => {
    const XLSX = await import('xlsx');
    const wb = XLSX.utils.book_new();

    // Sheet 1: Monthly Summary
    const summaryRows = monthlyData.map((m) => {
      const monthLabel =
        language === 'hi' ? formatMonthKey(m.monthKey, 'hi') : formatMonthKey(m.monthKey, 'en');
      return language === 'hi'
        ? {
            'माह / वर्ष': monthLabel,
            'माह कोड': m.monthKey,
            'कुल आवंटन संख्या': m.bookings.length,
            'कुल कक्ष दिवस': m.roomsCount,
            'कमरा किराया संग्रह (₹)': m.totalRent,
            'भोजन संग्रह (₹)': m.totalFood,
            'व्यय / खर्च (₹)': m.totalExpenditure,
            'कुल शुद्ध संग्रह (₹)': m.grandTotal,
            'औसत संग्रह प्रति आवंटन (₹)':
              m.bookings.length > 0 ? Math.round(m.grandTotal / m.bookings.length) : 0,
          }
        : {
            'Month / Year': monthLabel,
            'Month Code': m.monthKey,
            'Total Bookings': m.bookings.length,
            'Room Days': m.roomsCount,
            'Room Rent Collection (₹)': m.totalRent,
            'Food Collection (₹)': m.totalFood,
            'Expenditure (₹)': m.totalExpenditure,
            'Net Collection (₹)': m.grandTotal,
            'Avg Collection per Booking (₹)':
              m.bookings.length > 0 ? Math.round(m.grandTotal / m.bookings.length) : 0,
          };
    });

    // Add Grand Total row to summary
    if (language === 'hi') {
      summaryRows.push({
        'माह / वर्ष': 'कुल महायोग',
        'माह कोड': '-',
        'कुल आवंटन संख्या': overallStats.totalBookingsCount,
        'कुल कक्ष दिवस': overallStats.totalRoomsCount,
        'कमरा किराया संग्रह (₹)': overallStats.grandTotalRent,
        'भोजन संग्रह (₹)': overallStats.grandTotalFood,
        'व्यय / खर्च (₹)': overallStats.grandTotalExpenditure,
        'कुल शुद्ध संग्रह (₹)': overallStats.grandTotalRevenue,
        'औसत संग्रह प्रति आवंटन (₹)':
          overallStats.totalBookingsCount > 0
            ? Math.round(overallStats.grandTotalRevenue / overallStats.totalBookingsCount)
            : 0,
      });
    } else {
      summaryRows.push({
        'Month / Year': 'GRAND TOTAL',
        'Month Code': '-',
        'Total Bookings': overallStats.totalBookingsCount,
        'Room Days': overallStats.totalRoomsCount,
        'Room Rent Collection (₹)': overallStats.grandTotalRent,
        'Food Collection (₹)': overallStats.grandTotalFood,
        'Expenditure (₹)': overallStats.grandTotalExpenditure,
        'Net Collection (₹)': overallStats.grandTotalRevenue,
        'Avg Collection per Booking (₹)':
          overallStats.totalBookingsCount > 0
            ? Math.round(overallStats.grandTotalRevenue / overallStats.totalBookingsCount)
            : 0,
      });
    }

    const sanitizedSummaryRows = summaryRows.map((row) =>
      Object.fromEntries(Object.entries(row).map(([k, v]) => [k, sanitizeExcelCell(v)]))
    );
    const summaryWs = XLSX.utils.json_to_sheet(sanitizedSummaryRows);
    summaryWs['!cols'] = [
      { wch: 24 },
      { wch: 12 },
      { wch: 16 },
      { wch: 14 },
      { wch: 20 },
      { wch: 18 },
      { wch: 18 },
      { wch: 20 },
      { wch: 22 },
    ];
    XLSX.utils.book_append_sheet(wb, summaryWs, language === 'hi' ? 'माह-वार सारांश' : 'Monthly Summary');

    // Sheet 2: All Active Bookings Details
    const detailRows: any[] = [];
    monthlyData.forEach((m) => {
      const monthLabel = formatMonthKey(m.monthKey, language === 'hi' ? 'hi' : 'en');
      m.bookings.forEach((b) => {
        const dispatchNo = b.dispatch_no || extractDispatchNoFromNotes(b.notes) || '-';
        const suits = (language === 'en' ? getAllocatedSuiteNames(b) : getBookingSuitsList(b)).join(', ');
        const isPrimary = isPrimaryForStayCharges(b);
        const rent = calculateBookingRent(b);
        const food = isPrimary ? calculateBookingFoodAmount(b) : 0;
        const exp = isPrimary ? calculateBookingExpenditure(b) : 0;
        const gross = rent + food;
        const net = gross <= 0 ? 0 : Math.max(0, gross - exp);
        const payMode = b.payment_mode || extractPaymentModeFromNotes(b.notes) || 'CASH';

        const meta = parseBookingMeta(b.notes);
        const cinDate = meta.checkInDate || extractCheckInDateFromNotes(b.notes) || b.booking_date || '';
        const coutDate = meta.checkOutDate || extractCheckOutDateFromNotes(b.notes) || b.booking_date || '';
        const cinTime = b.check_in_time || meta.checkInTime || '12:00 PM';
        const coutTime = b.check_out_time || meta.checkOutTime || '12:00 PM';

        if (language === 'hi') {
          detailRows.push({
            'क्र०': detailRows.length + 1,
            'दिनांक': b.booking_date,
            'पत्र क्रमांक': dispatchNo,
            'अधिकारी / अतिथि का नाम': formatGuestDisplayName(b.guest_name || ''),
            'पदनाम / संदर्भ': b.reference || '-',
            'आवंटित सुइट': suits,
            'चेक-इन दिनांक': cinDate,
            'चेक-इन समय': cinTime,
            'चेक-आउट दिनांक': coutDate,
            'चेक-आउट समय': coutTime,
            'कमरा किराया (₹)': rent,
            'भोजन संग्रह (₹)': food,
            'व्यय / खर्च (₹)': exp,
            'कुल शुद्ध संग्रह (₹)': net,
            'भुगतान माध्यम': payMode === 'CASH' ? 'नकद' : (payMode === 'ONLINE' || payMode === 'UPI' ? 'ऑनलाइन/यूपीआई' : payMode),
            'स्थिति': b.status === 'CHECKED_IN' ? 'उपस्थित' : (b.status === 'CHECKED_OUT' ? 'चेक-आउट' : (b.status === 'CANCELLED' ? 'निरस्त' : 'आरक्षित')),
            'माह': monthLabel,
          });
        } else {
          detailRows.push({
            'S.No.': detailRows.length + 1,
            'Stay Date': b.booking_date,
            'Dispatch No': dispatchNo,
            'Officer / Guest Name': formatGuestDisplayName(b.guest_name || ''),
            'Reference / Designation': b.reference || '-',
            'Allocated Suites': suits,
            'Check-in Date': cinDate,
            'Check-in Time': cinTime,
            'Check-out Date': coutDate,
            'Check-out Time': coutTime,
            'Room Rent (₹)': rent,
            'Food Bill (₹)': food,
            'Expenditure (₹)': exp,
            'Net Collection (₹)': net,
            'Payment Mode': payMode,
            'Status': b.status || 'CONFIRMED',
            'Month': monthLabel,
          });
        }
      });
    });

    // Add Grand Total row to details sheet with exact 17-column key parity
    if (language === 'hi') {
      detailRows.push({
        'क्र०': 'कुल योग',
        'दिनांक': '-',
        'पत्र क्रमांक': '-',
        'अधिकारी / अतिथि का नाम': `समस्त आवंटन (${overallStats.totalBookingsCount} पत्र)`,
        'पदनाम / संदर्भ': '-',
        'आवंटित सुइट': `${overallStats.totalRoomsCount} कक्ष दिवस`,
        'चेक-इन दिनांक': '-',
        'चेक-इन समय': '-',
        'चेक-आउट दिनांक': '-',
        'चेक-आउट समय': '-',
        'कमरा किराया (₹)': overallStats.grandTotalRent,
        'भोजन संग्रह (₹)': overallStats.grandTotalFood,
        'व्यय / खर्च (₹)': overallStats.grandTotalExpenditure,
        'कुल शुद्ध संग्रह (₹)': overallStats.grandTotalRevenue,
        'भुगतान माध्यम': '-',
        'स्थिति': '-',
        'माह': 'सर्वकुल',
      });
    } else {
      detailRows.push({
        'S.No.': 'TOTAL',
        'Stay Date': '-',
        'Dispatch No': '-',
        'Officer / Guest Name': `Total (${overallStats.totalBookingsCount} Bookings)`,
        'Reference / Designation': '-',
        'Allocated Suites': `${overallStats.totalRoomsCount} Room Days`,
        'Check-in Date': '-',
        'Check-in Time': '-',
        'Check-out Date': '-',
        'Check-out Time': '-',
        'Room Rent (₹)': overallStats.grandTotalRent,
        'Food Bill (₹)': overallStats.grandTotalFood,
        'Expenditure (₹)': overallStats.grandTotalExpenditure,
        'Net Collection (₹)': overallStats.grandTotalRevenue,
        'Payment Mode': '-',
        'Status': '-',
        'Month': 'All Months',
      });
    }

    const sanitizedDetailRows = detailRows.map((row) =>
      Object.fromEntries(Object.entries(row).map(([k, v]) => [k, sanitizeExcelCell(v)]))
    );
    const detailWs = XLSX.utils.json_to_sheet(sanitizedDetailRows);
    detailWs['!cols'] = [
      { wch: 8 },
      { wch: 13 },
      { wch: 12 },
      { wch: 24 },
      { wch: 18 },
      { wch: 18 },
      { wch: 13 },
      { wch: 12 },
      { wch: 13 },
      { wch: 12 },
      { wch: 14 },
      { wch: 14 },
      { wch: 14 },
      { wch: 16 },
      { wch: 16 },
      { wch: 14 },
      { wch: 18 },
    ];
    XLSX.utils.book_append_sheet(wb, detailWs, language === 'hi' ? 'दैनिक व विस्तृत विवरण' : 'Daily Allotment Details');

    // Write file using IST date
    XLSX.writeFile(
      wb,
      `POGH_Ayodhya_Monthly_Collection_Report_${getTodayIST()}.xlsx`
    );
  };

  const [isExportingPDF, setIsExportingPDF] = useState(false);

  // Label of currently selected print/PDF month for intuitive UI display
  const selectedMonthLabel = useMemo(() => {
    if (selectedPrintMonth === 'ALL') {
      return language === 'hi' ? 'समस्त माह' : 'All Months';
    }
    return formatMonthKey(selectedPrintMonth, language === 'hi' ? 'hi' : 'en');
  }, [selectedPrintMonth, language]);

  // Synchronous flush preserves mobile/iOS user-gesture activation for native Print / PDF Share Sheet
  const handlePrint = (targetMonth: string = selectedPrintMonth) => {
    flushSync(() => {
      setActivePrintingMonth(targetMonth);
    });
    if (printRef.current) {
      const title =
        targetMonth === 'ALL'
          ? 'POGH_Ayodhya_All_Months_Collection_Statement'
          : `POGH_Ayodhya_${targetMonth}_Collection_Statement`;
      printDocumentDirectly(printRef.current, title, true, 'landscape');
    } else {
      window.print();
    }
  };

  // Direct PDF Download Handler for Mobile & Desktop
  const handleDownloadPDF = async (targetMonth: string = selectedPrintMonth) => {
    flushSync(() => {
      setActivePrintingMonth(targetMonth);
      setIsExportingPDF(true);
    });
    if (printRef.current) {
      const title =
        targetMonth === 'ALL'
          ? 'POGH_Ayodhya_All_Months_Collection_Statement'
          : `POGH_Ayodhya_${targetMonth}_Collection_Statement`;
      try {
        await downloadElementAsPDF({
          element: printRef.current,
          filename: `${title}.pdf`,
          orientation: 'landscape',
        });
      } catch (e) {
        console.error('PDF export failed, falling back to print', e);
        printDocumentDirectly(printRef.current, title, true, 'landscape');
      } finally {
        setIsExportingPDF(false);
      }
    } else {
      setIsExportingPDF(false);
      window.print();
    }
  };

  // Filtered list if search query entered (memoized with deferredSearch for 60fps typing)
  const filteredMonths = useMemo(() => {
    if (!deferredSearch.trim()) return monthlyData;
    const q = deferredSearch.toLowerCase().trim();
    return monthlyData.filter((m) => {
      const monthLabel = formatMonthKey(m.monthKey, 'hi').toLowerCase();
      const monthLabelEn = formatMonthKey(m.monthKey, 'en').toLowerCase();
      if (monthLabel.includes(q) || monthLabelEn.includes(q) || m.monthKey.includes(q)) return true;

      return m.bookings.some(
        (b) =>
          (b.guest_name || '').toLowerCase().includes(q) ||
          (b.mobile_number || '').includes(q) ||
          (b.reference || '').toLowerCase().includes(q) ||
          (b.dispatch_no || '').toLowerCase().includes(q)
      );
    });
  }, [monthlyData, deferredSearch]);

  // Current month being printed for single-month print mode
  const singleMonthPrintData = useMemo(() => {
    if (activePrintingMonth === 'ALL') return null;
    return monthlyData.find((m) => m.monthKey === activePrintingMonth) || null;
  }, [monthlyData, activePrintingMonth]);

  // Previous month data for financial reconciliation (resilient lookup)
  const prevMonthPrintData = useMemo(() => {
    if (!singleMonthPrintData) return null;
    const [yr, mo] = singleMonthPrintData.monthKey.split('-').map(Number);
    if (!yr || !mo) return null;
    const prevDate = new Date(yr, mo - 2, 1);
    const prevKey = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, '0')}`;
    const directPrev = monthlyData.find((m) => m.monthKey === prevKey);
    if (directPrev) return directPrev;
    // Fallback: locate most recent month prior to this month in existing database records
    const priorMonths = monthlyData
      .filter((m) => m.monthKey < singleMonthPrintData.monthKey)
      .sort((a, b) => b.monthKey.localeCompare(a.monthKey));
    return priorMonths.length > 0 ? priorMonths[0] : null;
  }, [singleMonthPrintData, monthlyData]);

  return (
    <div className="space-y-6 font-sans">
      
      {/* Top Banner / Header Card */}
      <div className="bg-white rounded-2xl p-4 sm:p-6 border border-slate-200/90 shadow-2xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-amber-500 to-amber-600 text-slate-950 p-2.5 shadow-sm flex items-center justify-center shrink-0">
            <BarChart3 className="w-full h-full text-slate-950 stroke-[2.2]" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight leading-tight">
                {language === 'hi' ? 'माह-वार किराया संग्रह आख्या' : 'Monthly Revenue & Collection Record'}
              </h2>
              <span className="text-[10px] uppercase font-bold bg-amber-100 text-amber-900 px-2.5 py-0.5 rounded-full border border-amber-300">
                POGH AYD
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              {language === 'hi'
                ? 'पुलिस कार्यालय, जनपद अयोध्या • सम्पूर्ण माह-वार वित्तीय लेखा-जोखा'
                : 'Police Office Ayodhya • Complete month-by-month financial statement'}
            </p>
          </div>
        </div>

        {/* Unified Month Action & Download Hub */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full sm:w-auto">
          {/* Month Selector Pill */}
          <div className="flex items-center gap-1.5 bg-slate-100 hover:bg-slate-200/70 transition px-2.5 py-1.5 rounded-xl border border-slate-300/80 shadow-2xs">
            <Calendar className="w-4 h-4 text-slate-600 shrink-0" />
            <span className="text-[11px] font-bold text-slate-700 shrink-0">
              {language === 'hi' ? 'माह:' : 'Month:'}
            </span>
            <select
              value={selectedPrintMonth}
              onChange={(e) => setSelectedPrintMonth(e.target.value)}
              className="bg-transparent text-xs font-bold text-slate-900 focus:outline-hidden cursor-pointer flex-1 min-w-[125px]"
              title={language === 'hi' ? 'आख्या डाउनलोड / प्रिंट हेतु माह चुनें' : 'Select Month for Report'}
            >
              <option value="ALL">{language === 'hi' ? 'समस्त माह (All Months)' : 'All Months'}</option>
              {monthlyData.map((m) => (
                <option key={m.monthKey} value={m.monthKey}>
                  {formatMonthKey(m.monthKey, language === 'hi' ? 'hi' : 'en')}
                </option>
              ))}
            </select>
          </div>

          {/* Action Buttons Group */}
          <div className="grid grid-cols-3 sm:flex sm:items-center gap-1.5">
            {/* Direct PDF Download with Dynamic Month Name */}
            <button
              onClick={() => handleDownloadPDF(selectedPrintMonth)}
              disabled={isExportingPDF}
              className="h-9 flex items-center justify-center gap-1 px-3 bg-rose-700 hover:bg-rose-600 disabled:bg-rose-400 text-white rounded-xl text-xs font-bold transition shadow-2xs active:scale-95 whitespace-nowrap cursor-pointer"
              title={language === 'hi' ? `${selectedMonthLabel} की PDF फाइल डाउनलोड करें` : `Download PDF for ${selectedMonthLabel}`}
            >
              <FileText className="w-3.5 h-3.5 text-rose-200 shrink-0" />
              <span className="truncate max-w-[140px] sm:max-w-none">
                {isExportingPDF
                  ? (language === 'hi' ? 'तैयार...' : 'Saving...')
                  : `PDF (${selectedMonthLabel})`}
              </span>
            </button>

            {/* Print Button */}
            <button
              onClick={() => handlePrint(selectedPrintMonth)}
              className="h-9 flex items-center justify-center gap-1 px-3 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition shadow-2xs active:scale-95 whitespace-nowrap cursor-pointer"
              title={language === 'hi' ? `${selectedMonthLabel} की स्टेटमेंट प्रिंट करें` : `Print Statement for ${selectedMonthLabel}`}
            >
              <Printer className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>{language === 'hi' ? 'प्रिंट' : 'Print'}</span>
            </button>

            {/* Excel Export */}
            <button
              onClick={handleExportExcel}
              className="h-9 flex items-center justify-center gap-1 px-2.5 bg-emerald-700 hover:bg-emerald-600 text-white rounded-xl text-xs font-bold transition shadow-2xs active:scale-95 whitespace-nowrap cursor-pointer"
              title={language === 'hi' ? 'सम्पूर्ण वित्तीय एक्सेल आख्या डाउनलोड करें' : 'Download Full Excel Statement'}
            >
              <Download className="w-3.5 h-3.5 text-emerald-200 shrink-0" />
              <span>{language === 'hi' ? 'एक्सेल' : 'Excel'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* 6 KPI Summary Tiles */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3 sm:gap-3.5">
        
        {/* 1. Room Rent Total Tile */}
        <div className="bg-white rounded-xl p-3.5 sm:p-4 border border-slate-200/80 shadow-xs hover:shadow-sm hover:border-slate-300 transition-all duration-200 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10.5px] font-semibold text-slate-500 uppercase tracking-wider leading-tight">
              {language === 'hi' ? 'कमरा किराया संग्रह' : 'Room Rent Collection'}
            </span>
            <div className="w-7 h-7 rounded-lg bg-indigo-50 text-indigo-700 flex items-center justify-center shrink-0">
              <Building2 className="w-3.5 h-3.5" />
            </div>
          </div>
          <div className="mt-2 flex items-baseline gap-1">
            <span className="text-lg sm:text-[21px] font-bold text-slate-900 tracking-tight tabular-nums leading-tight">
              ₹{overallStats.grandTotalRent.toLocaleString('en-IN')}
            </span>
          </div>
          <p className="mt-1 text-[11px] text-slate-400 font-normal leading-tight break-words">
            {overallStats.totalRoomsCount} {language === 'hi' ? 'कक्ष दिवस' : 'Room days'} • {overallStats.totalBookingsCount} {language === 'hi' ? 'आवंटन' : 'Allotments'}
          </p>
        </div>

        {/* 2. Bank / Online Collection Tile */}
        <div className="bg-white rounded-xl p-3.5 sm:p-4 border border-slate-200/80 shadow-xs hover:shadow-sm hover:border-blue-300/80 transition-all duration-200 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10.5px] font-semibold text-blue-700 uppercase tracking-wider leading-tight">
              {language === 'hi' ? 'बैंक / ऑनलाइन' : 'Bank / Online'}
            </span>
            <div className="w-7 h-7 rounded-lg bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
              <Smartphone className="w-3.5 h-3.5" />
            </div>
          </div>
          <div className="mt-2 flex items-baseline gap-1">
            <span className="text-lg sm:text-[21px] font-bold text-blue-900 tracking-tight tabular-nums leading-tight">
              ₹{overallStats.grandTotalBankCollection.toLocaleString('en-IN')}
            </span>
          </div>
          <p className="mt-1 text-[11px] text-slate-400 font-normal leading-tight break-words">
            {language === 'hi' ? 'कमरा:' : 'Rent:'} ₹{overallStats.grandTotalBankRent.toLocaleString('en-IN')} • UPI/Bank
          </p>
        </div>

        {/* 3. Cash Collection Tile */}
        <div className="bg-white rounded-xl p-3.5 sm:p-4 border border-slate-200/80 shadow-xs hover:shadow-sm hover:border-emerald-300/80 transition-all duration-200 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10.5px] font-semibold text-emerald-700 uppercase tracking-wider leading-tight">
              {language === 'hi' ? 'नकद संग्रह (Cash)' : 'Cash Collection'}
            </span>
            <div className="w-7 h-7 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
              <Wallet className="w-3.5 h-3.5" />
            </div>
          </div>
          <div className="mt-2 flex items-baseline gap-1">
            <span className="text-lg sm:text-[21px] font-bold text-emerald-900 tracking-tight tabular-nums leading-tight">
              ₹{overallStats.grandTotalCashCollection.toLocaleString('en-IN')}
            </span>
          </div>
          <p className="mt-1 text-[11px] text-slate-400 font-normal leading-tight break-words">
            {language === 'hi' ? 'कमरा:' : 'Rent:'} ₹{overallStats.grandTotalCashRent.toLocaleString('en-IN')} • {language === 'hi' ? 'नकद' : 'Cash'}
          </p>
        </div>

        {/* 4. Food Collection Tile */}
        <div className="bg-white rounded-xl p-3.5 sm:p-4 border border-slate-200/80 shadow-xs hover:shadow-sm hover:border-purple-300/80 transition-all duration-200 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10.5px] font-semibold text-slate-500 uppercase tracking-wider leading-tight">
              {language === 'hi' ? 'भोजन संग्रह' : 'Food Collection'}
            </span>
            <div className="w-7 h-7 rounded-lg bg-purple-50 text-purple-700 flex items-center justify-center shrink-0">
              <Utensils className="w-3.5 h-3.5" />
            </div>
          </div>
          <div className="mt-2 flex items-baseline gap-1">
            <span className="text-lg sm:text-[21px] font-bold text-slate-900 tracking-tight tabular-nums leading-tight">
              ₹{overallStats.grandTotalFood.toLocaleString('en-IN')}
            </span>
          </div>
          <p className="mt-1 text-[11px] text-slate-400 font-normal leading-tight break-words">
            {language === 'hi' ? 'मेस / खान-पान कुल' : 'Total Mess & Food'}
          </p>
        </div>

        {/* 5. Total Expenditure Tile */}
        <div className="bg-white rounded-xl p-3.5 sm:p-4 border border-slate-200/80 shadow-xs hover:shadow-sm hover:border-rose-300/80 transition-all duration-200 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10.5px] font-semibold text-rose-600 uppercase tracking-wider leading-tight">
              {language === 'hi' ? 'व्यय / खर्च कटौती' : 'Expenditure'}
            </span>
            <div className="w-7 h-7 rounded-lg bg-rose-50 text-rose-700 flex items-center justify-center shrink-0">
              <TrendingDown className="w-3.5 h-3.5" />
            </div>
          </div>
          <div className="mt-2 flex items-baseline gap-1">
            <span className="text-lg sm:text-[21px] font-bold text-rose-700 tracking-tight tabular-nums leading-tight">
              ₹{overallStats.grandTotalExpenditure.toLocaleString('en-IN')}
            </span>
          </div>
          <p className="mt-1 text-[11px] text-slate-400 font-normal leading-tight break-words">
            {language === 'hi' ? 'कलेक्शन से घटी राशि' : 'Deducted from gross'}
          </p>
        </div>

        {/* 6. Grand Total Revenue Tile */}
        <div className="bg-white rounded-xl p-3.5 sm:p-4 border border-slate-200/80 shadow-xs hover:shadow-sm hover:border-emerald-300/80 transition-all duration-200 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10.5px] font-semibold text-emerald-800 uppercase tracking-wider leading-tight">
              {language === 'hi' ? 'सर्वकुल शुद्ध संग्रह' : 'Net Grand Total'}
            </span>
            <div className="w-7 h-7 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
              <IndianRupee className="w-3.5 h-3.5" />
            </div>
          </div>
          <div className="mt-2 flex items-baseline gap-1">
            <span className="text-lg sm:text-[21px] font-bold text-emerald-700 tracking-tight tabular-nums leading-tight">
              ₹{overallStats.grandTotalRevenue.toLocaleString('en-IN')}
            </span>
          </div>
          <p className="mt-1 text-[11px] text-slate-400 font-normal leading-tight break-words">
            {language === 'hi' ? 'शुद्ध शासकीय राजस्व' : 'Net official revenue'}
          </p>
        </div>

      </div>

      {/* Search Bar & Filter */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200/90 shadow-2xs flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="relative w-full sm:w-96">
          <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={
              language === 'hi'
                ? 'माह, अधिकारी के नाम या पत्र संख्या से खोजें...'
                : 'Search by month, officer name or dispatch no...'
            }
            className="w-full pl-10 pr-9 py-2 text-base sm:text-xs bg-slate-50/70 border border-slate-200 rounded-xl text-slate-800 placeholder-slate-400 focus:outline-hidden focus:ring-2 focus:ring-amber-500/40 focus:bg-white transition"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1 cursor-pointer"
              aria-label={language === 'hi' ? 'खोज साफ़ करें' : 'Clear search'}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <span className="text-xs text-slate-500 font-semibold self-end sm:self-center">
          {filteredMonths.length} {language === 'hi' ? 'माह प्रदर्शित' : 'Months displayed'}
        </span>
      </div>

      {/* Month-Wise Breakdown List (On-Screen Interactive Accordions) */}
      <div className="space-y-3.5">
        {filteredMonths.map((m) => {
          const isExpanded = expandedMonth === m.monthKey;
          const isCurrent = m.monthKey === currentMonthKey;
          const isLast = m.monthKey === lastMonthKey;
          const monthHindi = formatMonthKey(m.monthKey, 'hi');
          const monthEnglish = formatMonthKey(m.monthKey, 'en');

          // Percentage of peak rent
          const peakPct =
            overallStats.peakRent > 0
              ? Math.round((m.totalRent / overallStats.peakRent) * 100)
              : 0;

          return (
            <div
              key={m.monthKey}
              className={`bg-white rounded-2xl border transition-all duration-200 overflow-hidden shadow-2xs ${
                isCurrent
                  ? 'border-amber-400/80 ring-1 ring-amber-400/30'
                  : isLast
                  ? 'border-purple-300'
                  : 'border-slate-200 hover:border-slate-300'
              }`}
            >
              {/* Row Summary Bar */}
              <div
                onClick={() => toggleExpand(m.monthKey)}
                className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 cursor-pointer select-none hover:bg-slate-50/80 transition"
              >
                {/* Left: Month Name & Badges */}
                <div className="flex items-center gap-3.5 min-w-0">
                  <div
                    className={`w-11 h-11 rounded-2xl flex items-center justify-center font-black text-sm shrink-0 shadow-2xs ${
                      isCurrent
                        ? 'bg-amber-100 text-amber-900 border border-amber-300'
                        : isLast
                        ? 'bg-purple-100 text-purple-900 border border-purple-300'
                        : 'bg-slate-100 text-slate-700 border border-slate-200'
                    }`}
                  >
                    {m.monthKey.slice(5)}
                  </div>

                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-base sm:text-lg font-extrabold text-slate-900 truncate">
                        {language === 'hi' ? monthHindi : monthEnglish}
                      </h3>

                      {isCurrent && (
                        <span className="px-2.5 py-0.5 text-[10px] font-bold rounded-full bg-amber-100 text-amber-900 border border-amber-300">
                          {language === 'hi' ? 'चालू माह' : 'Current Month'}
                        </span>
                      )}

                      {isLast && (
                        <span className="px-2.5 py-0.5 text-[10px] font-bold rounded-full bg-purple-100 text-purple-900 border border-purple-300">
                          {language === 'hi' ? 'गत माह' : 'Last Month'}
                        </span>
                      )}
                    </div>

                    <p className="text-xs text-slate-500 mt-1">
                      {m.bookings.length}{' '}
                      {language === 'hi' ? 'आवंटन पत्र / बुकिंग्स' : 'Allotments'} •{' '}
                      {m.roomsCount} {language === 'hi' ? 'कक्ष दिवस' : 'Room Days'}
                    </p>
                  </div>
                </div>

                {/* Right: Rent & Progress & Actions (Print Specific Month + Expand Trigger) */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between sm:justify-end gap-2.5 sm:gap-4 w-full sm:w-auto pt-2.5 sm:pt-0 border-t border-slate-100 sm:border-0">
                  {/* Visual Bar Indicator */}
                  <div className="hidden md:flex flex-col items-end w-28 shrink-0">
                    <div className="flex items-center gap-1 text-[11px] text-slate-400 font-medium">
                      <span>{peakPct}% {language === 'hi' ? 'चरम का' : 'of peak'}</span>
                    </div>
                    <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden mt-1">
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${
                          isCurrent
                            ? 'bg-amber-500'
                            : isLast
                            ? 'bg-purple-500'
                            : 'bg-indigo-500'
                        }`}
                        style={{ width: `${peakPct}%` }}
                      />
                    </div>
                  </div>

                  {/* Revenue Amount & Breakdown */}
                  <div className="text-left sm:text-right min-w-0 flex-1 sm:flex-initial">
                    <div className="text-base sm:text-lg font-bold text-slate-900 tracking-tight tabular-nums">
                      ₹{m.grandTotal.toLocaleString('en-IN')}
                    </div>
                    <div className="text-[10.5px] sm:text-[11px] text-slate-500 font-medium leading-relaxed flex flex-wrap items-center sm:justify-end gap-x-1 gap-y-0.5 mt-0.5">
                      <span>{language === 'hi' ? 'कमरा' : 'Rent'}: ₹{m.totalRent.toLocaleString('en-IN')}</span>
                      <span className="text-blue-700 font-semibold">({language === 'hi' ? 'बैंक' : 'Bank'}: ₹{m.totalBankRent.toLocaleString('en-IN')}</span>
                      <span className="text-slate-400">|</span>
                      <span className="text-emerald-700 font-semibold">{language === 'hi' ? 'नकद' : 'Cash'}: ₹{m.totalCashRent.toLocaleString('en-IN')})</span>
                      <span>• {language === 'hi' ? 'भोजन' : 'Food'}: ₹{m.totalFood.toLocaleString('en-IN')}</span>
                      {m.totalExpenditure > 0 && (
                        <span className="text-rose-600 font-semibold"> • {language === 'hi' ? 'खर्च' : 'Exp'}: -₹{m.totalExpenditure.toLocaleString('en-IN')}</span>
                      )}
                    </div>
                  </div>

                  {/* Actions: Direct PDF/Print & Expand */}
                  <div className="flex items-center justify-end gap-1.5 shrink-0 self-end sm:self-center">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handlePrint(m.monthKey);
                      }}
                      className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 hover:text-slate-950 border border-slate-200 text-xs font-bold transition shadow-2xs active:scale-95 cursor-pointer"
                      title={language === 'hi' ? `${monthHindi} की आधिकारिक स्टेटमेंट प्रिंट या डाउनलोड करें` : `Print or download statement for ${monthEnglish}`}
                    >
                      <Printer className="w-3.5 h-3.5 text-slate-600" />
                      <span className="text-xs">{language === 'hi' ? 'PDF/प्रिंट' : 'PDF/Print'}</span>
                    </button>

                    {/* Expand Accordion Button */}
                    <button
                      type="button"
                      className="p-2 rounded-xl bg-slate-100 text-slate-600 hover:bg-slate-200 transition cursor-pointer"
                      aria-label="Expand Month Details"
                    >
                      {isExpanded ? (
                        <ChevronUp className="w-4 h-4" />
                      ) : (
                        <ChevronDown className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>
              </div>

              {/* Expandable Allotment Letters Table for this Month */}
              {isExpanded && (
                <div className="border-t border-slate-200/90 bg-slate-50/50 p-4 sm:p-5 animate-in fade-in duration-200">
                  <div className="flex items-center justify-between mb-3 px-1">
                    <span className="text-xs sm:text-sm font-bold text-slate-800">
                      {language === 'hi'
                        ? `${monthHindi} के सभी आवंटन विवरण (${m.bookings.length}) • कुल संग्रह: ₹${m.grandTotal.toLocaleString('en-IN')}`
                        : `All Bookings for ${monthEnglish} (${m.bookings.length}) • Total: ₹${m.grandTotal.toLocaleString('en-IN')}`}
                    </span>
                    <button
                      type="button"
                      onClick={() => handlePrint(m.monthKey)}
                      className="text-xs font-bold text-amber-700 hover:text-amber-800 hover:underline flex items-center gap-1"
                    >
                      <Printer className="w-3 h-3" />
                      <span>{language === 'hi' ? `केवल ${monthHindi} का विवरण प्रिंट करें` : `Print only ${monthEnglish}`}</span>
                    </button>
                  </div>

                  <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-2xs">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="bg-slate-100/90 text-slate-700 border-b border-slate-200 font-bold">
                          <th className="py-3 px-3.5 whitespace-nowrap">
                            {language === 'hi' ? 'दिनांक' : 'Date'}
                          </th>
                          <th className="py-3 px-2.5 whitespace-nowrap">
                            {language === 'hi' ? 'पत्र सं०' : 'Dispatch'}
                          </th>
                          <th className="py-3 px-3.5">
                            {language === 'hi' ? 'अतिथि / अधिकारी' : 'Officer / Guest'}
                          </th>
                          <th className="py-3 px-2.5 whitespace-nowrap">
                            {language === 'hi' ? 'आवंटित सुइट' : 'Suites'}
                          </th>
                          <th className="py-3 px-2.5 text-right whitespace-nowrap">
                            {language === 'hi' ? 'कमरा किराया' : 'Room Rent'}
                          </th>
                          <th className="py-3 px-2.5 text-right whitespace-nowrap">
                            {language === 'hi' ? 'भोजन संग्रह' : 'Food'}
                          </th>
                          <th className="py-3 px-2.5 text-right whitespace-nowrap text-rose-700">
                            {language === 'hi' ? 'व्यय कटौती' : 'Expenditure'}
                          </th>
                          <th className="py-3 px-3 text-right whitespace-nowrap">
                            {language === 'hi' ? 'शुद्ध संग्रह' : 'Net Total'}
                          </th>
                          <th className="py-3 px-2.5 text-center whitespace-nowrap">
                            {language === 'hi' ? 'स्थिति' : 'Status'}
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(() => {
                          const q = deferredSearch.toLowerCase().trim();
                          const monthMatchesQuery =
                            !q ||
                            monthHindi.toLowerCase().includes(q) ||
                            monthEnglish.toLowerCase().includes(q) ||
                            m.monthKey.includes(q);
                          const rowsToShow =
                            monthMatchesQuery
                              ? m.bookings
                              : m.bookings.filter(
                                  (b) =>
                                    (b.guest_name || '').toLowerCase().includes(q) ||
                                    (b.mobile_number || '').includes(q) ||
                                    (b.reference || '').toLowerCase().includes(q) ||
                                    (b.dispatch_no || '').toLowerCase().includes(q)
                                );
                          return rowsToShow.map((b) => {
                          const isPrimary = isPrimaryForStayCharges(b);
                          const rent = calculateBookingRent(b);
                          const food = isPrimary ? calculateBookingFoodAmount(b) : 0;
                          const exp = isPrimary ? calculateBookingExpenditure(b) : 0;
                          const gross = rent + food;
                          const net = gross <= 0 ? 0 : Math.max(0, gross - exp);
                          const suits = getBookingSuitsList(b).join(', ');
                          const dispatchNo =
                            b.dispatch_no || extractDispatchNoFromNotes(b.notes) || '-';
                          const payMode = b.payment_mode || extractPaymentModeFromNotes(b.notes) || 'CASH';

                          return (
                            <tr
                              key={b.id}
                              onClick={() => onSelectBooking && onSelectBooking(b)}
                              className="hover:bg-amber-50/50 transition cursor-pointer group"
                            >
                              <td className="py-3 px-3.5 font-semibold text-slate-900 whitespace-nowrap">
                                <div>{b.booking_date}</div>
                                {isHourlyBooking(b) && (
                                  <div className="text-[10px] text-amber-800 font-bold bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200 mt-0.5 inline-block">
                                    {b.check_in_time || '10:00'} - {b.check_out_time || '14:00'} ({b.stay_hours || 2}h)
                                  </div>
                                )}
                              </td>
                              <td className="py-3 px-2.5 font-bold text-slate-600 whitespace-nowrap">
                                {dispatchNo !== '-' ? `#${dispatchNo}` : '-'}
                              </td>
                              <td className="py-3 px-3.5">
                                <div className="font-bold text-slate-900 group-hover:text-amber-900 transition">
                                  {formatGuestDisplayName(b.guest_name || '')}
                                </div>
                                {b.reference && (
                                  <div className="text-[11px] text-slate-500 truncate max-w-md">
                                    {b.reference}
                                  </div>
                                )}
                                {b.mobile_number && (
                                  <div className="text-[11px] font-mono font-semibold text-slate-700 mt-0.5">
                                    {language === 'hi' ? 'मो०:' : 'Mob:'} {b.mobile_number}
                                  </div>
                                )}
                              </td>
                              <td className="py-3 px-2.5 font-medium text-slate-700 whitespace-nowrap">
                                <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-800 text-xs font-semibold border border-slate-200">
                                  {suits}
                                </span>
                              </td>
                              <td className="py-3 px-2.5 text-right font-medium text-slate-800 tabular-nums whitespace-nowrap">
                                ₹{rent.toLocaleString('en-IN')}
                              </td>
                              <td className="py-3 px-2.5 text-right font-medium text-blue-700 tabular-nums whitespace-nowrap">
                                {food > 0 ? `₹${food.toLocaleString('en-IN')}` : '-'}
                              </td>
                              <td className="py-3 px-2.5 text-right font-medium text-rose-700 tabular-nums whitespace-nowrap">
                                {exp > 0 ? `-₹${exp.toLocaleString('en-IN')}` : '-'}
                              </td>
                              <td className="py-3 px-3 text-right font-bold text-slate-900 tabular-nums whitespace-nowrap">
                                ₹{net.toLocaleString('en-IN')}
                              </td>
                              <td className="py-3 px-2.5 text-center whitespace-nowrap">
                                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                                  <span>{language === 'hi' ? (b.status === 'CHECKED_IN' ? 'उपस्थित' : (b.status === 'CHECKED_OUT' ? 'चेक-आउट' : (b.status === 'CANCELLED' ? 'निरस्त' : 'आरक्षित'))) : (b.status || 'CONFIRMED')}</span>
                                  <span className="text-[9px] text-slate-500">({payMode === 'CASH' ? (language === 'hi' ? 'नकद' : 'CASH') : payMode})</span>
                                </span>
                              </td>
                            </tr>
                          );
                        });
                        })()}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          );
        })}

        {filteredMonths.length === 0 && (
          <div className="text-center py-12 bg-white rounded-2xl border border-slate-200">
            <FileText className="w-10 h-10 text-slate-400 mx-auto mb-3" />
            <p className="text-base font-bold text-slate-700">{language === 'hi' ? 'कोई रिकॉर्ड नहीं मिला' : 'No records found'}</p>
            <p className="text-xs text-slate-500 mt-1">{language === 'hi' ? 'खोज शब्द बदल कर पुनः प्रयास करें' : 'Try adjusting your search criteria'}</p>
          </div>
        )}
      </div>

      {/* Page Footer Note */}
      <div className="text-center text-xs text-slate-400 py-3">
        {language === 'hi' ? 'पुलिस ऑफिसर्स गेस्ट हाउस (POGH AYD), अयोध्या • सम्पूर्ण संकलित किराया:' : 'Police Officers Guest House (POGH AYD), Ayodhya • Total Collected Rent:'} ₹{overallStats.grandTotal.toLocaleString('en-IN')}
      </div>

      {/* ========================================================================= */}
      {/* DYNAMIC PRINTABLE STATEMENT CONTAINER (Captured by printDocumentDirectly) */}
      {/* Redesigned: 100% Ink-Saver, Pure White, Official UP Police Register Format */}
      {/* ========================================================================= */}
      <div
        ref={printRef}
        style={{
          position: 'fixed',
          left: '-99999px',
          top: 0,
          width: '100%',
          maxWidth: '1080px',
          background: '#FFFFFF',
          zIndex: -100,
          opacity: 1,
          visibility: 'visible',
          pointerEvents: 'none',
        }}
        aria-hidden="true"
      >
        <div style={{ padding: '12px 14px', background: '#FFFFFF', color: '#000000', fontFamily: `var(--font-hindi), 'Noto Sans Devanagari', 'Mukta', 'Nirmala UI', 'Mangal', 'Segoe UI', Arial, sans-serif`, fontSize: '11px', lineHeight: 1.35 }}>
          
          {/* 1. Official Letterhead Header (Symmetrical: Logos at Extreme Sides, Heading in Dead Center) */}
          <div style={{ borderBottom: '2px solid #000000', paddingBottom: '8px', marginBottom: '8px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', marginBottom: '4px' }}>
              {/* Left Logo */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/up_police_logo.png"
                alt="UP Police"
                style={{ width: '50px', height: '50px', objectFit: 'contain', display: 'block', flexShrink: 0 }}
              />

              {/* Center Heading */}
              <div style={{ textAlign: 'center', flex: 1, padding: '0 12px' }}>
                <div style={{ fontSize: '18px', fontWeight: 900, color: '#000000', textTransform: 'uppercase', lineHeight: 1.2 }}>
                  कार्यालय वरिष्ठ पुलिस अधीक्षक, जनपद अयोध्या
                </div>
                <div style={{ fontSize: '14px', fontWeight: 700, color: '#000000', marginTop: '2px', lineHeight: 1.25 }}>
                  पुलिस ऑफिसर्स गेस्ट हाउस (POGH AYD), सिविल लाइंस, अयोध्या (उ0प्र0)
                </div>
                <div style={{ fontSize: '13px', fontWeight: 800, color: '#000000', marginTop: '2px', textDecoration: 'underline' }}>
                  {singleMonthPrintData
                    ? `मासिक किराया संग्रह, मेस भोजन एवं व्यय विवरण आख्या — माह: ${formatMonthKey(singleMonthPrintData.monthKey, 'hi')}`
                    : 'माह-वार किराया संग्रह, मेस एवं व्यय विवरण आख्या (समस्त सत्र)'}
                </div>
              </div>

              {/* Right Logo */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/up_police_logo.png"
                alt="UP Police"
                style={{ width: '50px', height: '50px', objectFit: 'contain', display: 'block', flexShrink: 0 }}
              />
            </div>

            {/* Sub-bar: Reference & Dates */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '6px', fontSize: '11px', fontWeight: 600, color: '#000000' }}>
              <span>
                विवरण माह: <strong>{singleMonthPrintData ? `${formatMonthKey(singleMonthPrintData.monthKey, 'hi')} (${singleMonthPrintData.monthKey})` : 'समस्त सक्रिय आवंटन'}</strong>
              </span>
              <span>पत्रांक: POGH/लेखा-{singleMonthPrintData ? singleMonthPrintData.monthKey : 'समस्त'}</span>
              <span>आख्या मुद्रण दिनांक: {formatToHindiDate(new Date())}</span>
            </div>
          </div>

          {/* =================================================================== */}
          {/* CASE A: SINGLE MONTH SPECIFIC PRINT (विशिष्ट माह आख्या)              */}
          {/* =================================================================== */}
          {singleMonthPrintData ? (
            <div>
              {/* Ink-Saver Official Summary Strip (Current Month) */}
              <div style={{ border: '1.5px solid #000000', padding: '5px 8px', marginBottom: '4px', background: '#FFFFFF', fontSize: '11px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '3px' }}>
                <span><strong>चालू माह ({formatMonthKey(singleMonthPrintData.monthKey, 'hi')}) कुल आवंटन:</strong> {singleMonthPrintData.bookings.length} पत्र ({singleMonthPrintData.roomsCount} कक्ष दिवस)</span>
                <span>|</span>
                <span><strong>कमरा:</strong> ₹{singleMonthPrintData.totalRent.toLocaleString('en-IN')} (बैंक: ₹{singleMonthPrintData.totalBankRent.toLocaleString('en-IN')} | नकद: ₹{singleMonthPrintData.totalCashRent.toLocaleString('en-IN')})</span>
                <span>|</span>
                <span><strong>भोजन:</strong> ₹{singleMonthPrintData.totalFood.toLocaleString('en-IN')} (बैंक: ₹{singleMonthPrintData.totalBankFood.toLocaleString('en-IN')} | नकद: ₹{singleMonthPrintData.totalCashFood.toLocaleString('en-IN')})</span>
                <span>|</span>
                <span><strong>व्यय:</strong> ₹{singleMonthPrintData.totalExpenditure.toLocaleString('en-IN')} (बैंक: ₹{singleMonthPrintData.totalBankExp.toLocaleString('en-IN')} | नकद: ₹{singleMonthPrintData.totalCashExp.toLocaleString('en-IN')})</span>
                <span>|</span>
                <span><strong>शुद्ध संग्रह:</strong> ₹{singleMonthPrintData.grandTotal.toLocaleString('en-IN')}</span>
              </div>

              {/* Last Month & Cumulative All-Prior Carry-Forward Strip */}
              {(() => {
                const priorAllMonths = monthlyData.filter((m) => m.monthKey < singleMonthPrintData.monthKey);
                const allPriorCashCollected = priorAllMonths.reduce((s, m) => s + m.totalCashRent + m.totalCashFood, 0);
                const allPriorCashExp = priorAllMonths.reduce((s, m) => s + m.totalCashExp, 0);
                const cumulativePriorCashInHand = Math.max(0, allPriorCashCollected - allPriorCashExp);

                const prevGross = prevMonthPrintData ? prevMonthPrintData.totalRent + prevMonthPrintData.totalFood : 0;
                const prevExp = prevMonthPrintData ? prevMonthPrintData.totalExpenditure : 0;
                const prevCashCollected = prevMonthPrintData ? prevMonthPrintData.totalCashRent + prevMonthPrintData.totalCashFood : 0;
                const prevCashExp = prevMonthPrintData ? prevMonthPrintData.totalCashExp : 0;
                const prevCashInHand = prevMonthPrintData ? Math.max(0, prevCashCollected - prevCashExp) : 0;
                const prevMonthLabel = prevMonthPrintData ? formatMonthKey(prevMonthPrintData.monthKey, 'hi') : 'विगत माह (प्रारंभिक सत्र)';

                const currCashCollected = singleMonthPrintData.totalCashRent + singleMonthPrintData.totalCashFood;
                const currCashExp = singleMonthPrintData.totalCashExp;
                const currCashInHand = Math.max(0, currCashCollected - currCashExp);
                const totalInHandNow = Math.max(0, (allPriorCashCollected + currCashCollected) - (allPriorCashExp + currCashExp));

                return (
                  <div style={{ border: '1.5px solid #000000', borderTop: 'none', padding: '4px 8px', marginBottom: '8px', background: '#f8fafc', fontSize: '10.5px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '4px' }}>
                    <span>
                      <strong>विगत माह ({prevMonthLabel}) स्थिति:</strong> कुल रुपया मिला: <strong>₹{prevGross.toLocaleString('en-IN')}</strong> | कुल खर्चा: <strong>₹{prevExp.toLocaleString('en-IN')}</strong> | <strong>मासिक नकद अवशेष: ₹{prevCashInHand.toLocaleString('en-IN')}</strong> (समस्त पूर्व संचयी नकद: ₹{cumulativePriorCashInHand.toLocaleString('en-IN')})
                    </span>
                    <span>|</span>
                    <span>
                      <strong>कुल संचयी हस्तगत नकद (पूर्व समस्त + चालू): ₹{totalInHandNow.toLocaleString('en-IN')}</strong>
                    </span>
                    <span>|</span>
                    <span style={{ fontSize: '11px', fontWeight: 900, background: '#FFFFFF', padding: '1px 6px', border: '1px solid #000000' }}>
                      <strong>वर्तमान लाइव बैंक खाता अवशेष: ₹{bankRecord.current_balance.toLocaleString('en-IN')}</strong>
                    </span>
                  </div>
                );
              })()}

              {/* Single Month Allotment Table */}
              <div style={{ marginBottom: '10px' }}>
                <div style={{ fontSize: '12px', fontWeight: 800, color: '#000000', marginBottom: '4px', textTransform: 'uppercase' }}>
                  दैनिक आवंटन, कमरा किराया, मेस भोजन एवं व्यय विवरण तालिका:
                </div>

                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '10.5px', background: '#FFFFFF', tableLayout: 'fixed' }}>
                  <thead>
                    <tr style={{ background: '#f8fafc', color: '#000000', fontSize: '11px' }}>
                      <th rowSpan={2} style={{ padding: '4px 2px', border: '1.5px solid #000000', width: '28px', textAlign: 'center', fontWeight: 800, verticalAlign: 'middle' }}>क्र०</th>
                      <th rowSpan={2} style={{ padding: '4px 5px', border: '1.5px solid #000000', width: '190px', textAlign: 'left', fontWeight: 800, verticalAlign: 'middle' }}>अधिकारी का नाम, पद / संदर्भ</th>
                      <th rowSpan={2} style={{ padding: '4px 3px', border: '1.5px solid #000000', width: '80px', textAlign: 'center', fontWeight: 800, verticalAlign: 'middle' }}>आवंटित सुइट</th>
                      <th rowSpan={2} style={{ padding: '4px 2px', border: '1.5px solid #000000', width: '70px', textAlign: 'center', fontWeight: 800, verticalAlign: 'middle' }}>चेक-इन</th>
                      <th rowSpan={2} style={{ padding: '4px 2px', border: '1.5px solid #000000', width: '70px', textAlign: 'center', fontWeight: 800, verticalAlign: 'middle' }}>चेक-आउट</th>
                      
                      {/* बैंक सेक्शन */}
                      <th colSpan={3} style={{ padding: '4px 2px', border: '1.5px solid #000000', textAlign: 'center', fontWeight: 800, verticalAlign: 'middle', background: '#f1f5f9' }}>
                        बैंक / ऑनलाइन (BANK)
                      </th>
                      
                      {/* नकद सेक्शन */}
                      <th colSpan={3} style={{ padding: '4px 2px', border: '1.5px solid #000000', textAlign: 'center', fontWeight: 800, verticalAlign: 'middle', background: '#f8fafc' }}>
                        नकद / हस्तगत (CASH)
                      </th>
                      
                      <th rowSpan={2} style={{ padding: '4px 3px', border: '1.5px solid #000000', width: '68px', textAlign: 'right', fontWeight: 800, verticalAlign: 'middle' }}>शुद्ध संग्रह</th>
                    </tr>
                    <tr style={{ background: '#f8fafc', color: '#000000', fontSize: '10.5px' }}>
                      {/* बैंक सब-कॉलम्स */}
                      <th style={{ padding: '3px 2px', border: '1.5px solid #000000', width: '48px', textAlign: 'right', fontWeight: 800, background: '#f1f5f9' }}>कमरा</th>
                      <th style={{ padding: '3px 2px', border: '1.5px solid #000000', width: '44px', textAlign: 'right', fontWeight: 800, background: '#f1f5f9' }}>भोजन</th>
                      <th style={{ padding: '3px 2px', border: '1.5px solid #000000', width: '46px', textAlign: 'right', fontWeight: 800, background: '#f1f5f9' }}>व्यय</th>
                      
                      {/* नकद सब-कॉलम्स */}
                      <th style={{ padding: '3px 2px', border: '1.5px solid #000000', width: '48px', textAlign: 'right', fontWeight: 800 }}>कमरा</th>
                      <th style={{ padding: '3px 2px', border: '1.5px solid #000000', width: '44px', textAlign: 'right', fontWeight: 800 }}>भोजन</th>
                      <th style={{ padding: '3px 2px', border: '1.5px solid #000000', width: '46px', textAlign: 'right', fontWeight: 800 }}>व्यय</th>
                    </tr>
                  </thead>
                  <tbody>
                    {singleMonthPrintData.bookings.map((b, idx) => {
                      const isPrimary = isPrimaryForStayCharges(b);
                      const rent = calculateBookingRent(b);
                      const food = isPrimary ? calculateBookingFoodAmount(b) : 0;
                      const exp = isPrimary ? calculateBookingExpenditure(b) : 0;
                      const gross = rent + food;
                      const net = gross <= 0 ? 0 : Math.max(0, gross - exp);
                      const suits = formatSuitsDisplay(getBookingSuitsList(b));
                      const paySplit = getBookingPaymentSplit(b, isPrimary);

                      // Check-in & Check-out date and time
                      const meta = parseBookingMeta(b.notes);
                      const cinDate = meta.checkInDate || extractCheckInDateFromNotes(b.notes) || b.booking_date || '';
                      const coutDate = meta.checkOutDate || extractCheckOutDateFromNotes(b.notes) || b.booking_date || '';
                      const cinTime = b.check_in_time || meta.checkInTime || '12:00 PM';
                      const coutTime = b.check_out_time || meta.checkOutTime || '12:00 PM';

                      const cinParts = cinDate.split('-');
                      const cinShort = cinParts.length === 3 ? `${cinParts[2]}/${cinParts[1]}/${cinParts[0].slice(2)}` : cinDate;
                      const coutParts = coutDate.split('-');
                      const coutShort = coutParts.length === 3 ? `${coutParts[2]}/${coutParts[1]}/${coutParts[0].slice(2)}` : coutDate;

                      return (
                        <tr key={`print-single-${b.id}`} style={{ background: '#FFFFFF' }}>
                          <td style={{ padding: '4px 2px', border: '1px solid #000000', textAlign: 'center', fontWeight: 700, fontSize: '10.5px' }}>{idx + 1}</td>
                          <td style={{ padding: '4px 5px', border: '1px solid #000000', overflow: 'hidden' }}>
                            <div style={{ fontWeight: 800, color: '#000000', fontSize: '11px', lineHeight: 1.25 }}>
                              {formatGuestDisplayName(b.guest_name || '')}
                              {b.reference && <span style={{ fontWeight: 600, fontSize: '10px', color: '#000000' }}> ({b.reference})</span>}
                            </div>
                            {b.mobile_number && (
                              <div style={{ color: '#000000', fontSize: '9.5px', fontWeight: 700, marginTop: '2px', letterSpacing: '0.2px' }}>
                                मो० {b.mobile_number}
                              </div>
                            )}
                          </td>
                          <td style={{ padding: '4px 3px', border: '1px solid #000000', textAlign: 'center', fontSize: '10px', fontWeight: 600, lineHeight: 1.2, wordBreak: 'break-word' }}>
                            {suits}
                          </td>
                          <td style={{ padding: '4px 2px', border: '1px solid #000000', textAlign: 'center', fontSize: '10px' }}>
                            <div style={{ fontWeight: 800, color: '#000000' }}>{cinShort}</div>
                            <div style={{ color: '#000000', fontSize: '9px', fontWeight: 600 }}>{cinTime}</div>
                          </td>
                          <td style={{ padding: '4px 2px', border: '1px solid #000000', textAlign: 'center', fontSize: '10px' }}>
                            <div style={{ fontWeight: 800, color: '#000000' }}>{coutShort}</div>
                            <div style={{ color: '#000000', fontSize: '9px', fontWeight: 600 }}>{coutTime}</div>
                          </td>

                          {/* बैंक पक्ष (कमरा, भोजन, व्यय) */}
                          <td style={{ padding: '4px 2px', border: '1px solid #000000', textAlign: 'right', fontWeight: 700, color: '#000000', fontSize: '10.5px', letterSpacing: '-0.2px', whiteSpace: 'nowrap', background: '#fafbfc' }}>
                            ₹{paySplit.bankRent > 0 ? paySplit.bankRent.toLocaleString('en-IN') : '0'}
                          </td>
                          <td style={{ padding: '4px 2px', border: '1px solid #000000', textAlign: 'right', fontWeight: 700, color: '#000000', fontSize: '10.5px', letterSpacing: '-0.2px', whiteSpace: 'nowrap', background: '#fafbfc' }}>
                            ₹{paySplit.bankFood > 0 ? paySplit.bankFood.toLocaleString('en-IN') : '0'}
                          </td>
                          <td style={{ padding: '4px 2px', border: '1px solid #000000', textAlign: 'right', fontWeight: 700, color: '#000000', fontSize: '10.5px', letterSpacing: '-0.2px', whiteSpace: 'nowrap', background: '#fafbfc' }}>
                            {paySplit.bankExp > 0 ? `-₹${paySplit.bankExp.toLocaleString('en-IN')}` : '₹0'}
                          </td>

                          {/* नकद पक्ष (कमरा, भोजन, व्यय) */}
                          <td style={{ padding: '4px 2px', border: '1px solid #000000', textAlign: 'right', fontWeight: 700, color: '#000000', fontSize: '10.5px', letterSpacing: '-0.2px', whiteSpace: 'nowrap' }}>
                            ₹{paySplit.cashRent > 0 ? paySplit.cashRent.toLocaleString('en-IN') : '0'}
                          </td>
                          <td style={{ padding: '4px 2px', border: '1px solid #000000', textAlign: 'right', fontWeight: 700, color: '#000000', fontSize: '10.5px', letterSpacing: '-0.2px', whiteSpace: 'nowrap' }}>
                            ₹{paySplit.cashFood > 0 ? paySplit.cashFood.toLocaleString('en-IN') : '0'}
                          </td>
                          <td style={{ padding: '4px 2px', border: '1px solid #000000', textAlign: 'right', fontWeight: 700, color: '#000000', fontSize: '10.5px', letterSpacing: '-0.2px', whiteSpace: 'nowrap' }}>
                            {paySplit.cashExp > 0 ? `-₹${paySplit.cashExp.toLocaleString('en-IN')}` : '₹0'}
                          </td>

                          {/* शुद्ध संग्रह */}
                          <td style={{ padding: '4px 3px', border: '1px solid #000000', textAlign: 'right', fontWeight: 900, color: '#000000', fontSize: '11.5px', letterSpacing: '-0.2px', whiteSpace: 'nowrap' }}>
                            ₹{net.toLocaleString('en-IN')}
                          </td>
                        </tr>
                      );
                    })}

                    {/* Official Total Row (Double bottom border, bold black text) */}
                    <tr style={{ background: '#FFFFFF', fontWeight: 900, fontSize: '11.5px' }}>
                      <td colSpan={2} style={{ padding: '5px 4px', borderTop: '2px solid #000000', borderBottom: '3px double #000000', borderLeft: '1.5px solid #000000', borderRight: '1px solid #000000', textAlign: 'center' }}>
                        कुल योग (TOTAL COLLECTION — {formatMonthKey(singleMonthPrintData.monthKey, 'hi')})
                      </td>
                      <td style={{ padding: '5px 2px', borderTop: '2px solid #000000', borderBottom: '3px double #000000', borderRight: '1px solid #000000', textAlign: 'center' }}>
                        {singleMonthPrintData.roomsCount} कक्ष
                      </td>
                      <td colSpan={2} style={{ padding: '5px 2px', borderTop: '2px solid #000000', borderBottom: '3px double #000000', borderRight: '1px solid #000000', textAlign: 'center', fontSize: '10.5px' }}>
                        {singleMonthPrintData.bookings.length} पत्र
                      </td>

                      {/* बैंक योग (कमरा, भोजन, व्यय) */}
                      <td style={{ padding: '5px 2px', borderTop: '2px solid #000000', borderBottom: '3px double #000000', borderRight: '1px solid #000000', textAlign: 'right', fontSize: '10.5px', letterSpacing: '-0.2px', color: '#000000', background: '#fafbfc' }}>
                        ₹{singleMonthPrintData.totalBankRent.toLocaleString('en-IN')}
                      </td>
                      <td style={{ padding: '5px 2px', borderTop: '2px solid #000000', borderBottom: '3px double #000000', borderRight: '1px solid #000000', textAlign: 'right', fontSize: '10.5px', letterSpacing: '-0.2px', color: '#000000', background: '#fafbfc' }}>
                        ₹{singleMonthPrintData.totalBankFood.toLocaleString('en-IN')}
                      </td>
                      <td style={{ padding: '5px 2px', borderTop: '2px solid #000000', borderBottom: '3px double #000000', borderRight: '1px solid #000000', textAlign: 'right', fontSize: '10.5px', letterSpacing: '-0.2px', color: '#000000', background: '#fafbfc' }}>
                        -₹{singleMonthPrintData.totalBankExp.toLocaleString('en-IN')}
                      </td>

                      {/* नकद योग (कमरा, भोजन, व्यय) */}
                      <td style={{ padding: '5px 2px', borderTop: '2px solid #000000', borderBottom: '3px double #000000', borderRight: '1px solid #000000', textAlign: 'right', fontSize: '10.5px', letterSpacing: '-0.2px', color: '#000000' }}>
                        ₹{singleMonthPrintData.totalCashRent.toLocaleString('en-IN')}
                      </td>
                      <td style={{ padding: '5px 2px', borderTop: '2px solid #000000', borderBottom: '3px double #000000', borderRight: '1px solid #000000', textAlign: 'right', fontSize: '10.5px', letterSpacing: '-0.2px', color: '#000000' }}>
                        ₹{singleMonthPrintData.totalCashFood.toLocaleString('en-IN')}
                      </td>
                      <td style={{ padding: '5px 2px', borderTop: '2px solid #000000', borderBottom: '3px double #000000', borderRight: '1px solid #000000', textAlign: 'right', fontSize: '10.5px', letterSpacing: '-0.2px', color: '#000000' }}>
                        -₹{singleMonthPrintData.totalCashExp.toLocaleString('en-IN')}
                      </td>

                      {/* शुद्ध संग्रह योग */}
                      <td style={{ padding: '5px 3px', borderTop: '2px solid #000000', borderBottom: '3px double #000000', borderRight: '1.5px solid #000000', textAlign: 'right', fontSize: '12px', letterSpacing: '-0.2px', color: '#000000' }}>
                        ₹{singleMonthPrintData.grandTotal.toLocaleString('en-IN')}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* ================================================================= */}
              {/* राजकीय वित्तीय समाधान एवं अवशेष सार (EXECUTIVE FINANCIAL SUMMARY)  */}
              {/* Official 3-tier Reconciliation: Last Month, Current Month & Total  */}
              {/* ================================================================= */}
              {(() => {
                // Current Month Metrics
                const currRent = singleMonthPrintData.totalRent;
                const currFood = singleMonthPrintData.totalFood;
                const currGross = currRent + currFood;
                const currExp = singleMonthPrintData.totalExpenditure;
                const currBankExp = singleMonthPrintData.totalBankExp;
                const currCashExp = singleMonthPrintData.totalCashExp;
                const currCashCollected = singleMonthPrintData.totalCashRent + singleMonthPrintData.totalCashFood;
                const currCashInHand = Math.max(0, currCashCollected - currCashExp);
                const currNet = singleMonthPrintData.grandTotal;
                const currMonthName = formatMonthKey(singleMonthPrintData.monthKey, 'hi');

                // Previous Month Metrics (Last Month Display) + Cumulative All-Prior Months
                const priorAllMonths = monthlyData.filter((m) => m.monthKey < singleMonthPrintData.monthKey);
                const allPriorCashCollected = priorAllMonths.reduce((s, m) => s + m.totalCashRent + m.totalCashFood, 0);
                const allPriorCashExp = priorAllMonths.reduce((s, m) => s + m.totalCashExp, 0);
                const cumulativePriorCashInHand = Math.max(0, allPriorCashCollected - allPriorCashExp);
                const cumulativePriorNet = Math.max(
                  0,
                  priorAllMonths.reduce((s, m) => s + m.totalRent + m.totalFood - m.totalExpenditure, 0)
                );

                const prevRent = prevMonthPrintData ? prevMonthPrintData.totalRent : 0;
                const prevFood = prevMonthPrintData ? prevMonthPrintData.totalFood : 0;
                const prevGross = prevRent + prevFood;
                const prevExp = prevMonthPrintData ? prevMonthPrintData.totalExpenditure : 0;
                const prevBankExp = prevMonthPrintData ? prevMonthPrintData.totalBankExp : 0;
                const prevCashExp = prevMonthPrintData ? prevMonthPrintData.totalCashExp : 0;
                const prevCashCollected = prevMonthPrintData ? prevMonthPrintData.totalCashRent + prevMonthPrintData.totalCashFood : 0;
                const prevCashInHand = prevMonthPrintData ? Math.max(0, prevCashCollected - prevCashExp) : 0;
                const prevNet = prevMonthPrintData ? prevMonthPrintData.grandTotal : 0;
                const prevMonthName = prevMonthPrintData ? formatMonthKey(prevMonthPrintData.monthKey, 'hi') : 'विगत माह (प्रारंभिक सत्र)';

                const cumulativeNet = Math.max(0, cumulativePriorNet + (currGross - currExp));
                const totalInHandNow = Math.max(0, (allPriorCashCollected + currCashCollected) - (allPriorCashExp + currCashExp));
                const totalLiquidNow = totalInHandNow + bankRecord.current_balance;

                return (
                  <div style={{ marginTop: '8px', border: '1.5px solid #000000', padding: '6px 10px', background: '#FFFFFF', fontSize: '10.5px' }}>
                    <div data-pdf-block="true" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1.5px solid #000000', paddingBottom: '4px', marginBottom: '6px', fontWeight: 800, fontSize: '11.5px' }}>
                      <span>राजकीय वित्तीय समाधान, विगत अवशेष एवं चालू माह लेखा सार (माह: {currMonthName}):</span>
                      <span>पत्रांक: POGH/लेखा-{singleMonthPrintData.monthKey}</span>
                    </div>

                    {/* भाग (क): विगत माह लेखा एवं अवशेष */}
                    <div data-pdf-block="true" style={{ background: '#f8fafc', border: '1px solid #000000', padding: '5px 8px', marginBottom: '6px' }}>
                      <div style={{ fontWeight: 800, fontSize: '11px', color: '#000000', marginBottom: '3px', textDecoration: 'underline' }}>
                        भाग (क) — विगत माह ({prevMonthName}) का लेखा एवं पूर्व अवशेष स्थिति:
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '8px' }}>
                        <div style={{ borderRight: '1px dashed #94a3b8', paddingRight: '4px' }}>
                          <div style={{ fontWeight: 700, fontSize: '10px' }}>१. कुल मिला रुपया (सकल प्राप्ति):</div>
                          <div style={{ fontWeight: 900, fontSize: '12.5px', color: '#000000', marginTop: '1px' }}>
                            ₹{prevGross.toLocaleString('en-IN')}
                          </div>
                          <div style={{ fontSize: '8.5px', color: '#000000' }}>
                            (कमरा ₹{prevRent.toLocaleString('en-IN')} + भोजन ₹{prevFood.toLocaleString('en-IN')})
                          </div>
                        </div>

                        <div style={{ borderRight: '1px dashed #94a3b8', paddingRight: '4px' }}>
                          <div style={{ fontWeight: 700, fontSize: '10px' }}>२. कुल खर्चा हुआ (स्वीकृत व्यय):</div>
                          <div style={{ fontWeight: 900, fontSize: '12.5px', color: '#000000', marginTop: '1px' }}>
                            ₹{prevExp.toLocaleString('en-IN')}
                          </div>
                          <div style={{ fontSize: '8.5px', color: '#000000' }}>
                            (बैंक ₹{prevBankExp.toLocaleString('en-IN')} + नकद ₹{prevCashExp.toLocaleString('en-IN')})
                          </div>
                        </div>

                        <div style={{ borderRight: '1px dashed #94a3b8', paddingRight: '4px' }}>
                          <div style={{ fontWeight: 800, fontSize: '10px', color: '#000000' }}>३. पूर्व संचयी नकद (In-Hand):</div>
                          <div style={{ fontWeight: 900, fontSize: '13px', color: '#000000', marginTop: '1px' }}>
                            ₹{cumulativePriorCashInHand.toLocaleString('en-IN')}
                          </div>
                          <div style={{ fontSize: '8.5px', color: '#000000' }}>
                            (गत माह का नकद: ₹{prevCashInHand.toLocaleString('en-IN')})
                          </div>
                        </div>

                        <div>
                          <div style={{ fontWeight: 700, fontSize: '10px' }}>४. विगत शुद्ध राजकीय संग्रह:</div>
                          <div style={{ fontWeight: 900, fontSize: '12.5px', color: '#000000', marginTop: '1px' }}>
                            ₹{prevNet.toLocaleString('en-IN')}
                          </div>
                          <div style={{ fontSize: '8.5px', color: '#000000' }}>
                            (मासिक शुद्ध योग)
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* भाग (ख): चालू माह लेखा एवं लेन-देन */}
                    <div data-pdf-block="true" style={{ background: '#FFFFFF', border: '1px solid #000000', padding: '5px 8px', marginBottom: '6px' }}>
                      <div style={{ fontWeight: 800, fontSize: '11px', color: '#000000', marginBottom: '3px', textDecoration: 'underline' }}>
                        भाग (ख) — चालू माह ({currMonthName}) का लेखा एवं वित्तीय स्थिति:
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '8px' }}>
                        <div style={{ borderRight: '1px dashed #94a3b8', paddingRight: '4px' }}>
                          <div style={{ fontWeight: 700, fontSize: '10px' }}>१. चालू माह मिला रुपया:</div>
                          <div style={{ fontWeight: 900, fontSize: '12.5px', color: '#000000', marginTop: '1px' }}>
                            ₹{currGross.toLocaleString('en-IN')}
                          </div>
                          <div style={{ fontSize: '8.5px', color: '#000000' }}>
                            (कमरा ₹{currRent.toLocaleString('en-IN')} + भोजन ₹{currFood.toLocaleString('en-IN')})
                          </div>
                        </div>

                        <div style={{ borderRight: '1px dashed #94a3b8', paddingRight: '4px' }}>
                          <div style={{ fontWeight: 700, fontSize: '10px' }}>२. चालू माह खर्चा (व्यय):</div>
                          <div style={{ fontWeight: 900, fontSize: '12.5px', color: '#000000', marginTop: '1px' }}>
                            ₹{currExp.toLocaleString('en-IN')}
                          </div>
                          <div style={{ fontSize: '8.5px', color: '#000000' }}>
                            (बैंक ₹{currBankExp.toLocaleString('en-IN')} + नकद ₹{currCashExp.toLocaleString('en-IN')})
                          </div>
                        </div>

                        <div style={{ borderRight: '1px dashed #94a3b8', paddingRight: '4px' }}>
                          <div style={{ fontWeight: 800, fontSize: '10px', color: '#000000' }}>३. चालू इन-हैंड नकद अवशेष:</div>
                          <div style={{ fontWeight: 900, fontSize: '13px', color: '#000000', marginTop: '1px' }}>
                            ₹{currCashInHand.toLocaleString('en-IN')}
                          </div>
                          <div style={{ fontSize: '8.5px', color: '#000000' }}>
                            (नकद मिला ₹{currCashCollected.toLocaleString('en-IN')} - नकद खर्च ₹{currCashExp.toLocaleString('en-IN')})
                          </div>
                        </div>

                        <div>
                          <div style={{ fontWeight: 700, fontSize: '10px' }}>४. चालू शुद्ध संग्रह:</div>
                          <div style={{ fontWeight: 900, fontSize: '12.5px', color: '#000000', marginTop: '1px' }}>
                            ₹{currNet.toLocaleString('en-IN')}
                          </div>
                          <div style={{ fontSize: '8.5px', color: '#000000' }}>
                            (कुल संचयी: ₹{cumulativeNet.toLocaleString('en-IN')})
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* भाग (ग): सर्वकुल समेकित अंतिम अवशेष स्थिति */}
                    <div data-pdf-block="true" style={{ background: '#f1f5f9', border: '1.5px solid #000000', padding: '6px 8px' }}>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '10px', alignItems: 'center' }}>
                        <div style={{ borderRight: '1.5px solid #000000', paddingRight: '8px' }}>
                          <div style={{ fontWeight: 800, fontSize: '10.5px' }}>कुल हस्तगत नकद अवशेष (In-Hand):</div>
                          <div style={{ fontWeight: 900, fontSize: '14px', color: '#000000', marginTop: '1px' }}>
                            ₹{totalInHandNow.toLocaleString('en-IN')}
                          </div>
                          <div style={{ fontSize: '8.5px', color: '#000000' }}>
                            (पूर्व समस्त नकद ₹{cumulativePriorCashInHand.toLocaleString('en-IN')} + चालू नकद ₹{currCashInHand.toLocaleString('en-IN')})
                          </div>
                        </div>

                        <div style={{ borderRight: '1.5px solid #000000', paddingRight: '8px' }}>
                          <div style={{ fontWeight: 800, fontSize: '10.5px' }}>वर्तमान लाइव बैंक खाता अवशेष:</div>
                          <div style={{ fontWeight: 900, fontSize: '14px', color: '#000000', marginTop: '1px' }}>
                            ₹{bankRecord.current_balance.toLocaleString('en-IN')}
                          </div>
                          <div style={{ fontSize: '8.5px', color: '#000000' }}>
                            ({bankRecord.notes || 'पासबुक / नेट बैंकिंग अनुसार'})
                          </div>
                        </div>

                        <div>
                          <div style={{ fontWeight: 900, fontSize: '11px', textTransform: 'uppercase' }}>सर्वकुल उपलब्ध राजकीय अवशेष:</div>
                          <div style={{ fontWeight: 900, fontSize: '14.5px', color: '#000000', marginTop: '1px' }}>
                            ₹{totalLiquidNow.toLocaleString('en-IN')}
                          </div>
                          <div style={{ fontSize: '8.5px', color: '#000000' }}>
                            (कुल हस्तगत नकद + वर्तमान बैंक खाता अवशेष)
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>
          ) : (
            /* =================================================================== */
            /* CASE B: ALL MONTHS STATEMENT (समस्त माह आख्या)                     */
            /* =================================================================== */
            <div>
              {/* Ink-Saver Official Summary Strip */}
              <div style={{ border: '1.5px solid #000000', padding: '6px 10px', marginBottom: '10px', background: '#FFFFFF', fontSize: '11px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '3px' }}>
                <span><strong>कुल आवंटन:</strong> {overallStats.totalBookingsCount} पत्र ({overallStats.totalRoomsCount} कक्ष दिवस)</span>
                <span>|</span>
                <span><strong>कमरा किराया:</strong> ₹{overallStats.grandTotalRent.toLocaleString('en-IN')} (बैंक: ₹{overallStats.grandTotalBankRent.toLocaleString('en-IN')} | नकद: ₹{overallStats.grandTotalCashRent.toLocaleString('en-IN')})</span>
                <span>|</span>
                <span><strong>भोजन संग्रह:</strong> ₹{overallStats.grandTotalFood.toLocaleString('en-IN')}</span>
                <span>|</span>
                <span><strong>व्यय/खर्च:</strong> ₹{overallStats.grandTotalExpenditure.toLocaleString('en-IN')}</span>
                <span>|</span>
                <span><strong>सर्वकुल शुद्ध संग्रह:</strong> ₹{overallStats.grandTotalRevenue.toLocaleString('en-IN')}</span>
                <span>|</span>
                <span style={{ fontSize: '11.5px', fontWeight: 900, background: '#f8fafc', padding: '2px 6px', border: '1px solid #000000' }}>
                  <strong>बैंक खाता अवशेष: ₹{bankRecord.current_balance.toLocaleString('en-IN')}</strong>
                </span>
              </div>

              {/* भाग 1: माह-वार राजस्व संग्रह सारांश तालिका */}
              <div style={{ marginBottom: '18px' }}>
                <div style={{ fontSize: '12px', fontWeight: 800, color: '#000000', marginBottom: '4px', textTransform: 'uppercase' }}>
                  भाग 1: माह-वार किराया, भोजन एवं व्यय सारांश तालिका:
                </div>

                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11px', background: '#FFFFFF' }}>
                  <thead>
                    <tr style={{ background: '#f8fafc', color: '#000000', fontSize: '11px' }}>
                      <th style={{ padding: '5px 4px', borderTop: '2px solid #000000', borderBottom: '2px solid #000000', borderLeft: '1px solid #000000', borderRight: '1px solid #000000', width: '32px', textAlign: 'center', fontWeight: 800 }}>क्र०</th>
                      <th style={{ padding: '5px 6px', borderTop: '2px solid #000000', borderBottom: '2px solid #000000', borderRight: '1px solid #000000', textAlign: 'left', fontWeight: 800 }}>माह एवं वर्ष (Month & Year)</th>
                      <th style={{ padding: '5px 4px', borderTop: '2px solid #000000', borderBottom: '2px solid #000000', borderRight: '1px solid #000000', width: '60px', textAlign: 'center', fontWeight: 800 }}>कोड</th>
                      <th style={{ padding: '5px 4px', borderTop: '2px solid #000000', borderBottom: '2px solid #000000', borderRight: '1px solid #000000', width: '65px', textAlign: 'center', fontWeight: 800 }}>आवंटन पत्र</th>
                      <th style={{ padding: '5px 4px', borderTop: '2px solid #000000', borderBottom: '2px solid #000000', borderRight: '1px solid #000000', width: '60px', textAlign: 'center', fontWeight: 800 }}>कक्ष दिवस</th>
                      <th style={{ padding: '5px 6px', borderTop: '2px solid #000000', borderBottom: '2px solid #000000', borderRight: '1px solid #000000', width: '80px', textAlign: 'right', fontWeight: 800 }}>कमरा किराया</th>
                      <th style={{ padding: '5px 6px', borderTop: '2px solid #000000', borderBottom: '2px solid #000000', borderRight: '1px solid #000000', width: '75px', textAlign: 'right', fontWeight: 800 }}>भोजन संग्रह</th>
                      <th style={{ padding: '5px 6px', borderTop: '2px solid #000000', borderBottom: '2px solid #000000', borderRight: '1px solid #000000', width: '75px', textAlign: 'right', fontWeight: 800 }}>व्यय / खर्च</th>
                      <th style={{ padding: '5px 8px', borderTop: '2px solid #000000', borderBottom: '2px solid #000000', borderRight: '1px solid #000000', width: '90px', textAlign: 'right', fontWeight: 800 }}>शुद्ध संग्रह</th>
                    </tr>
                  </thead>
                  <tbody>
                    {monthlyData.map((m, idx) => {
                      const isCurrent = m.monthKey === currentMonthKey;

                      return (
                        <tr key={m.monthKey} style={{ background: '#FFFFFF' }}>
                          <td style={{ padding: '5px 4px', border: '1px solid #000000', textAlign: 'center', fontWeight: 700 }}>{idx + 1}</td>
                          <td style={{ padding: '5px 6px', border: '1px solid #000000', fontWeight: 800 }}>
                            {formatMonthKey(m.monthKey, 'hi')}
                            {isCurrent && <span style={{ marginLeft: '6px', fontSize: '10px', fontWeight: 700, color: '#000000' }}>[चालू माह]</span>}
                          </td>
                          <td style={{ padding: '5px 4px', border: '1px solid #000000', textAlign: 'center', fontWeight: 600 }}>{m.monthKey}</td>
                          <td style={{ padding: '5px 4px', border: '1px solid #000000', textAlign: 'center', fontWeight: 700 }}>{m.bookings.length}</td>
                          <td style={{ padding: '5px 4px', border: '1px solid #000000', textAlign: 'center', fontWeight: 600 }}>{m.roomsCount}</td>
                          <td style={{ padding: '5px 6px', border: '1px solid #000000', textAlign: 'right', fontWeight: 700 }}>₹{m.totalRent.toLocaleString('en-IN')}</td>
                          <td style={{ padding: '5px 6px', border: '1px solid #000000', textAlign: 'right', fontWeight: 700 }}>{m.totalFood > 0 ? `₹${m.totalFood.toLocaleString('en-IN')}` : '-'}</td>
                          <td style={{ padding: '5px 6px', border: '1px solid #000000', textAlign: 'right', fontWeight: 700 }}>{m.totalExpenditure > 0 ? `-₹${m.totalExpenditure.toLocaleString('en-IN')}` : '-'}</td>
                          <td style={{ padding: '5px 8px', border: '1px solid #000000', textAlign: 'right', fontWeight: 900 }}>₹{m.grandTotal.toLocaleString('en-IN')}</td>
                        </tr>
                      );
                    })}

                    {/* Grand Total Row */}
                    <tr style={{ background: '#FFFFFF', fontWeight: 900, fontSize: '12px' }}>
                      <td colSpan={3} style={{ padding: '6px 8px', borderTop: '2px solid #000000', borderBottom: '3px double #000000', borderLeft: '1px solid #000000', borderRight: '1px solid #000000', textAlign: 'center' }}>कुल महायोग (GRAND TOTAL)</td>
                      <td style={{ padding: '6px 4px', borderTop: '2px solid #000000', borderBottom: '3px double #000000', borderRight: '1px solid #000000', textAlign: 'center' }}>{overallStats.totalBookingsCount}</td>
                      <td style={{ padding: '6px 4px', borderTop: '2px solid #000000', borderBottom: '3px double #000000', borderRight: '1px solid #000000', textAlign: 'center' }}>{overallStats.totalRoomsCount}</td>
                      <td style={{ padding: '6px 6px', borderTop: '2px solid #000000', borderBottom: '3px double #000000', borderRight: '1px solid #000000', textAlign: 'right' }}>₹{overallStats.grandTotalRent.toLocaleString('en-IN')}</td>
                      <td style={{ padding: '6px 6px', borderTop: '2px solid #000000', borderBottom: '3px double #000000', borderRight: '1px solid #000000', textAlign: 'right' }}>₹{overallStats.grandTotalFood.toLocaleString('en-IN')}</td>
                      <td style={{ padding: '6px 6px', borderTop: '2px solid #000000', borderBottom: '3px double #000000', borderRight: '1px solid #000000', textAlign: 'right' }}>{overallStats.grandTotalExpenditure > 0 ? `-₹${overallStats.grandTotalExpenditure.toLocaleString('en-IN')}` : '-'}</td>
                      <td style={{ padding: '6px 8px', borderTop: '2px solid #000000', borderBottom: '3px double #000000', borderRight: '1px solid #000000', textAlign: 'right' }}>₹{overallStats.grandTotalRevenue.toLocaleString('en-IN')}</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* भाग 2: विस्तृत आवंटन एवं किराया विवरण तालिका */}
              <div style={{ marginBottom: '18px' }}>
                <div style={{ fontSize: '12px', fontWeight: 800, color: '#000000', marginBottom: '4px', textTransform: 'uppercase' }}>
                  भाग 2: विस्तृत आवंटन, कमरा किराया, भोजन एवं व्यय विवरण (माह-वार):
                </div>

                {monthlyData.map((m) => (
                  <div key={`print-detail-${m.monthKey}`} style={{ marginBottom: '12px' }}>
                    <div style={{ border: '1px solid #000000', padding: '4px 8px', fontWeight: 800, fontSize: '11px', display: 'flex', justifyContent: 'space-between', background: '#FFFFFF', flexWrap: 'wrap', gap: '3px' }}>
                      <span>माह: {formatMonthKey(m.monthKey, 'hi')} ({m.bookings.length} आवंटन)</span>
                      <span>कमरा: ₹{m.totalRent.toLocaleString('en-IN')} (बैंक: ₹{m.totalBankRent.toLocaleString('en-IN')} | नकद: ₹{m.totalCashRent.toLocaleString('en-IN')}) • भोजन: ₹{m.totalFood.toLocaleString('en-IN')} (बैंक: ₹{m.totalBankFood.toLocaleString('en-IN')} | नकद: ₹{m.totalCashFood.toLocaleString('en-IN')}) • व्यय: ₹{m.totalExpenditure.toLocaleString('en-IN')} (बैंक: ₹{m.totalBankExp.toLocaleString('en-IN')} | नकद: ₹{m.totalCashExp.toLocaleString('en-IN')}) • <strong>शुद्ध कुल: ₹{m.grandTotal.toLocaleString('en-IN')}</strong></span>
                    </div>

                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '10.5px', background: '#FFFFFF', tableLayout: 'fixed' }}>
                      <thead>
                        <tr style={{ background: '#f8fafc', color: '#000000', fontSize: '11px' }}>
                          <th rowSpan={2} style={{ padding: '4px 2px', borderTop: '1px solid #000000', borderBottom: '1px solid #000000', borderLeft: '1px solid #000000', borderRight: '1px solid #000000', width: '28px', textAlign: 'center', fontWeight: 800 }}>क्र०</th>
                          <th rowSpan={2} style={{ padding: '4px 5px', borderTop: '1px solid #000000', borderBottom: '1px solid #000000', borderRight: '1px solid #000000', width: '190px', textAlign: 'left', fontWeight: 800 }}>अधिकारी का नाम, पद / संदर्भ</th>
                          <th rowSpan={2} style={{ padding: '4px 3px', borderTop: '1px solid #000000', borderBottom: '1px solid #000000', borderRight: '1px solid #000000', width: '80px', textAlign: 'center', fontWeight: 800 }}>आवंटित सुइट</th>
                          <th rowSpan={2} style={{ padding: '4px 2px', borderTop: '1px solid #000000', borderBottom: '1px solid #000000', borderRight: '1px solid #000000', width: '70px', textAlign: 'center', fontWeight: 800 }}>चेक-इन</th>
                          <th rowSpan={2} style={{ padding: '4px 2px', borderTop: '1px solid #000000', borderBottom: '1px solid #000000', borderRight: '1px solid #000000', width: '70px', textAlign: 'center', fontWeight: 800 }}>चेक-आउट</th>
                          <th colSpan={3} style={{ padding: '4px 2px', borderTop: '1px solid #000000', borderBottom: '1px solid #000000', borderRight: '1px solid #000000', textAlign: 'center', fontWeight: 800, background: '#f1f5f9' }}>बैंक / ऑनलाइन (BANK)</th>
                          <th colSpan={3} style={{ padding: '4px 2px', borderTop: '1px solid #000000', borderBottom: '1px solid #000000', borderRight: '1px solid #000000', textAlign: 'center', fontWeight: 800, background: '#f8fafc' }}>नकद / हस्तगत (CASH)</th>
                          <th rowSpan={2} style={{ padding: '4px 3px', borderTop: '1px solid #000000', borderBottom: '1px solid #000000', borderRight: '1px solid #000000', width: '68px', textAlign: 'right', fontWeight: 800 }}>शुद्ध कुल</th>
                        </tr>
                        <tr style={{ background: '#f8fafc', color: '#000000', fontSize: '10.5px' }}>
                          <th style={{ padding: '3px 2px', borderBottom: '1px solid #000000', borderRight: '1px solid #000000', width: '48px', textAlign: 'right', fontWeight: 800, background: '#f1f5f9' }}>कमरा</th>
                          <th style={{ padding: '3px 2px', borderBottom: '1px solid #000000', borderRight: '1px solid #000000', width: '44px', textAlign: 'right', fontWeight: 800, background: '#f1f5f9' }}>भोजन</th>
                          <th style={{ padding: '3px 2px', borderBottom: '1px solid #000000', borderRight: '1px solid #000000', width: '46px', textAlign: 'right', fontWeight: 800, background: '#f1f5f9' }}>व्यय</th>
                          <th style={{ padding: '3px 2px', borderBottom: '1px solid #000000', borderRight: '1px solid #000000', width: '48px', textAlign: 'right', fontWeight: 800 }}>कमरा</th>
                          <th style={{ padding: '3px 2px', borderBottom: '1px solid #000000', borderRight: '1px solid #000000', width: '44px', textAlign: 'right', fontWeight: 800 }}>भोजन</th>
                          <th style={{ padding: '3px 2px', borderBottom: '1px solid #000000', borderRight: '1px solid #000000', width: '46px', textAlign: 'right', fontWeight: 800 }}>व्यय</th>
                        </tr>
                      </thead>
                      <tbody>
                        {m.bookings.map((b, bIdx) => {
                          const isPrimary = isPrimaryForStayCharges(b);
                          const rent = calculateBookingRent(b);
                          const food = isPrimary ? calculateBookingFoodAmount(b) : 0;
                          const exp = isPrimary ? calculateBookingExpenditure(b) : 0;
                          const gross = rent + food;
                          const net = gross <= 0 ? 0 : Math.max(0, gross - exp);
                          const suits = formatSuitsDisplay(getBookingSuitsList(b));
                          const paySplit = getBookingPaymentSplit(b, isPrimary);

                          const meta = parseBookingMeta(b.notes);
                          const cinDate = meta.checkInDate || extractCheckInDateFromNotes(b.notes) || b.booking_date || '';
                          const coutDate = meta.checkOutDate || extractCheckOutDateFromNotes(b.notes) || b.booking_date || '';
                          const cinTime = b.check_in_time || meta.checkInTime || '12:00 PM';
                          const coutTime = b.check_out_time || meta.checkOutTime || '12:00 PM';

                          const cinParts = cinDate.split('-');
                          const cinShort = cinParts.length === 3 ? `${cinParts[2]}/${cinParts[1]}/${cinParts[0].slice(2)}` : cinDate;
                          const coutParts = coutDate.split('-');
                          const coutShort = coutParts.length === 3 ? `${coutParts[2]}/${coutParts[1]}/${coutParts[0].slice(2)}` : coutDate;

                          return (
                            <tr key={`print-row-${m.monthKey}-${b.id}`} style={{ background: '#FFFFFF' }}>
                              <td style={{ padding: '4px 2px', border: '1px solid #000000', textAlign: 'center', fontWeight: 700, fontSize: '10.5px' }}>{bIdx + 1}</td>
                              <td style={{ padding: '4px 5px', border: '1px solid #000000', overflow: 'hidden' }}>
                                <div style={{ fontWeight: 800, color: '#000000', fontSize: '11px', lineHeight: 1.25 }}>{formatGuestDisplayName(b.guest_name || '')}</div>
                                {b.reference && <span style={{ color: '#000000', fontSize: '10px', fontWeight: 600 }}> ({b.reference})</span>}
                                {b.mobile_number && (
                                  <div style={{ color: '#000000', fontSize: '9.5px', fontWeight: 700, marginTop: '2px', letterSpacing: '0.2px' }}>
                                    मो० {b.mobile_number}
                                  </div>
                                )}
                              </td>
                              <td style={{ padding: '4px 3px', border: '1px solid #000000', textAlign: 'center', fontSize: '10px', fontWeight: 600, lineHeight: 1.2, wordBreak: 'break-word' }}>
                                {suits}
                              </td>
                              <td style={{ padding: '4px 2px', border: '1px solid #000000', textAlign: 'center', fontSize: '10px' }}>
                                <div style={{ fontWeight: 800, color: '#000000' }}>{cinShort}</div>
                                <div style={{ color: '#000000', fontSize: '9px', fontWeight: 600 }}>{cinTime}</div>
                              </td>
                              <td style={{ padding: '4px 2px', border: '1px solid #000000', textAlign: 'center', fontSize: '10px' }}>
                                <div style={{ fontWeight: 800, color: '#000000' }}>{coutShort}</div>
                                <div style={{ color: '#000000', fontSize: '9px', fontWeight: 600 }}>{coutTime}</div>
                              </td>

                              {/* बैंक पक्ष */}
                              <td style={{ padding: '4px 2px', border: '1px solid #000000', textAlign: 'right', fontWeight: 700, color: '#000000', fontSize: '10.5px', letterSpacing: '-0.2px', whiteSpace: 'nowrap', background: '#fafbfc' }}>
                                ₹{paySplit.bankRent > 0 ? paySplit.bankRent.toLocaleString('en-IN') : '0'}
                              </td>
                              <td style={{ padding: '4px 2px', border: '1px solid #000000', textAlign: 'right', fontWeight: 700, color: '#000000', fontSize: '10.5px', letterSpacing: '-0.2px', whiteSpace: 'nowrap', background: '#fafbfc' }}>
                                ₹{paySplit.bankFood > 0 ? paySplit.bankFood.toLocaleString('en-IN') : '0'}
                              </td>
                              <td style={{ padding: '4px 2px', border: '1px solid #000000', textAlign: 'right', fontWeight: 700, color: '#000000', fontSize: '10.5px', letterSpacing: '-0.2px', whiteSpace: 'nowrap', background: '#fafbfc' }}>
                                {paySplit.bankExp > 0 ? `-₹${paySplit.bankExp.toLocaleString('en-IN')}` : '₹0'}
                              </td>

                              {/* नकद पक्ष */}
                              <td style={{ padding: '4px 2px', border: '1px solid #000000', textAlign: 'right', fontWeight: 700, color: '#000000', fontSize: '10.5px', letterSpacing: '-0.2px', whiteSpace: 'nowrap' }}>
                                ₹{paySplit.cashRent > 0 ? paySplit.cashRent.toLocaleString('en-IN') : '0'}
                              </td>
                              <td style={{ padding: '4px 2px', border: '1px solid #000000', textAlign: 'right', fontWeight: 700, color: '#000000', fontSize: '10.5px', letterSpacing: '-0.2px', whiteSpace: 'nowrap' }}>
                                ₹{paySplit.cashFood > 0 ? paySplit.cashFood.toLocaleString('en-IN') : '0'}
                              </td>
                              <td style={{ padding: '4px 2px', border: '1px solid #000000', textAlign: 'right', fontWeight: 700, color: '#000000', fontSize: '10.5px', letterSpacing: '-0.2px', whiteSpace: 'nowrap' }}>
                                {paySplit.cashExp > 0 ? `-₹${paySplit.cashExp.toLocaleString('en-IN')}` : '₹0'}
                              </td>

                              {/* शुद्ध संग्रह */}
                              <td style={{ padding: '4px 3px', border: '1px solid #000000', textAlign: 'right', fontWeight: 900, color: '#000000', fontSize: '11.5px', letterSpacing: '-0.2px', whiteSpace: 'nowrap' }}>
                                ₹{net.toLocaleString('en-IN')}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                ))}
              </div>

              {/* समस्त माह समेकित वित्तीय मिलान स्थिति */}
              <div data-pdf-block="true" style={{ marginTop: '10px', marginBottom: '14px', pageBreakInside: 'avoid', border: '1.5px solid #000000', padding: '7px 10px', background: '#FFFFFF', fontSize: '11px' }}>
                <div style={{ fontWeight: 800, marginBottom: '5px', textTransform: 'uppercase', fontSize: '11.5px' }}>
                  वरिष्ठ अधिकारी महोदय के अवलोकनार्थ सर्वकुल वित्तीय मिलान स्थिति:
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '6px' }}>
                  <div><strong>सकल कमरा बैंक:</strong> ₹{overallStats.grandTotalBankRent.toLocaleString('en-IN')}</div>
                  <div><strong>सकल कमरा नकद:</strong> ₹{overallStats.grandTotalCashRent.toLocaleString('en-IN')}</div>
                  <div><strong>सकल मेस भोजन:</strong> ₹{overallStats.grandTotalFood.toLocaleString('en-IN')}</div>
                  <div><strong>कुल व्यय / खर्च:</strong> -₹{overallStats.grandTotalExpenditure.toLocaleString('en-IN')}</div>
                  <div><strong>हस्तगत नकद अवशेष:</strong> ₹{Math.max(0, (overallStats.grandTotalCashRent + overallStats.grandTotalCashFood) - overallStats.grandTotalCashExp).toLocaleString('en-IN')}</div>
                  <div style={{ background: '#f8fafc', padding: '2px 6px', border: '1px solid #000000' }}>
                    <strong>बैंक खाता अवशेष:</strong> ₹{bankRecord.current_balance.toLocaleString('en-IN')}
                  </div>
                  <div style={{ fontWeight: 900, fontSize: '12px' }}><strong>सर्वकुल शुद्ध संग्रह: ₹{overallStats.grandTotalRevenue.toLocaleString('en-IN')}</strong></div>
                </div>
              </div>
            </div>
          )}

          {/* 5. आधिकारिक प्रमाणीकरण एवं प्रतिहस्ताक्षर ब्लॉक (For SSP Sir submission) */}
          <div data-pdf-block="true" style={{ marginTop: '24px', paddingTop: '6px', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', fontSize: '11.5px', pageBreakInside: 'avoid' }}>
            <div style={{ textAlign: 'center', width: '230px' }}>
              <div style={{ height: '36px' }}></div>
              <div style={{ fontWeight: 800, color: '#000000', fontSize: '12.5px' }}>( हस्ताक्षर केयरटेकर / प्रभारी )</div>
              <div style={{ color: '#000000', fontSize: '11px', fontWeight: 700, marginTop: '2px' }}>पुलिस ऑफिसर्स गेस्ट हाउस (POGH AYD)</div>
              <div style={{ color: '#000000', fontSize: '10px' }}>सिविल लाइंस, जनपद अयोध्या (उ0प्र0)</div>
            </div>

            <div style={{ textAlign: 'center', width: '250px' }}>
              <div style={{ height: '36px' }}></div>
              <div style={{ fontWeight: 800, color: '#000000', fontSize: '12.5px' }}>प्रतिहस्ताक्षरित / अनुमोदित</div>
              <div style={{ fontWeight: 900, color: '#000000', marginTop: '2px', fontSize: '12.5px' }}>वरिष्ठ पुलिस अधीक्षक</div>
              <div style={{ color: '#000000', fontSize: '10.5px', fontWeight: 700 }}>जनपद अयोध्या (उ0प्र0)</div>
            </div>
          </div>

          {/* Statement Verification Footer */}
          <div style={{ marginTop: '12px', textAlign: 'center', fontSize: '10px', color: '#000000', borderTop: '1px solid #000000', paddingTop: '4px', fontWeight: 600 }}>
            यह विवरण कंप्यूटर आधारित पुलिस ऑफिसर्स गेस्ट हाउस (POGH AYD) पोर्टल द्वारा मुद्रित आधिकारिक मासिक लेखा आख्या है।
          </div>

        </div>
      </div>

    </div>
  );
};
