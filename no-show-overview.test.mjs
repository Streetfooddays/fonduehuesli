import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {renderNoShowOverview,paymentLabel} from './public/no-show-overview.mjs';
test('payment labels distinguish unverified historic invoices from overdue and paid',()=>{
 const base={state:'sent',details:{due_on:'2026-12-20'}};
 assert.equal(paymentLabel({...base,payment_status:'unknown'},'2026-12-21'),'Nicht geprüft');
 assert.equal(paymentLabel({...base,payment_status:'open'},'2026-12-21'),'Überfällig');
 assert.equal(paymentLabel({...base,payment_status:'open'},'2026-12-20'),'Offen');
 assert.equal(paymentLabel({...base,payment_status:'paid'},'2026-12-21'),'Bezahlt');
});
test('menu overview loads all pages without sending, and cancel resend leaves invoice unchanged',async()=>{
 const {document,window}=parseHTML('<main id="root"></main>');
 const root=document.querySelector('main'),calls=[];
 const row={invoice_no:'NS-1',reservation_id:'res1',revision:2,resend_attempt:0,state:'sent',payment_status:'unknown',details:{name:'Test <Guest>',email:'test@example.invalid',amount_cents:5000,due_on:'2026-12-20'}};
 globalThis.window=window;window.confirm=()=>false;
 const dispose=renderNoShowOverview(root,{req:async(path,{body})=>{
   calls.push(body);
   return body.before ? {invoices:[{...row,invoice_no:'NS-0',reservation_id:'res0'}],next:null} : {invoices:[row],next:1};
 },notice:()=>{}});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(root.querySelectorAll('tbody tr').length,2);
 assert.match(root.textContent,/Nicht geprüft/);
 assert.match(root.textContent,/Test <Guest>/);
 assert.equal(root.querySelectorAll('guest').length,0);
 root.querySelector('[data-ns-resend]').onclick();
 assert.deepEqual(calls.map(c=>c.action),['list','list']);
 dispose(); delete globalThis.window;
});
