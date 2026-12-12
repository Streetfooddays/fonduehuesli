import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {openNoShowDialog, promptNoShow} from './public/no-show.mjs';
import {noShowMailPreview} from './server/no-show/mail-preview.mjs';
import {noShowDefaults} from './public/no-show-core.mjs';

function mount(t) {
  const {window, document} = parseHTML('<html><body></body></html>');
  const originalFormData = globalThis.FormData;
  globalThis.window = window;
  globalThis.document = document;
  window.HTMLElement.prototype.showModal = function () {this.setAttribute('open', '');};
  window.HTMLElement.prototype.close = function () {this.removeAttribute('open'); this.onclose?.();};
  globalThis.FormData = class {
    constructor(form) {this.values = [...form.querySelectorAll('[name]')].map(input => [input.name, input.value]);}
    [Symbol.iterator]() {return this.values[Symbol.iterator]();}
  };
  t.after(() => {
    for (const dialog of document.querySelectorAll('dialog')) dialog.close();
    globalThis.FormData = originalFormData;
    delete globalThis.window;
    delete globalThis.document;
  });
  return document;
}
const booking = {id: 'synthetic', date: '2000-12-01', time: '18:00', people: 2, status: 'Bestätigt',
  data: JSON.stringify({first: 'Muster', last: 'Gast', email: 'example@example.invalid'})};

test('opening and previewing never send, amount starts empty, and sending requires deliberate review', async t => {
  const document = mount(t);
  const calls = [];
  let invoice;
  const req = async (url, {body}) => {
    calls.push(body);
    if (body.action === 'prepare') invoice = {invoice_no: 'NS-TEST', revision: 2, state: 'draft', document: 'UERG',
      details: {...body.details, amount_cents: 4500}};
    if (invoice) invoice.mail_preview = noShowMailPreview({...invoice, reservation_snapshot: booking});
    if (body.action === 'send') invoice = {...invoice, state: 'sent', sent_at: '2026-12-12T12:00:00Z'};
    return {invoice};
  };
  await openNoShowDialog(booking, {req, notice() {}});
  const form = document.querySelector('form');
  assert.equal(form.querySelector('[name=amount]').value, '');
  assert(form.querySelector('[name=explanation]').value.includes('beim Absenden der Reservation akzeptierte Hinweis'));
  form.querySelector('[name=amount]').value = '45.00';
  await form.onsubmit({target: form, preventDefault() {}});
  assert.deepEqual(calls.map(call => call.action), ['get', 'prepare']);
  assert.equal(document.querySelector('[data-mail-text]').textContent, invoice.mail_preview.text);
  assert(document.querySelector('[data-mail-preview]').textContent.includes(invoice.mail_preview.subject));
  assert(document.querySelector('[data-mail-preview]').textContent.includes(invoice.details.email));
  const send = document.querySelector('[data-send]');
  assert.equal(send.disabled, true);
  await send.onclick();
  assert.equal(calls.length, 2);
  const review = document.querySelector('[data-reviewed]');
  review.checked = true;
  review.onchange();
  assert.equal(send.disabled, false);
  await send.onclick();
  assert.equal(calls.at(-1).reviewed, true);
  assert(document.body.textContent.includes('Versendet am'));
  assert(document.querySelector('[data-sent-confirmation]'));
  assert.equal(document.querySelector('iframe'),null);
  assert.equal(document.querySelector('[data-send]'),null);
  document.querySelector('[data-close-preview]').click();
  assert.equal(document.querySelector('dialog'),null);
});
test('status prompt offers an explicit no-invoice action without calling the mail service', t => {
  const document = mount(t);
  let called = false;
  promptNoShow(booking, {...booking, status: 'Storniert'}, {req() {called = true;}, notice() {}});
  assert(document.querySelector('[data-yes]'));
  document.querySelector('[data-no]').click();
  assert.equal(document.querySelector('dialog'), null);
  assert.equal(called, false);
});

test('reopening an already sent invoice shows confirmation and never sends again',async t=>{
 const document=mount(t),calls=[];
 await openNoShowDialog(booking,{notice(){},req:async(url,{body})=>{
  calls.push(body.action);
  return {invoice:{invoice_no:'NS-SENT',state:'sent',document:'UERG',sent_at:'2026-12-12T22:16:18Z',details:{email:'sent@example.invalid',amount_cents:4500}}};
 }});
 assert.deepEqual(calls,['get']);assert(document.querySelector('[data-sent-confirmation]'));
 assert.equal(document.querySelector('[data-send]'),null);assert(document.body.textContent.includes('23:16'));
});
test('a timed-out send that is subsequently confirmed sent shows success without a retry',async t=>{
 const document=mount(t),calls=[];
 let invoice;
 await openNoShowDialog(booking,{notice(){},req:async(url,{body})=>{
  calls.push(body.action);
  if(body.action==='prepare')invoice={invoice_no:'NS-TEST',revision:2,state:'draft',document:'UERG',details:{...body.details,amount_cents:4500}};
  if(invoice)invoice.mail_preview=noShowMailPreview({...invoice,reservation_snapshot:booking});
  if(body.action==='send'){invoice={...invoice,state:'sent',sent_at:'2026-12-12T22:16:18Z'};throw Error('Zeitüberschreitung');}
  return {invoice};
 }});
 const form=document.querySelector('form');form.querySelector('[name=amount]').value='45';
 await form.onsubmit({target:form,preventDefault(){}});
 const reviewed=document.querySelector('[data-reviewed]');reviewed.checked=true;reviewed.onchange();
 await document.querySelector('[data-send]').onclick();
 assert.deepEqual(calls,['get','prepare','send','get']);assert(document.querySelector('[data-sent-confirmation]'));
 assert(!document.body.textContent.includes('Zeitüberschreitung'));assert.equal(document.querySelector('[data-send]'),null);
});
