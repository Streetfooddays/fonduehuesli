import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {parseHTML} from 'linkedom';
import {beforeSwissNoon,calendarColor,calendarPeople,renderCalendarAdmin,renderDayTimeBlocks} from './public/reservation-calendar.mjs';
test('capacity thresholds and every manual color',()=>{
 for(const [n,color] of [[0,'green'],[100,'green'],[101,'orange'],[140,'orange'],[141,'orange'],[500,'orange']])assert.equal(calendarColor(n),color);
 for(const color of ['green','orange','red'])assert.equal(calendarColor(200,color),color);
});
test('occupancy counts active people and excludes waiting, cancelled and deleted reservations',()=>{
 const rows=['Offen','Bestätigt','Rückfrage nötig','Warteliste','Storniert'].map(status=>({date:'2026-11-21',status,people:20}));
 rows.push({...rows[0],deleted_at:'2026-11-21',people:100},{...rows[0],date:'2026-11-22',people:100});
 assert.equal(calendarPeople(rows,'2026-11-21'),60);
});
test('same-day cutoff uses Zurich time at noon, including daylight saving time',()=>{
 assert(beforeSwissNoon('2026-11-21',new Date('2026-11-21T10:59:59Z')));
 assert(!beforeSwissNoon('2026-11-21',new Date('2026-11-21T11:00:00Z')));
 assert(!beforeSwissNoon('2026-11-20',new Date('2026-11-21T10:00:00Z')));
 assert(beforeSwissNoon('2026-11-22',new Date('2026-11-21T22:00:00Z')));
 assert(!beforeSwissNoon('2027-06-01',new Date('2027-06-01T10:00:00Z')));
});
const allArrivalTimes=Array.from({length:10},(_,i)=>`${String(17+Math.floor(i/2)).padStart(2,'0')}:${String(i%2*30).padStart(2,'0')}`);
const tick=()=>new Promise(r=>setImmediate(r));
function widget(){
 const {document,window}=parseHTML('<html><head></head><body><form><p>Für den gleichen Tag bitte anrufen ab 13.00 Uhr auf 079 484 46 84</p><input id="input-618423413317317508" name="date"><input id="input-367563345927268218" name="time"><button type="submit">Absenden</button></form></body></html>');
 Object.defineProperty(window.HTMLSelectElement.prototype,'value',{configurable:true,get(){return this.getAttribute('data-value')??this.querySelector('option[selected]')?.value??this.querySelector('option')?.value??'';},set(v){this.setAttribute('data-value',v);}});
 window.HTMLElement.prototype.showModal=function(){this.open=true;};window.HTMLElement.prototype.close=function(){this.open=false;};window.HTMLElement.prototype.setCustomValidity=function(v){this.validityMessage=v;};
 let now='2026-11-21T10:00:00Z',fail=false,api=[{date:'2026-11-21',status:'green',is_open:true,bookable:true},{date:'2026-11-22',status:'green',is_open:false,bookable:false},{date:'2026-11-24',status:'orange',is_open:true,bookable:true},{date:'2026-11-25',status:'red',is_open:true,bookable:false}];
 class Clock extends Date{constructor(...args){super(...(args.length?args:[now]));}static now(){return new Date(now).getTime();}}
 vm.runInNewContext(readFileSync('public/website-calendar.js','utf8'),{document,window,Date:Clock,Intl,Event:window.Event,AbortController,setTimeout,clearTimeout,setInterval:()=>0,fetch:async()=>{if(fail)throw Error('offline');return {ok:true,json:async()=>api.map(a=>({available_times:allArrivalTimes,...a}))};}});
 return {document,setTime:v=>now=v,setAPI:v=>api=v,setFail:v=>fail=v};
}
test('website shows live colors, closed days and 10 half-hour arrival options',async()=>{
 const {document}=widget();document.querySelector('[data-fh-calendar]').click();await tick();
 assert.equal(document.querySelector('[data-date="2026-11-21"]').disabled,false);
 assert.equal(document.querySelector('[data-date="2026-11-22"]'),null);
 assert(document.querySelector('[data-date="2026-11-24"]').classList.contains('fh-orange'));
 assert.equal(document.querySelector('[data-date="2026-11-24"]').disabled,false);
 assert.equal(document.querySelector('[data-date="2026-11-25"]'),null);
 const opts=[...document.querySelectorAll('[data-fh-time-select] option')].slice(1).map(o=>o.value);assert.equal(opts.length,10);assert.equal(opts[0],'17:00');assert.equal(opts.at(-1),'21:30');
 assert(document.querySelector('form p').textContent.includes('online bis 12.00 Uhr'));
});
test('selection rechecks the book and refuses a date newly set red',async()=>{
 const x=widget();x.document.querySelector('[data-fh-calendar]').click();await tick();
 x.setAPI([{date:'2026-11-24',status:'red',is_open:true,bookable:false}]);x.document.querySelector('[data-date="2026-11-24"]').click();await tick();
 assert.equal(x.document.querySelector('#input-618423413317317508').value,'');assert(x.document.querySelector('#fh-date-dialog').open);
});
test('today becomes unavailable at noon even with a previously green response',async()=>{
 const x=widget();x.document.querySelector('[data-fh-calendar]').click();await tick();x.setTime('2026-11-21T11:00:00Z');x.document.querySelector('[data-date="2026-11-21"]').click();await tick();
 assert.equal(x.document.querySelector('#input-618423413317317508').value,'');assert.equal(x.document.querySelector('[data-date="2026-11-21"]'),null);
});
test('network errors fail closed and present a retry button',async()=>{
 const x=widget();x.setFail(true);x.document.querySelector('[data-fh-calendar]').click();await tick();
 assert([...x.document.querySelectorAll('.fh-day')].every(b=>b.disabled));assert.equal(x.document.querySelector('#fh-calendar-retry').hidden,false);
});
test('admin saves all manual choices with revision and keeps failed changes visibly unsaved',async()=>{
 const {document,window}=parseHTML('<html><body><main></main></body></html>');const oldDocument=globalThis.document;globalThis.document=document;
 const descriptor=Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype,'value');
 Object.defineProperty(window.HTMLSelectElement.prototype,'value',{configurable:true,get(){return this.getAttribute('data-value')??this.querySelector('option[selected]')?.value??this.querySelector('option')?.value;},set(v){this.setAttribute('data-value',v);}});
 try{
  const root=document.querySelector('main'),calls=[];let revision=0,reject=false;
  await renderCalendarAdmin(root,{selected:'',rows:[],onDate(){},notice(){},req:async()=>[],rpc:async(name,body)=>{if(name==='reservation_calendar')return [{date:'2026-11-24',status:'green',is_open:true,bookable:true}];if(reject)throw Error('conflict');assert.equal(body.p.revision,revision);calls.push(body.p);return {...body.p,revision:++revision};}});
  const status=root.querySelector('[data-calendar-field="status"]');
  for(const value of ['green','orange','red','auto']){status.value=value;await status.onchange();}
  assert.deepEqual(calls.map(x=>x.status),['green','orange','red','auto']);
  reject=true;status.value='red';await status.onchange();assert.equal(status.value,'auto');assert(root.textContent.includes('Bitte aktualisieren'));
 }finally{if(descriptor)Object.defineProperty(window.HTMLSelectElement.prototype,'value',descriptor);else delete window.HTMLSelectElement.prototype.value;globalThis.document=oldDocument;}
});

function gondolaWidget(){
 const html='<html><head></head><body><form><input id="input-618423413317317508"><input id="input-367563345927268218"><select id="input-847606787351375730"><option value="2" selected>2</option><option value="4">4</option><option value="5">5</option><option value="+ 10">+ 10</option></select><div class="wsite-form-field"><input type="checkbox" id="checkbox-0-_u643396129652693572"></div><button type="submit">Absenden</button></form></body></html>';
 const {document,window}=parseHTML(html);let fail=false,available=false,submitted=0,requests=[],times=allArrivalTimes;
 Object.defineProperty(window.HTMLSelectElement.prototype,'value',{configurable:true,get(){return this.getAttribute('data-value')??this.querySelector('option[selected]')?.value??this.querySelector('option')?.value??'';},set(v){this.setAttribute('data-value',v);}});
 window.HTMLElement.prototype.showModal=function(){this.open=true;};window.HTMLElement.prototype.close=function(){this.open=false;};window.HTMLElement.prototype.setCustomValidity=function(v){this.validityMessage=v;};window.HTMLElement.prototype.reportValidity=function(){};
 const people=document.getElementById('input-847606787351375730');Object.defineProperty(people,'value',{configurable:true,writable:true,value:'2'});
 class Clock extends Date{constructor(...args){super(...(args.length?args:['2026-11-22T08:00:00Z']));}static now(){return new Date('2026-11-22T08:00:00Z').getTime();}}
 vm.runInNewContext(readFileSync('public/website-calendar.js','utf8'),{document,window,Date:Clock,Intl,Event:window.Event,AbortController,setTimeout,clearTimeout,setInterval:()=>0,fetch:async(url)=>{requests.push(url);if(fail)throw Error('offline');return {ok:true,json:async()=>[{date:'2026-11-24',status:'green',is_open:true,bookable:true,gondolas_available:available,available_times:times}]};}});
 Object.defineProperty(document.querySelector('[data-fh-time-select]'),'value',{configurable:true,writable:true,value:''});
 document.querySelector('form').addEventListener('click',ev=>{if(ev.target.closest('button[type=submit]'))submitted++;});
 return {document,people,gondola:document.getElementById('checkbox-0-_u643396129652693572'),hint:document.querySelector('#fh-gondola-status'),change:el=>el.dispatchEvent(new window.Event('change',{bubbles:true})),setAvailable:v=>available=v,setFail:v=>fail=v,setTimes:v=>times=v,requests,submitted:()=>submitted};
}
async function chooseGondolaDate(x){x.document.querySelector('[data-fh-calendar]').click();await tick();x.document.querySelector('[data-date="2026-11-24"]').click();await tick();}
test('date selection shows sold out gondolas while keeping restaurant reservations available',async()=>{
 const x=gondolaWidget();await chooseGondolaDate(x);
 assert(x.hint.textContent.includes('Für dieses Datum sind alle Gondeln ausgebucht.'));assert(x.requests.every(url=>url.endsWith('/reservation_calendar_arrivals')));
 assert.equal(x.gondola.validityMessage,'');x.gondola.checked=true;x.change(x.gondola);await tick();assert(x.gondola.validityMessage.includes('alle Gondeln ausgebucht'));
 x.document.querySelector('[data-fh-time-select]').value='18:00';x.document.querySelector('button[type=submit]').click();await tick();assert.equal(x.submitted(),0);
 x.gondola.checked=false;x.change(x.gondola);await tick();assert.equal(x.gondola.validityMessage,'');x.document.querySelector('button[type=submit]').click();await tick();assert.equal(x.submitted(),1);
});
test('gondola permits four, warns and blocks five or +10, and clears after correction',async()=>{
 const x=gondolaWidget();x.setAvailable(true);await chooseGondolaDate(x);x.gondola.checked=true;x.change(x.gondola);await tick();
 for(const count of ['5','+ 10']){x.people.value=count;x.change(x.people);assert(x.hint.textContent.includes('maximal 4 Personen'));assert(x.gondola.validityMessage.includes('maximal 4 Personen'));}
 x.people.value='4';x.change(x.people);await tick();assert.equal(x.gondola.validityMessage,'');assert(x.hint.textContent.includes('verfügbar'));
 x.document.querySelector('[data-fh-time-select]').value='18:00';x.document.querySelector('button[type=submit]').click();await tick();assert.equal(x.submitted(),1);
});
test('submission rechecks gondolas after last slot fills and fails closed on a connection error',async()=>{
 const x=gondolaWidget();x.setAvailable(true);await chooseGondolaDate(x);x.gondola.checked=true;x.change(x.gondola);await tick();x.document.querySelector('[data-fh-time-select]').value='18:00';
 x.setAvailable(false);x.document.querySelector('button[type=submit]').click();await tick();assert.equal(x.submitted(),0);assert(x.hint.textContent.includes('alle Gondeln ausgebucht'));
 x.setFail(true);x.change(x.gondola);await tick();assert(x.hint.textContent.includes('nicht geprüft'));assert(x.gondola.validityMessage.includes('nicht geprüft'));
});

test('full arrival times disappear and a newly full selection cannot be submitted',async()=>{
 const x=gondolaWidget();x.setAvailable(true);x.setTimes(allArrivalTimes.filter(t=>t!=='18:00'));await chooseGondolaDate(x);
 const select=x.document.querySelector('[data-fh-time-select]');
 assert(![...select.querySelectorAll('option')].some(o=>o.value==='18:00'));
 assert([...select.querySelectorAll('option')].some(o=>o.value==='18:30'));
 select.value='18:30';x.setTimes(allArrivalTimes.filter(t=>!['18:00','18:30'].includes(t)));x.document.querySelector('button[type=submit]').click();await tick();
 assert.equal(x.submitted(),0);assert.equal(select.value,'');assert(select.validityMessage.includes('nicht mehr verfügbar'));
});
test('changing party size reloads times and removes times that no longer fit',async()=>{
 const x=gondolaWidget();await chooseGondolaDate(x);const select=x.document.querySelector('[data-fh-time-select]');select.value='18:00';
 x.setTimes(allArrivalTimes.filter(t=>t!=='18:00'));x.people.value='4';x.change(x.people);await tick();
 assert.equal(select.value,'');assert(![...select.querySelectorAll('option')].some(o=>o.value==='18:00'));
});

test('admin blocks and reopens a single time for a single day; failed saves stay visibly unchanged',async()=>{
 const {document,window}=parseHTML('<html><body><main></main></body></html>');const before=globalThis.document;globalThis.document=document;
 try{const root=document.querySelector('main'),calls=[];let reject=false;
 await renderCalendarAdmin(root,{selected:'',rows:[],onDate(){},notice(){},req:async()=>[],rpc:async(name,{p}={})=>{
  if(name==='reservation_calendar')return [{date:'2026-12-12',status:'green',is_open:true,bookable:true},{date:'2026-12-13',status:'green',is_open:true,bookable:true}];
  if(reject)throw Error('conflict');assert.equal(name,'save_calendar_time_block');calls.push(p);return {...p,revision:p.revision+1};
 }});
 let b=root.querySelector('[data-calendar-time-editor] [data-calendar-time="18:00"]');
 assert.equal(root.querySelectorAll('[data-calendar-time]').length,10);assert.equal(root.querySelectorAll('td [data-calendar-time]').length,0);
 await b.onclick();assert.equal(b.getAttribute('aria-pressed'),'true');assert.equal(calls[0].date,'2026-12-12');assert.equal(calls[0].blocked,true);
 root.querySelector('[data-calendar-edit-times="2026-12-13"]').onclick();assert.equal(root.querySelector('[data-calendar-time="18:00"]').getAttribute('aria-pressed'),'false');assert(root.querySelector('#calendar-time-title').textContent.includes('13. Dezember'));
 root.querySelector('[data-calendar-edit-times="2026-12-12"]').onclick();b=root.querySelector('[data-calendar-time="18:00"]');assert.equal(b.getAttribute('aria-pressed'),'true');
 await b.onclick();assert.equal(b.getAttribute('aria-pressed'),'false');assert.equal(calls[1].revision,1);assert.equal(calls[1].blocked,false);
 reject=true;await b.onclick();assert.equal(b.getAttribute('aria-pressed'),'false');assert(root.textContent.includes('Nicht gespeichert'));assert.equal(b.disabled,false);
 }finally{globalThis.document=before;}
});

test('all reservation forms use their own date, time and party controls; newsletter remains untouched',async()=>{
 const form=(date,time,people)=>`<form><div class="wsite-form-field"><label>Datum *</label><input id="${date}" name="${date}"></div><div class="wsite-form-field"><label>Uhrzeit *</label><input id="${time}" name="${time}"></div><div class="wsite-form-field"><label>Anzahl Personen *</label><input id="${people}" value="13"></div><button type="submit">Absenden</button></form>`;
 const {document,window}=parseHTML('<html><head></head><body>'+form('input-220770075844677476','input-268632391621804160','input-992735377841237960')+form('input-439723398222586610','input-722666716706240653','input-149494065681303681')+'<form id="newsletter"><label>E-Mail</label><input type="email"></form></body></html>');
 window.HTMLElement.prototype.showModal=function(){this.open=true;};window.HTMLElement.prototype.close=function(){this.open=false;};window.HTMLElement.prototype.setCustomValidity=function(v){this.validityMessage=v;};
 Object.defineProperty(window.HTMLSelectElement.prototype,'value',{configurable:true,get(){return this.getAttribute('data-value')??this.querySelector('option[selected]')?.value??'';},set(v){this.setAttribute('data-value',v);}});
 class Clock extends Date{constructor(...a){super(...(a.length?a:['2026-11-21T10:00:00Z']));}}
 const requests=[];vm.runInNewContext(readFileSync('public/website-calendar.js','utf8'),{document,window,Date:Clock,Intl,Event:window.Event,AbortController,setTimeout,clearTimeout,setInterval:()=>0,fetch:async(url,options)=>{requests.push(JSON.parse(options.body));return {ok:true,json:async()=>[{date:'2026-11-24',status:'green',is_open:true,bookable:true,available_times:['18:00','19:30']},{date:'2026-11-25',status:'red',is_open:true,bookable:false,available_times:[]}]};}});
 assert.equal(document.querySelectorAll('[data-fh-time-select]').length,2);assert.equal(document.querySelector('#newsletter').querySelectorAll('select,button').length,0);
 const forms=[...document.querySelectorAll('form')].slice(0,2);
 for(let i=0;i<2;i++){
  forms[i].querySelector('[data-fh-calendar]').click();await tick();const dialog=document.getElementById(i?'fh-date-dialog-1':'fh-date-dialog');
  assert.equal(dialog.querySelector('[data-date="2026-11-25"]'),null);
  dialog.querySelector('[data-date="2026-11-24"]').click();await tick();
  assert.equal(forms[i].querySelector('[data-fh-calendar]').value,'24.11.2026');
  assert.deepEqual([...forms[i].querySelectorAll('[data-fh-time-select] option')].map(o=>o.value),['','18:00','19:30']);
 }
 assert(requests.every(p=>p.p_people===13));assert.equal(document.querySelectorAll('#fh-date-dialog').length,1);
});

test('a day with no remaining arrival times is hidden even if its day color is green',async()=>{
 const x=widget();x.setAPI([{date:'2026-11-24',status:'green',is_open:true,bookable:true,available_times:[]}]);x.document.querySelector('[data-fh-calendar]').click();await tick();
 assert.equal(x.document.querySelector('[data-date="2026-11-24"]'),null);
 assert(x.document.querySelectorAll('.fh-unavailable').length>0);
});


test('31 December opens the exclusive New Year menu and other dates do not',async()=>{
 const x=widget(),d=x.document;
 x.setAPI([{date:'2026-12-30',status:'green',is_open:true,bookable:true},{date:'2026-12-31',status:'green',is_open:true,bookable:true}]);
 d.querySelector('[data-fh-calendar]').click();await tick();d.querySelector('#fh-next').click();
 d.querySelector('[data-date="2026-12-30"]').click();await tick();
 const menu=d.querySelector('#fh-new-year-dialog');assert(!menu.open);
 d.querySelector('[data-fh-calendar]').click();await tick();d.querySelector('[data-date="2026-12-31"]').click();await tick();
 assert.equal(d.querySelector('[data-fh-calendar]').value,'31.12.2026');assert(!d.querySelector('#fh-date-dialog').open);assert(menu.open);
 assert(menu.textContent.includes('ausschliesslich das Silvestermenü'));for(const dish of ['Apéro','Amuse Bouche','Nüsslisalat','Fondue à Discrétion','Dessert-Trio Surprise'])assert(menu.textContent.includes(dish));
 assert.equal(menu.getAttribute('aria-labelledby'),'fh-new-year-title');menu.querySelector('.fh-close').click();assert(!menu.open);
 d.querySelector('[data-fh-calendar]').click();await tick();x.setAPI([{date:'2026-12-31',status:'red',is_open:true,bookable:false}]);d.querySelector('[data-date="2026-12-31"]').click();await tick();assert(!menu.open);assert(d.querySelector('#fh-date-dialog').open);
});

test('daily view blocks and releases the selected day, persists revisions and keeps failed changes unchanged',async()=>{
 const {document}=parseHTML('<div id="root"></div>'),root=document.querySelector('#root'),calls=[],notices=[];
 let fail=false;
 await renderDayTimeBlocks(root,{date:'2027-01-02',notice:m=>notices.push(m),req:async()=>[{date:'2027-01-02',time:'18:00',blocked:true,revision:3}],rpc:async(name,args)=>{
  calls.push([name,args]);
  if(name==='reservation_calendar')return [{date:'2027-01-02',is_open:false,status:'red'}];
  if(fail)throw Error('Konflikt');
  return {...args.p,revision:args.p.revision+1};
 }});
 assert.equal(root.querySelectorAll('[data-day-time]').length,10);
 assert(root.textContent.includes('Samstag, 02. Januar 2027'));
 assert(root.textContent.includes('Dieser Tag ist geschlossen'));
 const button=root.querySelector('[data-day-time="18:00"]');
 assert.equal(button.getAttribute('aria-pressed'),'true');
 await button.onclick();
 assert.deepEqual(calls.at(-1),['save_calendar_time_block',{p:{date:'2027-01-02',time:'18:00',blocked:false,revision:3}}]);
 assert.equal(button.getAttribute('aria-pressed'),'false');
 await button.onclick();assert.equal(calls.at(-1)[1].p.revision,4);assert.equal(button.getAttribute('aria-pressed'),'true');
 fail=true;await button.onclick();assert.equal(button.getAttribute('aria-pressed'),'true');assert.equal(button.disabled,false);assert.deepEqual(notices,['Konflikt']);
 assert(root.querySelector('[data-time-feedback]').textContent.includes('Nicht gespeichert'));
});
test('daily time blocks do not render stale data after switching dates and can retry loading',async()=>{
 const {document}=parseHTML('<div id="root"></div>'),root=document.querySelector('#root');
 let release;
 const deferred=new Promise(r=>release=r);
 const pending=renderDayTimeBlocks(root,{date:'2027-01-02',req:async()=>deferred,rpc:async()=>[],notice(){}});
 root.remove();release([]);await pending;assert.equal(root.querySelector('[data-day-time]'),null);
 document.append(root);let failed=true;
 await renderDayTimeBlocks(root,{date:'2027-01-02',req:async()=>{if(failed)throw Error('Netzwerk');return [];},rpc:async()=>[],notice(){}});
 assert(root.querySelector('[data-time-retry]'));failed=false;await root.querySelector('button').onclick();assert.equal(root.querySelectorAll('[data-day-time]').length,10);
});
