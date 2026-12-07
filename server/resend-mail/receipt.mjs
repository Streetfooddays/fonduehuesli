import {FROM, validEmail} from './confirmation-core.mjs';

const FORM_SUBJECTS = new Set([
  'neue formulareingabe: reservierung fonduehüsli 2026',
  'neue formulareingabe: reservierung:',
  'neue formulareingabe: reservierung silvester 2024',
  'neue formulareingabe: gruppenreservation',
]);
const VOTING_URL = 'https://www.blick.ch/community/blick-check-stimme-jetzt-fuer-dein-lieblings-fondue/6b3ve17';
const VOTING_END = Date.parse('2026-12-19T00:00:00+01:00');
const RECEIPTS_START = Date.parse('2026-12-07T07:08:18Z');
// Keep all webhook retries inside Resend's 24-hour idempotency window.
const MAX_RECEIPT_AGE = 12 * 60 * 60 * 1000;

function address(value = '') {
  const match = String(value).trim().match(/^(?:[^<>\r\n]*<([^<>]+)>|([^<>]+))$/);
  return (match?.[1] || match?.[2] || '').trim().toLowerCase();
}

function headerValue(value) {
  const header = String(value || '').trim();
  // Resend may encode both date values and repeated headers as JSON strings.
  if (header.startsWith('"') || header.startsWith('[')) {
    try {
      const decoded = JSON.parse(header);
      const first = Array.isArray(decoded) ? decoded[0] : decoded;
      return typeof first === 'string' ? first : '';
    } catch { return ''; }
  }
  return header;
}

export function reservationReceipt(mail, parsed, now = Date.now()) {
  if (!FORM_SUBJECTS.has(String(mail.subject || '').trim().toLowerCase()) ||
      address(mail.from) !== 'no-reply@weebly.com' || parsed.draft.is_reply) return null;
  const auth = headerValue(mail.headers?.['authentication-results']);
  if (!/^\s*receive\.forge\.rmta\.net\s*;/i.test(auth) ||
      !/;\s*dmarc=pass\b[^;]*\bheader\.from=weebly\.com(?=[\s;]|$)/i.test(auth)) return null;

  const submitted = Date.parse(headerValue(mail.headers?.date));
  const received = Date.parse(mail.created_at || mail.received_at || '');
  if (!(submitted >= RECEIPTS_START && submitted <= now &&
        received >= RECEIPTS_START && received <= now &&
        now - submitted < MAX_RECEIPT_AGE && now - received < MAX_RECEIPT_AGE)) return null;
  const recipient = address(parsed.draft.data?.email);
  const replyTo = mail.headers?.['reply-to'];
  if (!validEmail(recipient) || (replyTo && address(replyTo) !== recipient) ||
      parsed.issues.some(issue => /Mehrere Angaben: (?:e-mail|email|mailadresse)|Mailtext gekürzt/i.test(issue))) return null;

  const thanks = 'Vielen Dank für deine Reservation. Eine Bestätigung senden wir dir innert 24 Stunden zu.';
  const voting = received < VOTING_END;
  const invitation = 'Wir stehen im Finale des Blick Checks! Stimme jetzt fürs Fonduehüsli Bülach ab.';
  return {
    from: FROM,
    to: [recipient],
    reply_to: 'reservation@fonduehuesli.ch',
    subject: 'Deine Reservationsanfrage ist eingegangen',
    text: thanks + (voting ? '\n\n' + invitation + '\n' + VOTING_URL : '') + '\n\nLiebe Grüsse\nDein Fonduehüsli-Team',
    html: '<p>' + thanks + '</p>' + (voting ? '<p>' + invitation + ' <a href="' + VOTING_URL + '">Jetzt auf Blick abstimmen</a></p>' : '') + '<p>Liebe Grüsse<br>Dein Fonduehüsli-Team</p>',
    headers: {'Auto-Submitted': 'auto-generated'},
  };
}

export async function receiptDeliveryKey(mail, providerId) {
  const sourceId = String(mail.message_id || '').trim() || providerId;
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sourceId));
  const hash = Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
  return 'website-receipt-' + hash;
}
