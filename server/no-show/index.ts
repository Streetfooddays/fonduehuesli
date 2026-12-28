import {createClient} from 'npm:@supabase/supabase-js@2.118.0';
import {Buffer} from 'node:buffer';
import {canInvoiceNoShow, swissNow, canRemindInvoice, reminderDeadline} from './no-show-core.mjs';
import {normalizeInvoice} from './validation.mjs';
import {createInvoice} from './documents.mjs';
import {MAILBOX, sendStackmail} from './smtp.ts';
import {saveSentCopy} from './mail.ts';
import {noShowMailPreview, noShowReminderPreview} from './mail-preview.mjs';

const cors = {
  'Access-Control-Allow-Origin': 'https://fonduehuesli-reservationen.onrender.com',
  'Access-Control-Allow-Headers': 'authorization,apikey,content-type',
  'Access-Control-Allow-Methods': 'POST,OPTIONS', 'Cache-Control': 'no-store',
};
const answer = (body: unknown, status = 200) => Response.json(body, {status, headers: cors});
const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  {auth: {persistSession: false, autoRefreshToken: false}});
const table = () => admin.from('no_show_invoices');
async function checked(request: any) {
  const {data, error} = await request;
  if (error) throw Error('Rechnungsdaten konnten nicht verarbeitet werden. Bitte aktualisieren.');
  return data;
}
async function rpc(name: string, args: unknown) {
  return checked(admin.rpc(name, args));
}
function response(row: any) {
  return row ? {...row, mail_preview: noShowMailPreview(row), created_by: undefined, reservation_snapshot: undefined} : null;
}
const overviewColumns = 'id,number,invoice_no,reservation_id,reservation_snapshot,details,state,revision,created_at,sent_at,sent_copy,payment_status,paid_at,resend_state,resend_attempt,last_resent_at,resend_copy,reminder_state,reminder_attempt,reminder_count,last_reminded_at,reminder_due_on,reminder_copy';
function summary(row: any) {
  return {
    id: row.id, number: row.number, invoice_no: row.invoice_no, reservation_id: row.reservation_id,
    reservation_date: row.reservation_snapshot?.date, people: row.reservation_snapshot?.people,
    details: {name: row.details?.name, company: row.details?.company, email: row.details?.email,
      amount_cents: row.details?.amount_cents, due_on: row.details?.due_on},
    state: row.state, revision: row.revision, created_at: row.created_at, sent_at: row.sent_at,
    sent_copy: row.sent_copy, payment_status: row.payment_status, paid_at: row.paid_at,
    resend_state: row.resend_state, resend_attempt: row.resend_attempt, last_resent_at: row.last_resent_at,
    resend_copy: row.resend_copy,
    reminder_state: row.reminder_state, reminder_attempt: row.reminder_attempt, reminder_count: row.reminder_count,
    last_reminded_at: row.last_reminded_at, reminder_due_on: row.reminder_due_on, reminder_copy: row.reminder_copy,
  };
}
async function bookingFor(id: string) {
  const booking = await checked(admin.from('reservations').select('*').eq('id', id).maybeSingle());
  if (!canInvoiceNoShow(booking)) throw Error('No-Show-Rechnungen sind erst ab dem Reservationstermin für nicht angekommene Gäste möglich.');
  return booking;
}

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response(null, {headers: cors});
  if (request.method !== 'POST') return answer({error: 'Methode nicht erlaubt.'}, 405);
  try {
    const jwt = request.headers.get('authorization')?.replace(/^Bearer /i, '');
    if (!jwt) return answer({error: 'Bitte anmelden.'}, 401);
    const {data: {user}, error} = await admin.auth.getUser(jwt);
    if (error || !user?.email_confirmed_at) return answer({error: 'Bitte erneut anmelden.'}, 401);
    const member = await checked(admin.from('team_members').select('active').eq('user_id', user.id).maybeSingle());
    if (!member?.active) return answer({error: 'Kein Teamzugriff.'}, 403);
    const raw = await request.text();
    if (raw.length > 16000) return answer({error: 'Eingabe zu lang.'}, 413);
    const body = JSON.parse(raw);
    if (body.action === 'list') {
      const before = body.before;
      if (before != null && (!Number.isSafeInteger(before) || before < 1)) throw Error('Seite prüfen.');
      let query = table().select(overviewColumns).order('number', {ascending: false}).limit(101);
      if (before != null) query = query.lt('number', before);
      const items = await checked(query);
      return answer({invoices: items.slice(0, 100).map(summary), next: items.length > 100 ? items[99].number : null});
    }
    if (typeof body.reservation_id !== 'string' || body.reservation_id.length > 150) throw Error('Reservation prüfen.');
    let row = await checked(table().select('*').eq('reservation_id', body.reservation_id).maybeSingle());
    if (body.action === 'get') return answer({invoice: response(row)});
    if (body.action === 'payment') {
      if (!row || row.state !== 'sent' || !['unknown','open','paid'].includes(body.payment_status))
        throw Error('Zahlungsstatus prüfen.');
      const saved = await checked(table().update({payment_status: body.payment_status,
        paid_at: body.payment_status === 'paid' ? (row.paid_at || new Date().toISOString()) : null})
        .eq('id', row.id).eq('state', 'sent').eq('payment_status', body.previous_status).neq('reminder_state', 'sending').select().maybeSingle());
      if (!saved) throw Error('Der Zahlungsstatus wurde geändert. Bitte aktualisieren.');
      return answer({invoice: summary(saved)});
    }
    if (body.action === 'reminder_preview' || body.action === 'remind') {
      if (!row || !row.document || !canRemindInvoice(row))
        throw Error('Mahnung nur für versendete, überfällige und als offen geprüfte Rechnungen. Bei unklarem Versand bitte das Postfach prüfen.');
      const due = reminderDeadline();
      const preview = noShowReminderPreview(row, due);
      if (body.action === 'reminder_preview') return answer({preview, revision: row.revision, reminder_attempt: row.reminder_attempt});
      if (body.reviewed !== true || row.revision !== body.revision ||
          row.reminder_attempt !== body.reminder_attempt || body.due_on !== due)
        throw Error('Bitte die aktuelle Mahnung und den Empfänger erneut prüfen.');
      const attempt = row.reminder_attempt + 1;
      const claimed = await checked(table().update({reminder_state: 'sending', reminder_attempt: attempt})
        .eq('id', row.id).eq('state', 'sent').eq('payment_status', 'open').eq('revision', row.revision)
        .eq('reminder_attempt', row.reminder_attempt).in('reminder_state', ['none','sent','failed']).select().maybeSingle());
      if (!claimed) throw Error('Rechnung oder Mahnstatus wurde geändert. Bitte aktualisieren.');
      row = claimed;
      const message = {from: preview.from, to: [preview.to], reply_to: MAILBOX,
        subject: preview.subject, text: preview.text,
        attachments: [{filename: preview.attachment, content: Buffer.from(row.document, 'base64')}]};
      let delivered;
      try {
        delivered = await sendStackmail(message, 'no-show/' + row.id + '/reminder/' + attempt, rpc);
      } catch (error) {
        const errorText = error instanceof Error ? error.message : '';
        const safeRetry = errorText.startsWith('1aHosting hat die Nachricht abgelehnt.');
        await checked(table().update({reminder_state: safeRetry ? 'failed' : 'uncertain'})
          .eq('id', row.id).eq('reminder_attempt', attempt).eq('reminder_state', 'sending'));
        return answer({error: safeRetry ? errorText : 'Mahnversand unklar. Bitte vor einem weiteren Versand das Postfach prüfen.'}, 502);
      }
      row = await checked(table().update({reminder_state: 'sent', reminder_count: row.reminder_count + 1,
        last_reminded_at: new Date().toISOString(), reminder_due_on: due, reminder_copy: false})
        .eq('id', row.id).eq('reminder_attempt', attempt).eq('reminder_state', 'sending').select().single());
      let copied = false;
      try {copied = await saveSentCopy(message, delivered.id);} catch { /* SMTP accepted. */ }
      if (copied) await checked(table().update({reminder_copy: true}).eq('id', row.id).eq('reminder_attempt', attempt));
      return answer({invoice: summary({...row, reminder_copy: copied}), warning: copied ? '' :
        'Mahnung versendet. Kopie im Gesendet-Ordner konnte nicht bestätigt werden.'});
    }
    if (body.action === 'resend') {
      if (!row || row.state !== 'sent' || !row.document || body.reviewed !== true ||
          row.revision !== body.revision || row.resend_attempt !== body.resend_attempt)
        throw Error('Bitte die gespeicherte Rechnung und den Empfänger erneut prüfen.');
      const attempt = row.resend_attempt + 1;
      const claimed = await checked(table().update({resend_state: 'sending', resend_attempt: attempt})
        .eq('id', row.id).eq('state', 'sent').eq('resend_attempt', row.resend_attempt)
        .in('resend_state', ['none','sent','failed']).select().maybeSingle());
      if (!claimed) throw Error('Ein erneuter Versand ist bereits aktiv oder unklar. Bitte Postfach prüfen.');
      row = claimed;
      const preview = noShowMailPreview(row);
      const message = {from: preview.from, to: [preview.to], reply_to: MAILBOX,
        subject: preview.subject, text: preview.text,
        attachments: [{filename: preview.attachment, content: Buffer.from(row.document, 'base64')}]};
      let delivered;
      try {
        delivered = await sendStackmail(message, 'no-show/' + row.id + '/resend/' + attempt, rpc);
      } catch (error) {
        const message = error instanceof Error ? error.message : '';
        const safeRetry = message.startsWith('1aHosting hat die Nachricht abgelehnt.');
        await checked(table().update({resend_state: safeRetry ? 'failed' : 'uncertain'})
          .eq('id', row.id).eq('resend_attempt', attempt).eq('resend_state', 'sending'));
        return answer({error: safeRetry ? message : 'Erneuter Versand unklar. Bitte im Postfach prüfen.'}, 502);
      }
      row = await checked(table().update({resend_state: 'sent', last_resent_at: new Date().toISOString(), resend_copy: false})
        .eq('id', row.id).eq('resend_attempt', attempt).select().single());
      let copied = false;
      try {copied = await saveSentCopy(message, delivered.id);} catch { /* SMTP accepted. */ }
      if (copied) await checked(table().update({resend_copy: true}).eq('id', row.id).eq('resend_attempt', attempt));
      return answer({invoice: summary({...row, resend_copy: copied}), warning: copied ? '' :
        'Erneut versendet. Kopie im Gesendet-Ordner konnte nicht bestätigt werden.'});
    }
    if (!['prepare', 'send'].includes(body.action)) throw Error('Aktion prüfen.');
    const booking = await bookingFor(body.reservation_id);
    if (body.action === 'prepare') {
      if (row && !['draft', 'failed'].includes(row.state)) return answer({invoice: response(row), locked: true});
      const details = normalizeInvoice(body.details || {});
      if (details.due_on < swissNow().date) throw Error('Zahlungsfrist darf nicht in der Vergangenheit liegen.');
      // Validate PDF text and address wrapping before allocating the invoice number.
      await createInvoice({details, invoice_no: 'VORSCHAU', created_at: new Date().toISOString(), reservation_snapshot: booking});
      if (!row) {
        row = await checked(table().upsert({reservation_id: booking.id, reservation_snapshot: booking,
          details, created_by: user.id}, {onConflict: 'reservation_id', ignoreDuplicates: true}).select().maybeSingle());
        if (!row) throw Error('Für diese Reservation wurde gerade eine Rechnung angelegt. Bitte erneut öffnen.');
      } else if (row.revision !== body.revision) {
        throw Error('Die Rechnung wurde zwischenzeitlich geändert. Bitte erneut öffnen.');
      }
      const document = await createInvoice({...row, details, reservation_snapshot: booking});
      const saved = await checked(table().update({details, document, reservation_snapshot: booking,
        revision: row.revision + 1, state: 'draft'}).eq('id', row.id).eq('revision', row.revision).in('state', ['draft', 'failed']).select().maybeSingle());
      if (!saved) throw Error('Die Rechnung wurde zwischenzeitlich geändert. Bitte erneut öffnen.');
      return answer({invoice: response(saved)});
    }
    if (!row) throw Error('Zuerst die Rechnungsvorschau erstellen.');
    if (row.state === 'sent') return answer({invoice: response(row), already_sent: true});
    if (body.reviewed !== true) throw Error('Nicht-Erscheinen, Rechnungsgrundlage, Betrag und Empfänger bestätigen.');
    if (!row.document || row.revision !== body.revision) throw Error('Bitte die aktuelle Rechnungsvorschau prüfen.');
    const claimed = await checked(table().update({state: 'sending'}).eq('id', row.id)
      .eq('revision', row.revision).in('state', ['draft', 'failed']).select().maybeSingle());
    if (!claimed) throw Error('Der Versand wurde bereits gestartet. Bitte den Versandstatus im Postfach prüfen.');
    row = claimed;
    const preview = noShowMailPreview(row);
    const message = {
      from: preview.from, to: [preview.to], reply_to: MAILBOX,
      subject: preview.subject, text: preview.text,
      attachments: [{filename: preview.attachment, content: Buffer.from(row.document, 'base64')}],
    };
    let delivered;
    try {
      delivered = await sendStackmail(message, 'no-show/' + row.id, rpc);
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      const safeRetry = message.startsWith('1aHosting hat die Nachricht abgelehnt.');
      await checked(table().update({state: safeRetry ? 'failed' : 'uncertain'}).eq('id', row.id).eq('state', 'sending'));
      return answer({error: safeRetry ? message : 'Versandstatus unklar. Bitte vor einem weiteren Versand im Postfach prüfen.'}, 502);
    }
    // Record SMTP acceptance before attempting the independent Sent-folder copy.
    row = await checked(table().update({state: 'sent', sent_at: new Date().toISOString(), payment_status: 'open'})
      .eq('id', row.id).select().single());
    let sentCopy = false;
    try { sentCopy = await saveSentCopy(message, delivered.id); } catch { /* SMTP delivery is complete. */ }
    if (sentCopy) await checked(table().update({sent_copy: true}).eq('id', row.id));
    return answer({invoice: response({...row, sent_copy: sentCopy}),
      warning: sentCopy ? '' : 'Versendet. Die Kopie im Gesendet-Ordner konnte nicht bestätigt werden.'});
  } catch (error) {
    console.error('No-show invoice action failed', error instanceof Error ? error.name : 'Error');
    return answer({error: error instanceof Error ? error.message : 'Rechnung konnte nicht verarbeitet werden.'}, 400);
  }
});
