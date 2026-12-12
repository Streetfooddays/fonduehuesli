import {ImapFlow} from 'npm:imapflow@2.12.2';
import nodemailer from 'npm:nodemailer@10.6.4';
import {MAILBOX} from './smtp.ts';

export async function saveSentCopy(message: any, messageId: string) {
  const imap = new ImapFlow({
    host: 'imap.stackmail.com', port: 993, secure: true,
    auth: {user: MAILBOX, pass: Deno.env.get('FONDUE_STACKMAIL_PASSWORD')!},
    logger: false, connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 15000,
  });
  try {
    await imap.connect();
    const folders = await imap.list();
    const sent = folders.find(folder => folder.specialUse === '\\Sent') ||
      folders.find(folder => /^(sent|sent messages|gesendet|gesendete elemente)$/i.test(folder.name));
    if (!sent) return false;
    await imap.mailboxOpen(sent.path);
    const existing = await imap.search({header: {'Message-ID': messageId}}, {uid: true});
    if (!existing || existing.length === 0) {
      const transport = nodemailer.createTransport({streamTransport: true, buffer: true,
        newline: 'windows', disableFileAccess: true, disableUrlAccess: true});
      const mime = await transport.sendMail({
        from: message.from, to: message.to, replyTo: MAILBOX, subject: message.subject,
        text: message.text, attachments: message.attachments, messageId,
      });
      await imap.append(sent.path, mime.message, ['\\Seen']);
    }
    return true;
  } finally {
    imap.close();
  }
}
