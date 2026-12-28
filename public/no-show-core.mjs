import {guest} from './core.mjs';

export const noShowTerms = 'Der beim Absenden der Reservation akzeptierte Hinweis unter unserem Reservationsformular sieht eine Stornierungsfrist von 24 Stunden vor. Für kurzfristigere Absagen wird eine Umtriebsentschädigung verrechnet.';

export function swissNow(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now).map(part => [part.type, part.value]));
  return {date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}`};
}

export function canInvoiceNoShow(booking, now = new Date()) {
  if (!booking?.id || booking.deleted_at || booking.arrived || !['Bestätigt', 'Storniert'].includes(booking.status)) return false;
  const current = swissNow(now);
  return booking.date < current.date || (booking.date === current.date &&
    /^\d{2}:\d{2}/.test(booking.time || '') && booking.time.slice(0, 5) <= current.time);
}

export function askNoShowAfterStatusChange(previous, next, now = new Date()) {
  return Boolean(previous?.id && previous.status !== next?.status && canInvoiceNoShow(next, now));
}

export function noShowDefaults(booking) {
  const data = guest(booking);
  const due = new Date(swissNow().date + 'T12:00:00Z');
  due.setUTCDate(due.getUTCDate() + 14);
  return {
    name: [data.first, data.last].filter(Boolean).join(' ') || data.company || '',
    company: data.company || '', email: data.email || '', street: data.street || '',
    postcode: data.zip || '', city: data.city || '', country: 'CH', amount: '',
    due_on: due.toISOString().slice(0, 10),
    explanation: noShowTerms + '\n\nDa Sie zu Ihrer Reservation nicht erschienen sind, stellen wir Ihnen die folgende Umtriebsentschädigung in Rechnung.',
  };
}

export function canRemindInvoice(row, today = swissNow().date) {
  if (row?.state !== 'sent' || row.payment_status !== 'open' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(row.details?.due_on || '') || row.details.due_on >= today ||
      !row.details?.email || ['sending','uncertain'].includes(row.reminder_state)) return false;
  return !row.reminder_due_on || row.reminder_due_on < today;
}

export function reminderDeadline(today = swissNow().date) {
  const due = new Date(today + 'T12:00:00Z');
  due.setUTCDate(due.getUTCDate() + 10);
  return due.toISOString().slice(0, 10);
}
