import { Booking } from './types';
import { formatToDisplayDate } from './dateUtils';
import { cleanNotesText } from './bookingUtils';
import { sanitizeExcelCell, normalizeToStayExportItems } from './excel';

/**
 * Neutralizes CSV Formula Injection (CWE-1236) and safely escapes quotes.
 */
function formatCsvCell(val: any): string {
  if (val === null || val === undefined) return '""';
  const sanitized = sanitizeExcelCell(val);
  const str = String(sanitized);
  const escaped = str.replace(/"/g, '""');
  return `"${escaped}"`;
}

export function exportBookingsToCSV(bookings: Booking[], filename = 'POGH_AYD_Bookings.csv') {
  if (!bookings || bookings.length === 0) {
    alert('एक्सपोर्ट करने के लिए कोई रिकॉर्ड उपलब्ध नहीं है।');
    return;
  }

  // Group multi-day rows consistently via normalizeToStayExportItems to eliminate duplicate rows and keep numeric amounts clean
  const items = normalizeToStayExportItems(bookings, 'hi');

  const headers = [
    'पत्रांक / संदर्भ सं०',
    'आगमन तिथि (Check-In)',
    'प्रस्थान तिथि (Check-Out)',
    'कुल दिवस / रात्रि',
    'गेस्ट का नाम',
    'मोबाइल नंबर',
    'संदर्भ (रेफरेंस)',
    'आरक्षित सूट',
    'कक्ष संख्या',
    'कमरा किराया (₹)',
    'खान-पान संग्रह (₹)',
    'व्यय / खर्च (₹)',
    'कुल शुद्ध संग्रह (₹)',
    'भुगतान माध्यम',
    'कलेक्शन कर्ता',
    'भोजन व्यवस्था',
    'बुकिंग स्थिति',
    'विशेष विवरण (रिमार्क्स)',
  ];

  const rows = items.map((item) => [
    formatCsvCell(item.groupId),
    formatCsvCell(formatToDisplayDate(item.checkInDate)),
    formatCsvCell(formatToDisplayDate(item.checkOutDate)),
    formatCsvCell(item.isHourly ? `अल्पकालिक (${item.stayHours || 4} घंटे)` : `${item.stayNights} दिन`),
    formatCsvCell(item.guestName),
    formatCsvCell(item.mobileNumber),
    formatCsvCell(item.reference || '-'),
    formatCsvCell(item.suits.join(', ')),
    formatCsvCell(item.roomsCount),
    formatCsvCell(item.totalRent),
    formatCsvCell(item.foodAmount),
    formatCsvCell(item.expenditure),
    formatCsvCell(item.netCollection),
    formatCsvCell(item.paymentMode),
    formatCsvCell(item.collectedBy),
    formatCsvCell(item.mealStatus),
    formatCsvCell(item.status),
    formatCsvCell(cleanNotesText(item.notes) || '-'),
  ].join(','));

  // UTF-8 BOM (\uFEFF) ensures Excel opens Hindi / Devanagari characters cleanly without encoding errors
  const csvContent = '\uFEFF' + [headers.map(formatCsvCell).join(','), ...rows].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
