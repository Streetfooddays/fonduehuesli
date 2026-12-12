import {createClient} from 'npm:@supabase/supabase-js@2.118.0';
import {Buffer} from 'node:buffer';
import {canInvoiceNoShow, swissNow} from './no-show-core.mjs';
import {normalizeInvoice} from './validation.mjs';
import {createInvoice} from './documents.mjs';
import {MAILBOX, sendStackmail} from './smtp.ts';
import {saveSentCopy} from './mail.ts';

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
  return row ? {...row, created_by: undefined, reservation_snapshot: undefined} : null;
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
    if (typeof body.reservation_id !== 'string' || body.reservation_id.length > 150) throw Error('Reservation prüfen.');
    let row = await checked(table().select('*').eq('reservation_id', body.reservation_id).maybeSingle());
    if (body.action === 'get') return answer({invoice: response(row)});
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
    const message = {
      from: 'Fonduehüsli Bülach <' + MAILBOX + '>', to: [row.details.email], reply_to: MAILBOX,
      subject: 'No-Show-Rechnung ' + row.invoice_no + ' · Fonduehüsli Bülach',
      text: 'Guten Tag\n\n' + row.details.explanation + '\n\nDie Rechnung ' + row.invoice_no +
        ' für die Reservation vom ' + booking.date.split('-').reverse().join('.') +
        ' über CHF ' + (row.details.amount_cents / 100).toFixed(2) + ' finden Sie im Anhang.\n\nFreundliche Grüsse\nFonduehüsli Bülach\nreservation@fonduehuesli.ch\n079 484 46 84',
      attachments: [{filename: 'Rechnung-' + row.invoice_no + '.pdf', content: Buffer.from(row.document, 'base64')}],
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
    row = await checked(table().update({state: 'sent', sent_at: new Date().toISOString()})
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
