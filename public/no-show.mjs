import {escapeHTML as e} from './core.mjs';
import {canInvoiceNoShow, noShowDefaults, askNoShowAfterStatusChange} from './no-show-core.mjs';

export function closeNoShowDialogs() {
  document.querySelectorAll('dialog[data-no-show-dialog]').forEach(dialog => dialog.close());
}

export function noShowButton(booking) {
  return canInvoiceNoShow(booking) ? `<button type="button" class="secondary small no-print" data-no-show="${e(booking.id)}">No-Show-Rechnung</button>` : '';
}

export function promptNoShow(previous, next, options) {
  if (!askNoShowAfterStatusChange(previous, next)) return;
  const prompt = document.createElement('dialog');
  prompt.dataset.noShowDialog = 'true';
  prompt.innerHTML = `<div class="dialog-head"><h2>No-Show-Rechnung?</h2></div>
    <p>Der Status wurde auf «${e(next.status)}» geändert. Soll für diese Reservation eine No-Show-Rechnung vorbereitet werden?</p>
    <div class="actions"><button type="button" data-no>Ohne Rechnung fortfahren</button><button type="button" data-yes>Ja, Rechnung vorbereiten</button></div>`;
  document.body.append(prompt);
  prompt.onclose = () => prompt.remove();
  prompt.querySelector('[data-no]').onclick = () => prompt.close();
  prompt.querySelector('[data-yes]').onclick = () => {prompt.close(); openNoShowDialog(next, options);};
  prompt.showModal();
}

export async function openNoShowDialog(booking, {req, notice}) {
  const dialog = document.createElement('dialog');
  dialog.className = 'no-show-dialog';
  dialog.dataset.noShowDialog = 'true';
  document.body.append(dialog);
  let invoice = null;
  let busy = false;
  let disposed = false;
  let pdfURL = '';
  const call = body => req('/functions/v1/no-show', {method: 'POST',
    body: {...body, reservation_id: booking.id}, timeoutMs: 60000});
  const revoke = () => {if (pdfURL) URL.revokeObjectURL(pdfURL); pdfURL = '';};
  const close = () => {if (!busy) dialog.close();};
  dialog.oncancel = event => {if (busy) event.preventDefault();};
  dialog.onclose = () => {disposed = true; revoke(); dialog.remove();};
  const heading = () => `<div class="dialog-head"><h2>No-Show-Rechnung</h2><button type="button" class="quiet" data-close aria-label="Schliessen">✕</button></div>`;
  const bindClose = () => {dialog.querySelector('[data-close]').onclick = close;};
  const feedback = message => {dialog.querySelector('[data-feedback]').textContent = message;};
  function form() {
    revoke();
    const values = invoice ? {...invoice.details, amount: (invoice.details.amount_cents / 100).toFixed(2)} : noShowDefaults(booking);
    const input = (key, label, type = 'text', attrs = '') => `<label>${label}<input name="${key}" type="${type}" value="${e(values[key])}" ${attrs}></label>`;
    dialog.innerHTML = heading() + `<p>${e(booking.date.split('-').reverse().join('.'))} · ${e(booking.time || 'Zeit offen')} · ${booking.people} Personen</p>
      <form class="stack" data-invoice-form><div class="two">
      ${input('name', 'Rechnungsname', 'text', 'required maxlength="70"')}
      ${input('company', 'Firma / Gruppe', 'text', 'maxlength="70"')}
      ${input('email', 'E-Mail-Adresse', 'email', 'required maxlength="254"')}
      ${input('street', 'Strasse / Hausnummer', 'text', 'required maxlength="70"')}
      ${input('postcode', 'Postleitzahl', 'text', 'required maxlength="10"')}
      ${input('city', 'Ort', 'text', 'required maxlength="35"')}
      ${input('country', 'Land (CH, DE, …)', 'text', 'required pattern="[A-Za-z]{2}" maxlength="2"')}
      ${input('due_on', 'Zahlbar bis', 'date', 'required')}
      ${input('amount', 'Gesamtbetrag CHF (manuell)', 'text', 'required inputmode="decimal" placeholder="Betrag eingeben"')}
      </div><label>Rechnungstext<textarea name="explanation" rows="7" maxlength="700" required>${e(values.explanation)}</textarea></label>
      <p data-feedback role="alert"></p><div class="actions"><button type="button" class="secondary" data-cancel>Abbrechen</button><button>Mail- und PDF-Vorschau erstellen</button></div></form>`;
    bindClose();
    dialog.querySelector('[data-cancel]').onclick = close;
    dialog.querySelector('form').onsubmit = async event => {
      event.preventDefault();
      if (busy) return;
      busy = true;
      const button = event.target.querySelector('button:not([type="button"])');
      button.disabled = true;
      feedback('Rechnungsvorschau wird erstellt …');
      try {
        const result = await call({action: 'prepare', details: Object.fromEntries(new FormData(event.target)), revision: invoice?.revision});
        if (disposed) return;
        invoice = result.invoice;
        preview();
      } catch (error) {if (!disposed) feedback(error.message);}
      finally {busy = false; button.disabled = false;}
    };
  }
  function preview(warning = '') {
    revoke();
    const bytes = Uint8Array.from(atob(invoice.document), character => character.charCodeAt(0));
    pdfURL = URL.createObjectURL(new Blob([bytes], {type: 'application/pdf'}));
    const sent = invoice.state === 'sent';
    const mail = invoice.mail_preview;
    const sendable = ['draft', 'failed'].includes(invoice.state) && Boolean(mail);
    if(sent){
      dialog.innerHTML=heading()+`<section class="card" role="status" data-sent-confirmation tabindex="-1">
        <h3>No-Show-Rechnung versendet</h3>
        <p><strong>${e(invoice.invoice_no)}</strong> · CHF ${(invoice.details.amount_cents/100).toFixed(2)}</p>
        <p>An: <strong>${e(invoice.details.email)}</strong><br>Versendet am ${e(new Intl.DateTimeFormat('de-CH',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Zurich'}).format(new Date(invoice.sent_at)))}</p>
        <p>Die Nachricht wurde vom Mailserver zum Versand angenommen.</p>
        ${warning?`<p role="alert">${e(warning)}</p>`:''}
        <p><a href="${pdfURL}" download="Rechnung-${e(invoice.invoice_no)}.pdf">Versendete Rechnung herunterladen</a></p>
      </section><div class="actions"><button type="button" data-close-preview>Schliessen</button></div>`;
      bindClose();dialog.querySelector('[data-close-preview]').onclick=close;
      dialog.scrollTop=0;dialog.querySelector('[data-sent-confirmation]').focus();return;
    }
    dialog.innerHTML = heading() + `<p><strong>${e(invoice.invoice_no)}</strong> · CHF ${(invoice.details.amount_cents / 100).toFixed(2)} · An ${e(invoice.details.email)}</p>
      <section aria-label="Vollständige Mailvorschau" class="card" data-mail-preview>
        <h3>Mailvorschau</h3>
        ${mail ? `<dl><dt>Von</dt><dd>${e(mail.from)}</dd><dt>An</dt><dd>${e(mail.to)}</dd><dt>Betreff</dt><dd>${e(mail.subject)}</dd><dt>Anhang</dt><dd>${e(mail.attachment)}</dd></dl>
        <div data-mail-text style="white-space:pre-wrap;overflow-wrap:anywhere">${e(mail.text)}</div>` : '<p role="alert">Mailvorschau fehlt. Bitte Rechnung erneut öffnen.</p>'}
      </section>
      <p><a href="${pdfURL}" download="Rechnung-${e(invoice.invoice_no)}.pdf">Rechnung als PDF herunterladen</a></p>
      <iframe title="PDF-Vorschau No-Show-Rechnung" src="${pdfURL}" style="width:100%;height:48vh;border:1px solid #d6c5ae"></iframe>
      <p data-feedback role="status">${e(warning || (sent ? 'Versendet am ' + new Date(invoice.sent_at).toLocaleString('de-CH') : sendable ? '' : 'Versandstatus offen. Bitte vor einem weiteren Versand im Postfach prüfen.'))}</p>
      ${sendable ? '<label class="check"><input type="checkbox" data-reviewed> Ich habe Nicht-Erscheinen, akzeptierten Reservationshinweis, Betrag, Empfänger und vollständigen Mailtext geprüft.</label>' : ''}
      <div class="actions"><button type="button" class="secondary" data-close-preview>Schliessen</button>
      ${['draft', 'failed'].includes(invoice.state) ? '<button type="button" class="secondary" data-edit-invoice>Rechnung bearbeiten</button>' : ''}
      ${sendable ? '<button type="button" data-send disabled>Rechnung per E-Mail senden</button>' : ''}</div>`;
    bindClose();
    dialog.querySelector('[data-close-preview]').onclick = close;
    if (['draft', 'failed'].includes(invoice.state)) dialog.querySelector('[data-edit-invoice]').onclick = form;
    if (!sendable) return;
    const reviewed = dialog.querySelector('[data-reviewed]');
    const send = dialog.querySelector('[data-send]');
    reviewed.onchange = () => {send.disabled = !reviewed.checked;};
    send.onclick = async () => {
      if (busy || !reviewed.checked) return;
      busy = true;
      send.disabled = true;
      dialog.querySelectorAll('button').forEach(button => {button.disabled = true;});
      feedback('Rechnung wird versendet …');
      try {
        const result = await call({action: 'send', revision: invoice.revision, reviewed: true});
        if (disposed) return;
        invoice = result.invoice;
        preview(result.warning);
        notice('No-Show-Rechnung versendet.');
      } catch (error) {
        if (disposed) return;
        try {invoice = (await call({action: 'get'})).invoice; preview(invoice.state === 'sent' ? '' : error.message);}
        catch {feedback(error.message + ' Bitte die Rechnung erneut öffnen und den Versandstatus prüfen.');}
      } finally {
        busy = false;
        dialog.querySelectorAll('[data-close],[data-close-preview]').forEach(button => {button.disabled = false;});
      }
    };
  }
  dialog.innerHTML = heading() + '<p data-feedback role="status">Rechnung wird geladen …</p>';
  bindClose();
  dialog.showModal();
  try {
    invoice = (await call({action: 'get'})).invoice;
    if (disposed) return;
    if (invoice?.document && invoice.state !== 'draft') preview();
    else form();
  } catch (error) {if (!disposed) feedback(error.message);}
}
