import {voucherReply, checkedVoucherReply} from './voucher-mail.mjs';
import {createClient} from 'npm:@supabase/supabase-js@2.118.0';
import {createDocuments, validateVoucher} from './documents.mjs';

const cors = {
  'Access-Control-Allow-Origin': 'https://fonduehuesli-reservationen.onrender.com',
  'Access-Control-Allow-Headers': 'authorization,apikey,content-type',
  'Access-Control-Allow-Methods': 'POST,OPTIONS',
  'Cache-Control': 'no-store',
};
const answer = (data: unknown, status = 200) => Response.json(data, {status, headers: cors});
const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: {persistSession: false, autoRefreshToken: false},
});
const table = () => admin.from('voucher_documents');
const summaryFields = 'id,voucher_no,invoice_no,issued_on,due_on,name,email,amount_cents,quantity,voucher_numbers,reply_subject,reply_text,sent_at,first_send_attempt,paid_at,redeemed_numbers,deleted_at,status_revision';
const from = 'Fonduehüsli Bülach <reservation@fonduehuesli.ch>';

async function checked(request: any) {
  const {data, error} = await request;
  if (error) {
    console.error('Voucher database operation failed', error.code);
    throw new Error('Die Gutscheindaten konnten nicht verarbeitet werden.');
  }
  return data;
}

async function lookup(id: string) {
  return checked(table().select('*').eq('id', id).maybeSingle());
}

async function ensureDocuments(row: any) {
  if (row.documents) return row;
  const documents = await createDocuments(row);
  const saved = await checked(table().update({documents}).eq('id', row.id).is('documents', null).select().maybeSingle());
  return saved || await lookup(row.id);
}

function preview(row: any) {
  const summary = Object.fromEntries(summaryFields.split(',').map(field => [field, row[field]]));
  return {...summary, documents: row.documents};
}

async function sentMessage(row: any) {
  const saved = row.reply_subject && row.reply_text ? {subject: row.reply_subject, text: row.reply_text} : null;
  if (!row.resend_id || !/^[0-9a-f-]{36}$/i.test(row.resend_id)) return saved;
  try {
    const credentials = await checked(admin.rpc('mail_credentials'));
    if (!credentials?.api_key) return saved;
    const response = await fetch('https://api.resend.com/emails/' + row.resend_id, {
      headers: {Authorization: 'Bearer ' + credentials.api_key},
      signal: AbortSignal.timeout(4500),
    });
    if (!response.ok) return saved;
    const mail = await response.json();
    return {subject: saved?.subject || mail.subject, text: saved?.text || mail.text, last_event: mail.last_event};
  } catch {
    return saved;
  }
}

async function finishDelivery(id: string, resendId: string | null = null) {
  return answer(await checked(admin.rpc('finish_voucher_delivery', {p_id: id, p_resend_id: resendId})));
}

async function sendVoucher(row: any, requestedReply: unknown) {
  if (row.deleted_at) return answer({error: 'Gelöschten Gutschein zuerst wiederherstellen.'}, 409);
  if (row.sent_at) return finishDelivery(row.id);
  if (row.mail_id) {
    const mail = await checked(admin.from('mail_inbox').select('voucher_sent_at').eq('id', row.mail_id).maybeSingle());
    if (mail?.voucher_sent_at) return answer({error: 'Für diese Anfrage wurde bereits ein Gutschein versendet.'}, 409);
  }
  const {documents} = await ensureDocuments(row);
  const credentials = await checked(admin.rpc('mail_credentials'));
  if (!credentials?.enabled || !credentials?.api_key) return answer({error: 'Der E-Mail-Versand ist noch nicht verbunden.'}, 409);
  const reply = row.first_send_attempt ? {subject: row.reply_subject || voucherReply(row).subject, text: row.reply_text || voucherReply(row).text} : checkedVoucherReply(requestedReply);
  const started = await checked(table().update({first_send_attempt: new Date().toISOString(), reply_subject: reply.subject, reply_text: reply.text})
    .eq('id', row.id).is('first_send_attempt', null).select('first_send_attempt,sent_at,reply_subject,reply_text').maybeSingle());
  const delivery = started || await checked(table().select('first_send_attempt,sent_at,reply_subject,reply_text').eq('id', row.id).single());
  if (delivery.sent_at) return finishDelivery(row.id);
  // Resend retains idempotency keys for 24 hours. Leave a margin before expiry.
  if (Date.now() - Date.parse(delivery.first_send_attempt) >= 23 * 60 * 60 * 1000) {
    return answer({error: 'Der frühere Versandstatus ist offen. Bitte im Versandprotokoll prüfen, ob die E-Mail angekommen ist.'}, 409);
  }
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + credentials.api_key,
      'Content-Type': 'application/json',
      'Idempotency-Key': 'fonduehuesli-voucher/' + row.id,
    },
    body: JSON.stringify({
      from, to: [row.email], reply_to: 'reservation@fonduehuesli.ch',
      subject: delivery.reply_subject || voucherReply(row).subject,
      text: delivery.reply_text || voucherReply(row).text,
      attachments: [
        {filename: 'Gutschein-' + row.voucher_no + '.pdf', content: documents.voucher},
        {filename: 'Rechnung-' + row.invoice_no + '.pdf', content: documents.invoice},
      ],
    }),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) {
    console.error('Voucher mail provider response', response.status);
    const problem = response.status === 401 || response.status === 403
      ? 'Der Maildienst hat den Versand abgelehnt. Bitte die Mailanbindung prüfen.'
      : 'Der Maildienst hat den Versand noch nicht bestätigt. Bitte erneut versuchen.';
    return answer({error: problem}, 502);
  }
  const result = await response.json();
  if (typeof result.id !== 'string' || !result.id) return answer({error: 'Der Maildienst hat keine Versandbestätigung geliefert.'}, 502);
  return finishDelivery(row.id, result.id);
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, {headers: cors});
  if (req.method !== 'POST') return answer({error: 'Methode nicht erlaubt.'}, 405);
  try {
    const jwt = req.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
    if (!jwt) return answer({error: 'Bitte anmelden.'}, 401);
    const {data: {user}, error} = await admin.auth.getUser(jwt);
    if (error || !user?.email_confirmed_at) return answer({error: 'Bitte erneut anmelden.'}, 401);
    const member = await checked(admin.from('team_members').select('active').eq('user_id', user.id).maybeSingle());
    if (!member?.active) return answer({error: 'Kein Teamzugriff.'}, 403);

    const raw = await req.text();
    if (raw.length > 18000) return answer({error: 'Die Eingabe ist zu lang.'}, 413);
    let body;
    try { body = JSON.parse(raw); } catch { return answer({error: 'Eingabe prüfen.'}, 400); }
    if (!body || typeof body !== 'object') return answer({error: 'Eingabe prüfen.'}, 400);

    if (body.action === 'sent') {
      const offset = body.offset ?? 0;
      if (!Number.isSafeInteger(offset) || offset < 0) return answer({error: 'Seitenangabe prüfen.'}, 400);
      const pageSize = 25;
      const records = await checked(table().select(summaryFields).not('sent_at', 'is', null)
        .order('sent_at', {ascending: false}).order('id', {ascending: false}).range(offset, offset + pageSize));
      return answer({items: records.slice(0, pageSize), next_offset: records.length > pageSize ? offset + pageSize : null});
    }
    if (body.action === 'list') {
      let query = table().select(summaryFields);
      query = body.deleted === true ? query.not('deleted_at', 'is', null) : query.is('deleted_at', null);
      const list = await checked(query
        .order('issued_on', {ascending: false}).order('serial', {ascending: false}).limit(100));
      return answer(list);
    }
    if (!['create', 'preview', 'send', 'status'].includes(body.action) ||
        typeof body.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.id)) {
      return answer({error: 'Aktion prüfen.'}, 400);
    }
    if (body.action === 'create') {
      if (!body.fields || typeof body.fields !== 'object') return answer({error: 'Eingabe prüfen.'}, 400);
      let fields;
      try { fields = await validateVoucher(body.fields); }
      catch (err) { return answer({error: (err as Error).message}, 400); }
      const mailId = body.mail_id ?? null;
      if (mailId !== null && (typeof mailId !== 'string' || !mailId.trim() || mailId.length > 200 || /[\u0000-\u001f\u007f]/.test(mailId))) {
        return answer({error: 'Mailanfrage prüfen.'}, 400);
      }
      if (mailId !== null) {
        const mail = await checked(admin.from('mail_inbox').select('voucher_sent_at').eq('id', mailId).maybeSingle());
        if (!mail) return answer({error: 'Mailanfrage nicht gefunden.'}, 404);
        if (mail.voucher_sent_at) return answer({error: 'Für diese Anfrage wurde bereits ein Gutschein versendet.'}, 409);
      }
      const row = await checked(admin.rpc('issue_voucher', {p_id: body.id, p_user: user.id, p_data: fields, p_mail_id: mailId}));
      if (row.deleted_at) return answer({error: 'Gelöschten Gutschein zuerst wiederherstellen.'}, 409);
      return answer(preview(await ensureDocuments(row)));
    }
    const row = await lookup(body.id);
    if (!row) return answer({error: 'Gutschein nicht gefunden.'}, 404);
    if (body.action === 'status') {
      if (!Number.isSafeInteger(body.revision) || body.revision < 0) return answer({error: 'Gutschein bitte neu laden.'}, 400);
      if (body.revision !== row.status_revision) return answer({error: 'Der Gutschein wurde inzwischen geändert. Bitte neu laden.'}, 409);
      const patch: any = {status_revision: row.status_revision + 1, status_updated_at: new Date().toISOString(), status_updated_by: user.id};
      const keys = ['paid', 'redeemed_numbers', 'deleted'].filter(key => Object.hasOwn(body, key));
      if (!keys.length || (keys.includes('deleted') && keys.length > 1)) return answer({error: 'Statusänderung prüfen.'}, 400);
      if (row.deleted_at && !keys.includes('deleted')) return answer({error: 'Gelöschten Gutschein zuerst wiederherstellen.'}, 409);
      if (keys.includes('paid')) {
        if (typeof body.paid !== 'boolean') return answer({error: 'Zahlungsstatus prüfen.'}, 400);
        patch.paid_at = body.paid ? row.paid_at || new Date().toISOString() : null;
      }
      if (keys.includes('redeemed_numbers')) {
        const validNumbers = row.voucher_numbers?.length ? row.voucher_numbers : [row.voucher_no];
        if (!Array.isArray(body.redeemed_numbers) || body.redeemed_numbers.length > validNumbers.length ||
          body.redeemed_numbers.some((number: unknown) => typeof number !== 'string' || !validNumbers.includes(number)) ||
          new Set(body.redeemed_numbers).size !== body.redeemed_numbers.length) return answer({error: 'Gutscheinnummer prüfen.'}, 400);
        patch.redeemed_numbers = body.redeemed_numbers;
      }
      if (keys.includes('deleted')) {
        if (typeof body.deleted !== 'boolean') return answer({error: 'Löschstatus prüfen.'}, 400);
        patch.deleted_at = body.deleted ? row.deleted_at || new Date().toISOString() : null;
      }
      const saved = await checked(table().update(patch).eq('id', row.id).eq('status_revision', body.revision).select(summaryFields).maybeSingle());
      if (!saved) return answer({error: 'Der Gutschein wurde inzwischen geändert. Bitte neu laden.'}, 409);
      return answer(preview(saved));
    }
    if (body.action === 'send') return await sendVoucher(row, body.reply);
    const saved = await ensureDocuments(row);
    return answer(body.include_message === true && saved.sent_at
      ? {...preview(saved), mail: await sentMessage(saved)}
      : preview(saved));
  } catch (err) {
    console.error('Voucher operation failed', (err as Error).name);
    return answer({error: 'Die Aktion konnte nicht abgeschlossen werden. Bitte erneut versuchen.'}, 500);
  }
});

