import { formatToHindiDate } from './dateUtils';
import { LetterDetails } from './types';
import { formatGuestDisplayName } from './bookingUtils';

export function generateWhatsAppMessage(details: LetterDetails): string {
  const formattedGuest = formatGuestDisplayName(details.guest_name || '') || 'श्री ___________';
  const cin_h = formatToHindiDate(details.check_in_date);
  const cout_h = formatToHindiDate(details.check_out_date);
  const suitsList = details.suits.length > 0 ? details.suits.join(', ') : 'Suite 1';
  const roomCount = Math.max(1, details.suits.length);
  const reserveVerb = roomCount > 1 ? 'आरक्षित किए गए हैं' : 'आरक्षित किया गया है';
  const letterYear = details.check_in_date?.slice(0, 4) || String(new Date().getFullYear());
  const dispLine = details.dispatch_no ? `पत्रांक: पी.ओ.जी.एच. / ${letterYear} / ${details.dispatch_no}\n` : '';
  const refLine = details.booking_ref_no ? `बुकिंग संदर्भ: ${details.booking_ref_no}\n` : '';

  const isHourly = details.booking_type === 'HOURLY';
  const isSingleDay = details.check_in_date === details.check_out_date;
  const checkInTimeDisplay = details.check_in_time || (isHourly ? '10:00 AM' : '12:00 PM');
  const checkOutTimeDisplay = details.check_out_time || (isHourly ? '02:00 PM' : '12:00 PM');

  const rentLine = isHourly
    ? details.hourly_rate && details.hourly_rate > 0
      ? `- कमरा किराया दर: ₹${details.hourly_rate}/- प्रति घंटा (कुल ${details.stay_hours || 4} घंटे)\n`
      : details.total_amount && details.total_amount > 0
      ? `- कमरा किराया (अल्पकालिक): ₹${details.total_amount}/-\n`
      : `- कमरा किराया: As per applicable\n`
    : details.total_amount && details.total_amount > 0
    ? `- कमरा किराया (प्रति दिन): ₹${details.total_amount}/-\n`
    : `- कमरा किराया (प्रति दिन): As per applicable\n`;

  const datePhrase = isHourly
    ? `दिनांक ${cin_h} को अल्पकालिक ठहराव (${details.stay_hours || 4} घंटे हेतु)`
    : isSingleDay
    ? `दिनांक ${cin_h} को (01 दिवस हेतु)`
    : `दिनांक ${cin_h} से ${cout_h} तक`;

  const dateRangeDisplay = isHourly
    ? `दि० ${cin_h}`
    : isSingleDay
    ? `दि० ${cin_h} (01 दिवस)`
    : `दि० ${cin_h} से ${cout_h} तक`;

  const durationLine = isHourly
    ? `- ठहराव अवधि: अल्पकालिक (${details.stay_hours || 4} घंटे)\n`
    : `- कुल दिन: ${details.total_days} दिन\n`;

  const timeLine = `- चेक-इन / चेक-आउट समय: ${checkInTimeDisplay} से ${checkOutTimeDisplay} तक\n`;

  const mealDisplay = details.meal_type_status === 'FREE'
    ? 'निःशुल्क'
    : details.meal_type_status === 'COMPLIMENTARY'
    ? 'शासकीय / वीआईपी'
    : details.meal_type_status === 'NOT REQUIRED'
    ? 'लागू नहीं'
    : details.meal_type_status === 'AS PER APPLICABLE' || details.meal_type_status === 'AS_PER_APPLICABLE'
    ? 'As per Applicable'
    : 'सशुल्क';

  return (
`सेवा में,
${formattedGuest}
मो0न0- ${details.mobile_number || '___________'}

${dispLine}${refLine}विषय: पुलिस ऑफिसर्स गेस्ट हाउस (POGH AYD) में सुइट आरक्षित किये जाने की पुष्टि के संबंध में।

महोदय,
  अवगत कराना है कि पुलिस ऑफिसर्स गेस्ट हाउस में ${datePhrase} आपके प्रवास हेतु ${roomCount} रूम ${reserveVerb}।

बुकिंग विवरण:
- गेस्ट का नाम: ${formattedGuest}
- कब से कब तक: ${dateRangeDisplay}
${timeLine}- रूम की संख्या: ${roomCount}
- सुइट नम्बर: ${suitsList}
${durationLine}- भोजन व्यवस्था: ${mealDisplay}
${rentLine}
संपर्क सूत्र ऑफिसर्स गेस्ट हाउस- ${details.contact_person || 'उ0नि0 यदुनाथ मो0न0-8317041684'}

हम आपके स्वागत के लिए उत्सुक हैं और आशा करते हैं कि आपका प्रवास सुखद रहेगा।`
  );
}

export function getWhatsAppUrl(details: LetterDetails): string {
  let cleanMobile = (details.mobile_number || '').replace(/\D/g, '');
  if (cleanMobile.length === 11 && cleanMobile.startsWith('0')) {
    cleanMobile = '91' + cleanMobile.slice(1);
  } else if (cleanMobile.length === 10) {
    cleanMobile = '91' + cleanMobile;
  }
  const msg = generateWhatsAppMessage(details);
  if (cleanMobile.length < 10) {
    return `https://api.whatsapp.com/send?text=${encodeURIComponent(msg)}`;
  }
  return `https://wa.me/${cleanMobile}?text=${encodeURIComponent(msg)}`;
}
