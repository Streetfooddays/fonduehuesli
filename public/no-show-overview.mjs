import {escapeHTML as e} from './core.mjs';
import {swissNow, canRemindInvoice} from './no-show-core.mjs';

const dates = value => value ? String(value).slice(0, 10).split('-').reverse().join('.') : '–';
const timestamp = value => value ? new Intl.DateTimeFormat('de-CH', {dateStyle:'short',timeStyle:'short',timeZone:'Europe/Zurich'}).format(new Date(value)) : '–';
const money = cents => 'CHF ' + (Number(cents || 0)/100).toFixed(2);
const dispatch = {draft:'Entwurf',sending:'Versand läuft',failed:'Versand fehlgeschlagen',uncertain:'Versand unklar',sent:'Versendet'};
const reminder = {sending:'Mahnversand läuft',failed:'Mahnversand fehlgeschlagen',uncertain:'Mahnversand unklar – Postfach prüfen'};
const resend = {sending:'Erneuter Versand läuft',failed:'Erneuter Versand fehlgeschlagen',uncertain:'Erneuter Versand unklar'};
export function paymentLabel(row, today = swissNow().date) {
  if (row.state !== 'sent') return '–';
  if (row.payment_status === 'paid') return 'Bezahlt';
  if (row.payment_status === 'open') return row.details?.due_on && row.details.due_on < today ? 'Überfällig' : 'Offen';
  return 'Nicht geprüft';
}

function permanentReminderInfo(row,label) {
  if (row.state!=='sent' || row.payment_status==='paid') return '';
  if (label==='Nicht geprüft') return '<small>Zahlung zuerst prüfen</small>';
  if (row.reminder_due_on && row.reminder_due_on>=swissNow().date) return '<small>Mahnfrist läuft</small>';
  return '';
}

export function renderNoShowOverview(root, {req, notice}) {
  let invoices = [], busy = false, disposed = false, query = '', filter = 'all';
  const call = body => req('/functions/v1/no-show', {method:'POST',body,timeoutMs:60000});
  root.innerHTML = `<section class="card"><h2>No-Show-Rechnungen</h2>
    <p class="muted">Gespeicherte Originalrechnungen. Zahlungseingänge manuell bestätigen. Mahnungen für überfällige, offene Rechnungen und erneuter Rechnungsversand erfolgen nur nach ausdrücklicher Bestätigung.</p>
    <div class="toolbar"><label>Suchen<input data-ns-search placeholder="Name, E-Mail, Rechnungsnummer"></label>
    <label>Filter<select data-ns-filter><option value="all">Alle Rechnungen</option><option value="sent">Versendet</option><option value="Nicht geprüft">Zahlung nicht geprüft</option><option value="Offen">Offen</option><option value="Überfällig">Überfällig</option><option value="Bezahlt">Bezahlt</option></select></label>
    <button class="secondary" data-ns-reload>Aktualisieren</button></div>
    <p role="status" data-ns-status></p><div data-ns-list></div></section>`;
  const $ = selector => root.querySelector(selector);
  const feedback = msg => {if (!disposed) $('[data-ns-status]').textContent = msg;};
  function draw() {
    if (disposed) return;
    const visible = invoices.filter(r => {
      const matches = [r.invoice_no,r.details?.name,r.details?.company,r.details?.email].join(' ').toLowerCase().includes(query.toLowerCase());
      return matches && (filter === 'all' || filter === r.state || filter === paymentLabel(r));
    });
    $('[data-ns-list]').innerHTML = `<p class="muted">${visible.length} von ${invoices.length} Rechnungen</p>
      <div class="sheet"><div class="table-scroll"><table><thead><tr><th>Rechnung</th><th>Rechnungsempfänger</th><th>Reservation</th><th>Betrag</th><th>Versandstatus</th><th>Zahlbar bis</th><th>Zahlungsstatus</th><th>Mahnung</th><th>Aktionen</th></tr></thead><tbody>${visible.map(r => {
        const d = r.details || {}, label = paymentLabel(r);
        const selected = value => r.payment_status === value ? ' selected' : '';
        return `<tr><td><strong>${e(r.invoice_no)}</strong><small>${dates(r.created_at)}</small></td>
          <td><strong>${e(d.name)}</strong><small>${e(d.company)}</small><small>${e(d.email)}</small></td>
          <td>${dates(r.reservation_date)}<small>${e(r.people || '–')} Pers.</small></td><td>${money(d.amount_cents)}</td>
          <td><span class="badge ${r.state==='sent'?'confirmed':''}">${e(dispatch[r.state] || r.state)}</span><small>${timestamp(r.sent_at)}</small>
          ${r.last_resent_at ? `<small>Erneut: ${timestamp(r.last_resent_at)}</small>` : ''}
          ${resend[r.resend_state] ? `<small>${e(resend[r.resend_state])}</small>` : ''}</td>
          <td>${dates(d.due_on)}</td><td><strong>${e(label)}</strong>
          ${r.state==='sent' ? `<select data-ns-payment="${e(r.reservation_id)}" aria-label="Zahlungsstatus ${e(r.invoice_no)}"><option value="unknown"${selected('unknown')}>Nicht geprüft</option><option value="open"${selected('open')}>Offen</option><option value="paid"${selected('paid')}>Bezahlt</option></select>${r.paid_at ? `<small>${timestamp(r.paid_at)}</small>` : ''}` : ''}</td>
          <td>${r.last_reminded_at ? `<strong>${e(r.reminder_count)}× versendet</strong><small>${timestamp(r.last_reminded_at)}</small><small>Neue Frist: ${dates(r.reminder_due_on)}</small>${r.reminder_copy===false?'<small>Gesendet-Kopie nicht bestätigt</small>':''}` : '–'}
          ${reminder[r.reminder_state] ? `<small>${e(reminder[r.reminder_state])}</small>` : ''}</td>
          <td><div class="toolbar"><button class="secondary small" data-ns-pdf="${e(r.reservation_id)}">PDF</button>
          ${r.state==='sent' ? `<button class="secondary small" data-ns-resend="${e(r.reservation_id)}" ${['sending','uncertain'].includes(r.resend_state)?'disabled':''}>Erneut versenden</button>` : ''}
          ${canRemindInvoice(r) ? `<button class="secondary small" data-ns-remind="${e(r.reservation_id)}">${r.reminder_count ? 'Weitere Mahnung' : 'Mahnung senden'}</button>` : permanentReminderInfo(r,label)}</div></td></tr>`;
      }).join('') || '<tr><td colspan="9" class="empty">Keine Rechnungen für diese Auswahl.</td></tr>'}</tbody></table></div></div>`;
    const find = id => invoices.find(r => r.reservation_id === id);
    root.querySelectorAll('[data-ns-pdf]').forEach(button => button.onclick = () => run(async () => {
      const {invoice} = await call({action:'get',reservation_id:button.dataset.nsPdf});
      if (!invoice?.document) throw Error('Für diese Rechnung ist noch kein PDF gespeichert.');
      if (disposed) return;
      const bytes = Uint8Array.from(atob(invoice.document), c => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], {type:'application/pdf'}));
      const link = document.createElement('a'); link.href=url; link.download='Rechnung-'+invoice.invoice_no+'.pdf'; link.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    }, false));
    root.querySelectorAll('[data-ns-payment]').forEach(select => select.onchange = () => {
      const row = find(select.dataset.nsPayment), value = select.value;
      if (busy || !row || value===row.payment_status) {draw();return;}
      run(async () => {
        await call({action:'payment',reservation_id:row.reservation_id,payment_status:value,previous_status:row.payment_status});
        feedback('Zahlungsstatus gespeichert.');
      });
    });
    root.querySelectorAll('[data-ns-remind]').forEach(button => button.onclick = () => {
      const row=find(button.dataset.nsRemind);
      if (busy || !row) return;
      run(async () => {
        const {preview,revision,reminder_attempt}=await call({action:'reminder_preview',reservation_id:row.reservation_id});
        if (disposed || !window.confirm('Mahnung an '+preview.to+' senden?\n\nBetreff: '+preview.subject+'\n\n'+preview.text+'\n\nAnhang: '+preview.attachment)) return;
        const result=await call({action:'remind',reservation_id:row.reservation_id,revision,reminder_attempt,due_on:preview.due_on,reviewed:true});
        notice(result.warning || 'Mahnung versendet.');
        feedback(result.warning || 'Mahnung versendet.');
      });
    });
    root.querySelectorAll('[data-ns-resend]').forEach(button => button.onclick = () => {
      const row=find(button.dataset.nsResend);
      if (busy || !row) return;
      if (!window.confirm(`Originalrechnung ${row.invoice_no} über ${money(row.details.amount_cents)} erneut an ${row.details.email} senden? Rechnungsnummer und Zahlungsfrist bleiben unverändert.`)) return;
      run(async () => {
        const result=await call({action:'resend',reservation_id:row.reservation_id,revision:row.revision,resend_attempt:row.resend_attempt,reviewed:true});
        notice(result.warning || 'No-Show-Rechnung erneut versendet.');
        feedback(result.warning || 'Rechnung erneut versendet.');
      });
    });
  }
  async function load() {
    const list=[]; let next=null;
    do {
      const result=await call({action:'list',before:next});
      if (disposed) return;
      list.push(...result.invoices); next=result.next;
    } while(next != null);
    invoices=list; draw();
  }
  async function run(action, refresh=true) {
    if (busy || disposed) return;
    busy=true;
    root.querySelectorAll('button,select').forEach(b=>b.disabled=true);
    feedback('Wird verarbeitet …');
    let error='';
    try {await action();} catch(err) {error=err.message;}
    if (!disposed && refresh) {
      try {await load();} catch(err) {error+=(error?' · ':'')+err.message;}
    }
    busy=false;
    if (!disposed) {
      $('[data-ns-reload]').disabled=false;
      $('[data-ns-filter]').disabled=false;
      draw();
      if(error) feedback(error); else if($('[data-ns-status]').textContent==='Wird verarbeitet …') feedback('');
    }
  }
  $('[data-ns-search]').oninput=ev=>{query=ev.target.value;if(!busy)draw();};
  $('[data-ns-filter]').onchange=ev=>{filter=ev.target.value;if(!busy)draw();};
  $('[data-ns-reload]').onclick=()=>run(load,false);
  run(load,false);
  return ()=>{disposed=true;};
}
