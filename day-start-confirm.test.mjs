import {test} from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import {readFileSync} from 'node:fs';import {todayInZurich} from './public/day-start.mjs';import {compactDayTable} from './public/day-list.mjs';
const source=readFileSync(new URL('./public/app.mjs',import.meta.url),'utf8');
test('login day uses Swiss local date, including midnight and summer time',()=>{
 assert.equal(todayInZurich(new Date('2026-11-14T22:30:00Z')),'2026-11-14');assert.equal(todayInZurich(new Date('2026-11-14T23:30:00Z')),'2026-11-15');assert.equal(todayInZurich(new Date('2026-07-14T22:30:00Z')),'2026-07-15');
});
test('each successful login resets previous day, filters and request context to today',async()=>{
 const start=source.indexOf('async function enter(){'),end=source.indexOf('\nasync function load(',start);let rendered=false;
 const c={view:'pending',date:'2000-01-01',search:'old',status:'Offen',focusedRequestId:'old',floorScope:'mittag',floorPreviewState:{},floorPreviewRequestId:'old',req:async()=>{},rpc:async()=>({}),load:async()=>{},todayInZurich:()=> '2099-01-02',render:()=>rendered=true,clear:()=>{},renderAuth:()=>{throw Error('Unexpected auth failure');}};
 vm.runInNewContext(source.slice(start,end),c);await c.enter();assert.equal(c.view,'day');assert.equal(c.date,'2099-01-02');assert.equal(c.search,'');assert.equal(c.status,'');assert.equal(c.floorPreviewState,null);assert.equal(c.floorScope,'all');assert.equal(rendered,true);
});
const booking={id:'test',date:'2099-01-01',time:'18:00',people:2,status:'Offen',revision:3,data:'{}'};
test('only open reservations expose the direct confirm button',()=>{
 const options={arrival:()=>'',people:()=>'',table:()=>'',origin:()=>'',locked:()=>false};
 assert.match(compactDayTable([booking],options),/data-confirm-day="test"/);
 for(const status of ['Bestätigt','Rückfrage nötig','Storniert'])assert(!compactDayTable([{...booking,status}],options).includes('data-confirm-day='));
});
test('single-click status confirm calls its dedicated no-mail RPC and refreshes local booking state',async()=>{
 const start=source.indexOf('function bindDayStatusButtons(){'),end=source.indexOf('\nfunction bindDayReservationDeletes(){',start);const feedback={};const button={dataset:{confirmDay:'test'},parentElement:{querySelector:()=>feedback}};const calls=[];
 const c={rows:[{...booking}],inbox:[{reservation_id:'test',state:'imported'}],document:{querySelectorAll:()=>[button]},rpc:async(name,body)=>{calls.push([name,body]);return {reservation:{...booking,status:'Bestätigt',revision:4},over_capacity:false};},render:()=>{},notice:()=>{}};
 vm.runInNewContext(source.slice(start,end)+'\nbindDayStatusButtons();',c);await button.onclick();assert.equal(calls.length,1);assert.equal(calls[0][0],'confirm_day_reservation');assert.equal(calls[0][1].p.revision,3);assert.equal(c.rows[0].status,'Bestätigt');assert.equal(c.inbox[0].state,'confirmed');
});

function loadHarness(req){
 const start=source.indexOf('async function readAllPages('),end=source.indexOf('\nfunction filtered()',start);
 assert(start>=0&&end>start,'Complete workspace loader is present');
 const c={req,rows:[{id:'previous'}],days:[],inbox:[],outbox:[],replyOutbox:[],mailSettings:{},floorLayouts:[],setFloorLayouts:()=>{},reservationMailIndex:()=>new Map(),reservationMailLinks:new Map()};
 vm.runInNewContext(source.slice(start,end),c);return c;
}
test('workspace loading retrieves every page for reservations and mail, even when the API cap is below the requested limit',async()=>{
 const fixtures={reservations:1028,mail_inbox:1292,mail_outbox:1000,mail_replies:293};
 const data=Object.fromEntries(Object.entries(fixtures).map(([table,n])=>[table,Array.from({length:n},(_,i)=>({id:table+'-'+i}))]));
 const calls=[];
 const c=loadHarness(async(path,options)=>{
  const u=new URL(path,'https://example.invalid'),table=u.pathname.split('/').at(-1);
  if(!(table in data))return [];
  assert.equal(options.timeoutMs,60000);assert(u.searchParams.get('order').endsWith('id.asc'));
  if(table==='reservations')assert.equal(u.searchParams.get('deleted_at'),'is.null');
  const offset=Number(u.searchParams.get('offset')),limit=Number(u.searchParams.get('limit'));
  assert.equal(limit,1000);calls.push({table,offset});
  return data[table].slice(offset,offset+Math.min(limit,table==='mail_inbox'?400:1000));
 });
 await c.load(60000);
 for(const [table,key] of [['reservations','rows'],['mail_inbox','inbox'],['mail_outbox','outbox'],['mail_replies','replyOutbox']]){
  assert.equal(c[key].length,fixtures[table]);assert.equal(c[key][0].id,data[table][0].id);assert.equal(c[key].at(-1).id,data[table].at(-1).id);assert.equal(new Set(c[key].map(x=>x.id)).size,fixtures[table]);
  assert(calls.some(x=>x.table===table&&x.offset===fixtures[table]),'Read through final empty page');
 }
 assert(calls.some(x=>x.table==='reservations'&&x.offset===1000));
 assert(calls.some(x=>x.table==='mail_inbox'&&x.offset===1200));
});
test('a failed second page never publishes a partial reservation list',async()=>{
 const c=loadHarness(async path=>{
  const u=new URL(path,'https://example.invalid');
  if(!u.pathname.endsWith('/reservations'))return [];
  if(u.searchParams.get('offset')==='0')return Array.from({length:1000},(_,i)=>({id:'reservation-'+i}));
  throw Error('Simulated interruption');
 });
 await assert.rejects(c.load(),/Simulated interruption/);assert.equal(c.rows.length,1);assert.equal(c.rows[0].id,'previous');
});
test('an API that repeats a page causes a recoverable error instead of duplicate reservations or an infinite load',async()=>{
 const c=loadHarness(async path=>new URL(path,'https://example.invalid').pathname.endsWith('/reservations')?[{id:'repeated'}]:[]);
 await assert.rejects(c.load(),/Bitte erneut laden/);assert.equal(c.rows[0].id,'previous');
});
