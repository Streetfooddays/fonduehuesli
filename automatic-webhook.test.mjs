import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';import {stripTypeScriptTypes} from 'node:module';
import {runAutomaticConfirmation,FROM} from './server/resend-mail/automatic-core.mjs';
import {isVoucherRequest} from './server/resend-mail/voucher-request.mjs';
import {reservationReceipt,receiptDeliveryKey} from './server/resend-mail/receipt.mjs';
for (const [title, subject, voucher] of [
 ['signed incoming webhook saves a provisional entry with automation disabled', 'Synthetic', false],
 ['voucher order stays a mail inquiry despite having complete reservation fields', 'Neue Formulareingabe: Gutschein Bestellung', true],
]) test(title,async()=>{
 const rpcCalls=[],providerCalls=[];let handler;
 const client={rpc:async(name,p)=>{rpcCalls.push(name);if(name==='mail_ingest')assert.equal(p.p.candidate,!voucher);return {data:name==='mail_credentials'?{enabled:true,api_key:'synthetic',signing_secret:'synthetic'}:name==='automatic_confirmation_context'?{enabled:false}:{ok:true,reservation_id:'synthetic-provisional'}};}};
 const source=stripTypeScriptTypes(fs.readFileSync('server/resend-mail/index.ts','utf8').replace(/^import .*\n/gm,''),{mode:'strip'});
 const sandbox={reservationReceipt,receiptDeliveryKey,createClient:()=>client,runAutomaticConfirmation,isVoucherRequest,FROM,parseMail:()=>({draft:{},issues:[],complete:true}),htmlText:()=>'',verifySignature:async()=>true,reservationCandidate:()=>true,Response,Request,AbortSignal,JSON,Error,Deno:{env:{get:()=> 'synthetic-runtime'},serve:fn=>handler=fn},fetch:async(url)=>{providerCalls.push(url);assert(url.includes('/emails/receiving/'),'Disabled automation must not call domain or sending endpoints');return Response.json({to:['reservation@uesheuante.resend.app'],text:'Synthetic',from:'test@example.invalid',subject});}};
 vm.createContext(sandbox);vm.runInContext(source,sandbox);
 const response=await handler(new Request('https://synthetic.invalid',{method:'POST',headers:{'svix-id':'synthetic'},body:JSON.stringify({type:'email.received',data:{email_id:'00000000-0000-4000-8000-000000000001'}})}));
 assert.equal(response.status,200);assert.equal((await response.json()).automatic.state,voucher?'manual':'disabled');assert.deepEqual(rpcCalls,voucher?['mail_credentials','mail_ingest']:['mail_credentials','mail_ingest','automatic_confirmation_context']);assert.equal(providerCalls.length,1);
});

test('a signed reply is parsed from the entire thread and never enters automatic creation or sending',async()=>{
 const {parseMail,htmlText,reservationCandidate}=await import('./server/resend-mail/mail-core.mjs');const calls=[],providerCalls=[];let handler;
 const client={rpc:async(name,p)=>{calls.push([name,p]);return {data:name==='mail_credentials'?{enabled:true,api_key:'synthetic',signing_secret:'synthetic'}:{ok:true,reservation_id:null}};}};
 const text='Wir kommen mit 8 Personen.\n\n-----Original Message-----\nVon: Anna Muster <anna@example.invalid>\n\nNachname: Muster\nVorname: Anna\nDatum: 12.12.2026\nUhrzeit: 18:30\nAnzahl Personen: 6\nE-Mail: anna@example.invalid';
 const source=stripTypeScriptTypes(fs.readFileSync('server/resend-mail/index.ts','utf8').replace(/^import .*\n/gm,''),{mode:'strip'});
 const sandbox={reservationReceipt,receiptDeliveryKey,createClient:()=>client,runAutomaticConfirmation:()=>{throw Error('Replies must remain manual');},isVoucherRequest,FROM,parseMail,htmlText,verifySignature:async()=>true,reservationCandidate,Response,Request,AbortSignal,JSON,Error,Deno:{env:{get:()=> 'synthetic'},serve:fn=>handler=fn},fetch:async url=>{providerCalls.push(url);assert(url.includes('/emails/receiving/'));return Response.json({to:['reservation@uesheuante.resend.app'],text,from:'anna@example.invalid',subject:'Re: Reservation',created_at:'2026-11-16T12:00:00Z'});}};
 vm.createContext(sandbox);vm.runInContext(source,sandbox);const result=await handler(new Request('https://synthetic.invalid',{method:'POST',headers:{'svix-id':'synthetic'},body:JSON.stringify({type:'email.received',data:{email_id:'00000000-0000-4000-8000-000000000002'}})}));
 assert.equal(result.status,200);const ingest=calls.find(([name])=>name==='mail_ingest')[1].p;assert.equal(ingest.candidate,false);assert.equal(ingest.draft.people,8);assert.equal(ingest.draft.thread_references[0].people,6);assert.equal((await result.json()).automatic.state,'manual');assert.equal(providerCalls.length,1);
});

test('verified Weebly reservation receipts are independent of confirmation and use a stable retry key',async()=>{
 const mail={from:'Weebly <no-reply@weebly.com>',subject:'Neue Formulareingabe: Reservierung Fonduehüsli 2026',message_id:'<website-form-1@example.invalid>',created_at:'2026-12-07T09:00:00Z',headers:{date:JSON.stringify('2026-12-07T08:59:54.000Z'),'authentication-results':JSON.stringify(['receive.forge.rmta.net; dkim=pass; dmarc=pass header.from=weebly.com','fwd-relay2.stackmail.com; dkim=pass']),'reply-to':'Guest <gast@example.invalid>'}};
 const parsed={draft:{data:{email:'gast@example.invalid'}},issues:[]};
 const receipt=reservationReceipt(mail,parsed,Date.parse('2026-12-07T09:01:00Z'));
 assert.deepEqual(receipt.to,['gast@example.invalid']);
 assert.match(receipt.text,/Eine Bestätigung senden wir dir innert 24 Stunden zu\./);
 assert.doesNotMatch(receipt.html+receipt.text,/blick\.ch|6b3ve17/i);
 assert.doesNotMatch(reservationReceipt({...mail,created_at:'2026-12-19T00:01:00+01:00',headers:{...mail.headers,date:'Sat, 19 Dec 2026 00:01:00 +0100'}},parsed,Date.parse('2026-12-19T00:02:00+01:00')).html,/6b3ve17/);
 for(const substituted of [{subject:'Neue Formulareingabe: Kontaktformular Fonduehuesli'},{from:'no-reply@other.invalid'},{headers:{...mail.headers,'authentication-results':'forged.invalid; dmarc=pass header.from=weebly.com'}},{headers:{...mail.headers,'reply-to':'other@example.invalid'}}]){
  assert.equal(reservationReceipt({...mail,...substituted},parsed,Date.parse('2026-12-07T09:01:00Z')),null);
 }
 assert.equal(reservationReceipt({...mail,headers:{...mail.headers,date:'Mon, 07 Dec 2026 07:08:17 +0000'}},parsed,Date.parse('2026-12-07T09:01:00Z')),null);
 assert.equal(reservationReceipt(mail,parsed,Date.parse('2026-12-08T09:01:00Z')),null);
 assert.equal(await receiptDeliveryKey(mail,'provider-1'),await receiptDeliveryKey(mail,'provider-2'));
});
