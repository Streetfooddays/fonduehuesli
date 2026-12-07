import {createClient} from 'npm:@supabase/supabase-js@2.118.0';
import {ImapFlow} from 'npm:imapflow@2.12.2';
import {simpleParser} from 'npm:mailparser@3.15.2';
import nodemailer from 'npm:nodemailer@10.6.4';
import {Buffer} from 'node:buffer';
import {MAILBOX,sendStackmail} from './smtp.ts';
const admin=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
const headers={'Access-Control-Allow-Origin':'https://fonduehuesli-reservationen.onrender.com','Access-Control-Allow-Headers':'authorization,apikey,content-type','Access-Control-Allow-Methods':'POST,OPTIONS','Cache-Control':'no-store'};
const result=(data:unknown,status=200)=>Response.json(data,{status,headers});
async function rpc(name:string,args:unknown){const {data,error}=await admin.rpc(name,args);if(error)throw Error('Versandstatus konnte nicht gespeichert werden.');return data;}
function connection(){const pass=Deno.env.get('FONDUE_STACKMAIL_PASSWORD');if(!pass)throw Error('Postfach ist noch nicht verbunden.');return new ImapFlow({host:'imap.stackmail.com',port:993,secure:true,auth:{user:MAILBOX,pass},logger:false,disableAutoIdle:true,connectionTimeout:5000,greetingTimeout:5000,socketTimeout:20000});}
function email(value:unknown){const s=String(value||'').trim();if(!/^[^\s@<>;,]+@[^\s@<>;,]+\.[^\s@<>;,]+$/.test(s)||s.length>254)throw Error('E-Mail-Adresse prüfen.');return s;}
function text(value:unknown,max:number){if(typeof value!=='string'||value.length>max)throw Error('Eingabe prüfen.');return value;}
const addresses=(items:any[]=[]):string=>items.map(x=>[x.name,x.address].filter(Boolean).join(' ')).join(', ');
Deno.serve(async req=>{
 if(req.method==='OPTIONS')return new Response(null,{headers});if(req.method!=='POST')return result({error:'Methode nicht erlaubt.'},405);
 let imap:ImapFlow|undefined;let sending=false;
 try{
  const jwt=req.headers.get('authorization')?.replace(/^Bearer /i,'');if(!jwt)return result({error:'Bitte anmelden.'},401);
  const {data:{user},error}=await admin.auth.getUser(jwt);if(error||!user?.email_confirmed_at)return result({error:'Bitte erneut anmelden.'},401);
  const {data:member}=await admin.from('team_members').select('active,role,email').eq('user_id',user.id).maybeSingle();
  if(!member?.active||!(member.role==='owner'||member.email===MAILBOX))return result({error:'Kein Zugriff auf das Postfach.'},403);
  const raw=await req.text();if(raw.length>80000)return result({error:'Nachricht zu gross.'},413);const b=JSON.parse(raw);
  if(!['folders','list','read','attachment','seen','send'].includes(b.action))return result({error:'Aktion prüfen.'},400);
  imap=connection();await imap.connect();
  const folders=(await imap.list({statusQuery:{messages:true,unseen:true}})).filter(f=>!f.flags.has('\\Noselect'));
  if(b.action==='folders')return result({mailbox:MAILBOX,folders:folders.map(f=>({path:f.path,name:f.name,specialUse:f.specialUse,messages:f.status?.messages||0,unseen:f.status?.unseen||0}))});
  if(b.action==='send'){
   const to=email(b.to),subject=text(b.subject,200).trim(),body=text(b.text,50000);if(!subject||!body.trim()||/[\r\n]/.test(subject)||!/^[0-9a-f-]{36}$/i.test(b.key))throw Error('Empfänger, Betreff und Nachricht ausfüllen.');
   const message:any={from:'Fonduehüsli Bülach <'+MAILBOX+'>',to:[to],reply_to:MAILBOX,subject,text:body};
   if(b.inReplyTo&&typeof b.inReplyTo==='string'&&/^<[^<>\r\n]{1,500}>$/.test(b.inReplyTo))message.headers={'In-Reply-To':b.inReplyTo,'References':b.inReplyTo};
   sending=true;const sent=await sendStackmail(message,'mailbox/'+user.id+'/'+b.key,rpc);let sentCopy=false;
   try{const folder=folders.find(f=>f.specialUse==='\\Sent')||folders.find(f=>/^(sent|sent messages|gesendet|gesendete elemente)$/i.test(f.name));if(folder){await imap.mailboxOpen(folder.path);const existing=await imap.search({header:{'Message-ID':sent.id}},{uid:true});if(!existing||!existing.length){const stream=nodemailer.createTransport({streamTransport:true,buffer:true,newline:'windows',disableFileAccess:true,disableUrlAccess:true});const mime=await stream.sendMail({from:message.from,to:message.to,replyTo:MAILBOX,subject,text:body,messageId:sent.id,headers:message.headers});await imap.append(folder.path,mime.message,['\\Seen']);}sentCopy=true;}}
   catch{ /* SMTP success must never be retried just because saving the sent copy failed. */ }
   return result({sent:true,id:sent.id,sentCopy,warning:sentCopy?'':'Die Mail wurde versendet; die Kopie im Gesendet-Ordner konnte nicht bestätigt werden.'});
  }
  const folder=text(b.folder,250);if(!folders.some(f=>f.path===folder))throw Error('Ordner nicht gefunden.');
  const box=await imap.mailboxOpen(folder,{readOnly:b.action!=='seen'});
  if(b.action==='list'){
   const query=text(b.query||'',250).trim();let uids:number[]=[];
   if(!query){const end=b.before?Math.min(Number(b.before)-1,box.uidNext-1):box.uidNext-1;if(end>=1){const found=await imap.search({uid:'1:'+end},{uid:true});uids=found||[];}}
   else{const found=await imap.search({text:query},{uid:true});uids=(found||[]).filter(uid=>!b.before||uid<Number(b.before));}
   uids.sort((a,b)=>b-a);const page=uids.slice(0,40);const items:any[]=[];
   if(page.length)for await(const row of imap.fetch(page,{envelope:true,flags:true,internalDate:true,size:true},{uid:true})){items.push({uid:row.uid,uidValidity:String(box.uidValidity),subject:row.envelope?.subject||'(Ohne Betreff)',from:addresses(row.envelope?.from),to:addresses(row.envelope?.to),date:row.internalDate,seen:row.flags.has('\\Seen'),size:row.size});}
   items.sort((a,b)=>b.uid-a.uid);return result({items,nextBefore:uids.length>40?Math.min(...page):null,matching:uids.length});
  }
  const uid=Number(b.uid);if(!Number.isSafeInteger(uid)||uid<1||String(b.uidValidity)!==String(box.uidValidity))throw Error('Mailansicht bitte aktualisieren.');
  if(b.action==='seen'){if(b.seen===false)await imap.messageFlagsRemove(uid,['\\Seen'],{uid:true});else await imap.messageFlagsAdd(uid,['\\Seen'],{uid:true});return result({ok:true});}
  const row=await imap.fetchOne(uid,{source:{maxLength:12000000},size:true},{uid:true});if(!row||!row.source)throw Error('Mail nicht gefunden.');if((row.size||0)>row.source.length)throw Error('Diese Mail ist grösser als 12 MB. Bitte im Webmail öffnen.');
  const mail=await simpleParser(row.source,{skipImageLinks:true,skipTextToHtml:true});
  if(b.action==='attachment'){const a=mail.attachments[Number(b.index)];if(!a)throw Error('Anhang nicht gefunden.');if(a.size>8000000)throw Error('Anhang zu gross. Bitte im Webmail öffnen.');return result({filename:a.filename||'Anhang',type:a.contentType,base64:Buffer.from(a.content).toString('base64')});}
  return result({uid,uidValidity:String(box.uidValidity),subject:mail.subject||'(Ohne Betreff)',from:mail.from?.text||'',to:Array.isArray(mail.to)?mail.to.map(x=>x.text).join(', '):mail.to?.text||'',replyTo:mail.replyTo?.value[0]?.address||mail.from?.value[0]?.address||'',date:mail.date,messageId:mail.messageId,text:mail.text||String(mail.html||'').replace(/<[^>]*>/g,' '),attachments:mail.attachments.map((a,i)=>({index:i,filename:a.filename||'Anhang',size:a.size,type:a.contentType}))});
 }catch(err){console.error('Mailbox action failed',err instanceof Error?err.name:'Error');return result({error:sending?(err instanceof Error&&/^1aHosting|^Der Versandstatus/.test(err.message)?err.message:'Versandstatus unklar. Bitte vor erneutem Senden im Postfach prüfen.'):(err instanceof Error&&/prüfen|ausfüllen|Mailansicht|Postfach ist|nicht gefunden|zu gross|grösser als/.test(err.message)?err.message:'Das Postfach konnte gerade nicht geladen werden. Bitte erneut versuchen.')},502);}
 finally{imap?.close();}
});
