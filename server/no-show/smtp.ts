import nodemailer from 'npm:nodemailer@10.6.4';

export const MAILBOX = 'reservation@fonduehuesli.ch';

export function stackmailConfigured() {
  return Boolean(Deno.env.get('FONDUE_STACKMAIL_PASSWORD'));
}

function smtp() {
  const pass = Deno.env.get('FONDUE_STACKMAIL_PASSWORD');
  if (!pass) throw Error('Das Postfachpasswort fehlt in Supabase.');
  return nodemailer.createTransport({
    host: 'smtp.stackmail.com',
    port: 465,
    secure: true,
    auth: { user: MAILBOX, pass },
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 10000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
}

export function verifyStackmail() {
  return smtp().verify();
}

type Message = {
  from: string;
  to: string[];
  reply_to: string;
  subject: string;
  text: string;
  html?: string;
  headers?: Record<string, string>;
  attachments?: Array<{filename: string; content: Uint8Array}>;
};

export async function sendStackmail(message: Message, key: string, rpc: (name: string, args: unknown) => Promise<any>) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  const hash = Array.from(new Uint8Array(bytes), value => value.toString(16).padStart(2, '0')).join('');
  const messageId = '<' + hash + '@fonduehuesli.ch>';
  const p_key = hash;
  const transport = smtp();
  const state = await rpc('stackmail_delivery', {p_key, p_action:'claim'});
  if (state === 'sent') return {id: messageId};
  if (state !== 'claimed') throw Error('Der Versandstatus ist unklar und muss im Postfach geprüft werden.');

  try {
    await transport.sendMail({
      from: message.from,
      to: message.to,
      replyTo: message.reply_to,
      subject: message.subject,
      text: message.text,
      html: message.html,
      headers: message.headers,
      attachments: message.attachments,
      messageId,
      envelope: {from: MAILBOX, to: message.to},
    });
  } catch (error) {
    const failure = error as {code?: string; responseCode?: number; command?: string};
    // A disconnect after DATA can hide a successful delivery. Keep that attempt blocked.
    if (['EAUTH','EENVELOPE','EDNS'].includes(failure.code || '') ||
        (failure.responseCode && failure.responseCode >= 400 && failure.responseCode <= 599)) {
      await rpc('stackmail_delivery', {p_key, p_action:'failed'});
      throw Error('1aHosting hat die Nachricht abgelehnt. Der Versand kann erneut versucht werden.');
    }
    throw Error('1aHosting hat den Versandstatus nicht bestätigt. Das Postfach vor einem erneuten Versand prüfen.');
  }
  await rpc('stackmail_delivery', {p_key, p_action:'sent'});
  return {id: messageId};
}

