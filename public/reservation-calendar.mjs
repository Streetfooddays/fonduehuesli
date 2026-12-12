import {escapeHTML as e} from './core.mjs';
export const ARRIVAL_TIMES=Array.from({length:10},(_,i)=>`${String(17+Math.floor(i/2)).padStart(2,'0')}:${i%2?'30':'00'}`);
export const CALENDAR_FROM='2026-11-11',CALENDAR_TO='2027-02-06';
export const CALENDAR_COLORS={green:'Grün – verfügbar',orange:'Orange – gut belegt',red:'Rot – ausgebucht'};
export function calendarPeople(rows,date){return rows.filter(r=>r.date===date&&!r.deleted_at&&['Offen','Rückfrage nötig','Bestätigt'].includes(r.status)).reduce((n,r)=>n+Math.max(0,Number(r.people)||0),0);}
export function calendarColor(people,override='auto'){return Object.hasOwn(CALENDAR_COLORS,override)?override:people<=100?'green':'orange';}
export function beforeSwissNoon(date,now=new Date()){
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Zurich',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23'}).formatToParts(now).map(x=>[x.type,x.value]));
 const today=`${p.year}-${p.month}-${p.day}`;return date>today||date===today&&Number(p.hour)<12;
}
export async function renderCalendarAdmin(root,{rpc,req,rows,onDate,notice,selected=''}){
 root.innerHTML='<p role="status">Online-Kalender wird geladen …</p>';
 let settings,availability,blocks;
 try{[settings,availability,blocks]=await Promise.all([req('/rest/v1/reservation_calendar_settings?select=date,status,opening,revision&order=date.asc'),rpc('reservation_calendar',{p_from:CALENDAR_FROM,p_to:CALENDAR_TO}),req('/rest/v1/reservation_time_blocks?select=date,time,blocked,revision&order=date.asc,time.asc')]);}
 catch(err){root.innerHTML=`<p class="error-text">${e(err.message)}</p><button type="button" data-calendar-retry>Erneut laden</button>`;root.querySelector('button').onclick=()=>renderCalendarAdmin(root,{rpc,req,rows,onDate,notice,selected});return;}
 if(!root.isConnected)return;
 const options=(values,value)=>values.map(([v,label])=>`<option value="${v}" ${v===value?'selected':''}>${label}</option>`).join('');
 root.innerHTML=`<section class="calendar-admin"><h2>Online-Kalender · Verfügbarkeit</h2><p>Wähle einen Tag und klicke auf eine Uhrzeit. Rot bedeutet: online gesperrt.</p><details class="calendar-rules"><summary>Hinweise zur Verfügbarkeit</summary><p>Automatisch: bis 100 Personen grün, ab 101 Personen orange. Rot (ausgebucht) nur nach manueller Markierung. Es zählen offene, zu prüfende und bestätigte Gäste; ohne Warteliste, Stornierungen und gelöschte Einträge.</p><p>Geschlossene und rote Tage sind online gesperrt. Heute ist online bis 12.00 Uhr Schweizer Zeit buchbar. Intern könnt ihr weiterhin Reservationen erfassen.</p></details><label>Datum für Zeitsperren<input type="date" min="${CALENDAR_FROM}" max="${CALENDAR_TO}" value="${e(selected)}" data-calendar-jump></label><section class="calendar-time-editor" data-calendar-time-editor aria-labelledby="calendar-time-title"><div class="calendar-editor-heading"><div><p class="eyebrow">ZEITEN SPERREN</p><h3 id="calendar-time-title"></h3></div><span class="calendar-editor-count" data-calendar-editor-count></span></div><p>Uhrzeit anklicken, um sie online zu sperren oder wieder freizugeben. Bestehende Reservationen bleiben erhalten.</p><p class="calendar-day-state" data-calendar-day-state></p><div class="calendar-time-buttons" data-calendar-time-buttons></div><p class="calendar-time-feedback" role="status" data-calendar-time-feedback></p><small>«Nicht gesperrt» bedeutet: keine manuelle Zeitsperre. Tagesöffnung und Kapazitätsregeln gelten weiterhin.</small></section><h3 class="calendar-day-list-title">Tagesübersicht</h3><div class="table-scroll calendar-day-scroll"><table><thead><tr><th>Datum</th><th>Personen</th><th>Anzeige</th><th>Farbe</th><th>Öffnung</th><th>Zeiten sperren</th><th>Speicherstatus</th></tr></thead><tbody>${availability.map(a=>{const s=settings.find(x=>x.date===a.date)||{status:'auto',opening:'auto',revision:0};return `<tr data-calendar-day="${a.date}"><td><button type="button" class="quiet" data-calendar-open="${a.date}">${new Intl.DateTimeFormat('de-CH',{weekday:'short',day:'2-digit',month:'2-digit',year:'numeric',timeZone:'UTC'}).format(new Date(a.date+'T12:00:00Z'))}</button></td><td>${calendarPeople(rows,a.date)}</td><td data-calendar-badge><span class="calendar-badge calendar-${a.is_open?a.status:'closed'}">${a.is_open?CALENDAR_COLORS[a.status]:'Geschlossen'}</span></td><td><select data-calendar-field="status" aria-label="Farbe ${a.date}">${options([['auto','Automatisch'],...Object.entries(CALENDAR_COLORS)],s.status)}</select></td><td><select data-calendar-field="opening" aria-label="Öffnung ${a.date}">${options([['auto','Nach Öffnungszeiten'],['open','Geöffnet'],['closed','Geschlossen']],s.opening)}</select></td><td><button type="button" class="secondary calendar-edit-times" data-calendar-edit-times="${a.date}">Zeiten bearbeiten</button><small class="calendar-block-count" data-calendar-block-count="${a.date}">${blocks.filter(b=>b.date===a.date&&b.blocked).length} gesperrt</small></td><td role="status" data-calendar-feedback>Gespeichert</td></tr>`;}).join('')}</tbody></table></div></section>`;
 let timeSaving=false;
 root.querySelector('[data-calendar-jump]').onchange=ev=>{if(timeSaving){ev.target.value=editorDay;return;}showTimes(ev.target.value);};
 root.querySelectorAll('[data-calendar-edit-times]').forEach(button=>button.onclick=()=>{if(!timeSaving){showTimes(button.dataset.calendarEditTimes);root.querySelector('[data-calendar-time-editor]').scrollIntoView?.({block:'start',behavior:'smooth'});}});
 root.querySelectorAll('[data-calendar-open]').forEach(b=>b.onclick=()=>onDate(b.dataset.calendarOpen));
 root.querySelectorAll('[data-calendar-field]').forEach(input=>input.onchange=async()=>{
  const tr=input.closest('tr'),day=tr.dataset.calendarDay,old=settings.find(s=>s.date===day)||{date:day,status:'auto',opening:'auto',revision:0};
  const controls=[...tr.querySelectorAll('select')],feedback=tr.querySelector('[data-calendar-feedback]');
  const p={date:day,status:controls[0].value,opening:controls[1].value,revision:old.revision};controls.forEach(x=>x.disabled=true);feedback.textContent='Wird gespeichert …';
  let committed=false;try{const saved=await rpc('save_calendar_setting',{p});settings=settings.filter(s=>s.date!==day);settings.push(saved);committed=true;feedback.textContent='Gespeichert';const current=await rpc('reservation_calendar',{p_from:day,p_to:day});const a=current[0];availability=availability.filter(x=>x.date!==day).concat(a);if(editorDay===day)showDayState(a);tr.querySelector('[data-calendar-badge]').innerHTML=`<span class="calendar-badge calendar-${a.is_open?a.status:'closed'}">${a.is_open?CALENDAR_COLORS[a.status]:'Geschlossen'}</span>`;}
  catch(err){if(!committed){controls[0].value=old.status;controls[1].value=old.opening;}feedback.textContent=committed?'Gespeichert · Anzeige aktualisieren':'Bitte aktualisieren';notice(err.message);}
  finally{controls.forEach(x=>x.disabled=false);}
 });
 const editor=root.querySelector('[data-calendar-time-editor]');let editorDay='';
 const updateBlockCount=day=>{const count=blocks.filter(b=>b.date===day&&b.blocked).length;root.querySelector(`[data-calendar-block-count="${day}"]`).textContent=`${count} gesperrt`;if(day===editorDay)editor.querySelector('[data-calendar-editor-count]').textContent=`${count} von 10 Zeiten gesperrt`;};
 function showDayState(a){
  editor.querySelector('[data-calendar-day-state]').textContent=!a.is_open?'Dieser Tag ist geschlossen. Einzelne Zeitfreigaben öffnen den Tag nicht.':a.status==='red'?'Dieser Tag ist als ausgebucht gesperrt. Einzelne Zeitfreigaben öffnen den Tag nicht.':'';
  editor.querySelector('[data-calendar-day-state]').hidden=!editor.querySelector('[data-calendar-day-state]').textContent;
 }
 function showTimes(day){
  const a=availability.find(a=>a.date===day);if(!a)return;
  editorDay=day;root.querySelector('[data-calendar-jump]').value=day;editor.dataset.calendarDay=day;
  editor.querySelector('#calendar-time-title').textContent=new Intl.DateTimeFormat('de-CH',{weekday:'long',day:'2-digit',month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(day+'T12:00:00Z'));
  showDayState(a);
  editor.querySelector('[data-calendar-time-feedback]').textContent='';editor.querySelector('[data-calendar-time-feedback]').setAttribute('role','status');
  editor.querySelector('[data-calendar-time-buttons]').innerHTML=ARRIVAL_TIMES.map(time=>{const blocked=blocks.some(b=>b.date===day&&b.time===time&&b.blocked);return `<button type="button" class="calendar-time ${blocked?'is-blocked':''}" data-calendar-time="${time}" aria-pressed="${blocked}" aria-label="${time} Uhr am ${day} ${blocked?'freigeben':'sperren'}"><span>${time}</span><small>${blocked?'Gesperrt':'Nicht gesperrt'}</small></button>`;}).join('');
  root.querySelectorAll('[data-calendar-edit-times]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.calendarEditTimes===day)));
  updateBlockCount(day);
 editor.querySelectorAll('[data-calendar-time]').forEach(button=>button.onclick=async()=>{
  const day=editorDay,time=button.dataset.calendarTime,old=blocks.find(b=>b.date===day&&b.time===time)||{revision:0,blocked:false};
  const controls=[...editor.querySelectorAll('[data-calendar-time]'),...root.querySelectorAll('[data-calendar-edit-times]'),root.querySelector('[data-calendar-jump]')],feedback=editor.querySelector('[data-calendar-time-feedback]');
  timeSaving=true;controls.forEach(b=>b.disabled=true);feedback.textContent='Wird gespeichert …';
  try{const saved=await rpc('save_calendar_time_block',{p:{date:day,time,blocked:!old.blocked,revision:old.revision}});blocks=blocks.filter(b=>b.date!==day||b.time!==time).concat(saved);button.setAttribute('aria-pressed',String(saved.blocked));button.setAttribute('aria-label',`${time} Uhr am ${day} ${saved.blocked?'freigeben':'sperren'}`);button.classList.toggle('is-blocked',saved.blocked);button.querySelector('small').textContent=saved.blocked?'Gesperrt':'Nicht gesperrt';updateBlockCount(day);feedback.textContent=saved.blocked?`${time} Uhr online gesperrt`:`${time} Uhr wieder freigegeben · übrige Verfügbarkeitsregeln gelten weiterhin`;feedback.setAttribute('role','status');}
  catch(err){feedback.textContent='Nicht gespeichert · bitte aktualisieren';feedback.setAttribute('role','alert');notice(err.message);}
  finally{timeSaving=false;controls.forEach(b=>b.disabled=false);}
 });
 }
 showTimes(availability.some(a=>a.date===selected)?selected:availability.find(a=>a.bookable)?.date||availability[0]?.date);


}

// The daily list uses the same online time-block records and revision checks.
export async function renderDayTimeBlocks(root,{date,req,rpc,notice}){
 if(!root)return;
 if(date<CALENDAR_FROM||date>CALENDAR_TO){root.innerHTML='';return;}
 root.innerHTML='<p role="status">Zeitsperren werden geladen …</p>';
 let blocks,availability;
 try{[blocks,availability]=await Promise.all([
  req('/rest/v1/reservation_time_blocks?select=date,time,blocked,revision&date=eq.'+encodeURIComponent(date)+'&order=time.asc'),
  rpc('reservation_calendar',{p_from:date,p_to:date})
 ]);}
 catch(err){
  if(!root.isConnected)return;
  root.innerHTML=`<p class="error-text" role="alert">Zeitsperren konnten nicht geladen werden: ${e(err.message)}</p><button type="button" data-time-retry>Erneut laden</button>`;
  root.querySelector('button').onclick=()=>renderDayTimeBlocks(root,{date,req,rpc,notice});return;
 }
 if(!root.isConnected)return;
 const day=availability.find(a=>a.date===date);
 const dayState=day&&!day.is_open?'Dieser Tag ist geschlossen. Einzelne Zeitfreigaben öffnen den Tag nicht.':day?.status==='red'?'Dieser Tag ist als ausgebucht gesperrt. Einzelne Zeitfreigaben öffnen den Tag nicht.':'';
 const title=new Intl.DateTimeFormat('de-CH',{weekday:'long',day:'2-digit',month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(date+'T12:00:00Z'));
 root.innerHTML=`<section class="calendar-time-editor" aria-label="Zeiten sperren für ${e(date)}">
  <div class="calendar-editor-heading"><div><p class="eyebrow">ZEITEN SPERREN</p><h3>${e(title)}</h3></div><span class="calendar-editor-count" data-time-count></span></div>
  <p>Uhrzeit anklicken, um sie online zu sperren oder wieder freizugeben. Bestehende Reservationen bleiben erhalten.</p>
  ${dayState?`<p class="calendar-day-state">${e(dayState)}</p>`:''}
  <div class="calendar-time-buttons">${ARRIVAL_TIMES.map(time=>{
   const blocked=blocks.some(b=>b.time===time&&b.blocked);
   return `<button type="button" class="calendar-time ${blocked?'is-blocked':''}" data-day-time="${time}" aria-pressed="${blocked}" aria-label="${time} Uhr am ${date} ${blocked?'freigeben':'sperren'}"><span>${time}</span><small>${blocked?'Gesperrt':'Nicht gesperrt'}</small></button>`;
  }).join('')}</div>
  <p class="calendar-time-feedback" role="status" data-time-feedback></p>
  <small>«Nicht gesperrt» bedeutet: keine manuelle Zeitsperre. Tagesöffnung und Kapazitätsregeln gelten weiterhin.</small>
 </section>`;
 const updateCount=()=>{root.querySelector('[data-time-count]').textContent=`${blocks.filter(b=>b.blocked).length} von ${ARRIVAL_TIMES.length} Zeiten gesperrt`;};updateCount();
 let saving=false;
 root.querySelectorAll('[data-day-time]').forEach(button=>button.onclick=async()=>{
  if(saving)return;
  const time=button.dataset.dayTime,old=blocks.find(b=>b.time===time)||{blocked:false,revision:0};
  const controls=[...root.querySelectorAll('[data-day-time]')],feedback=root.querySelector('[data-time-feedback]');
  saving=true;controls.forEach(b=>b.disabled=true);feedback.textContent='Wird gespeichert …';feedback.setAttribute('role','status');
  try{
   const saved=await rpc('save_calendar_time_block',{p:{date,time,blocked:!old.blocked,revision:old.revision}});
   if(!root.isConnected)return;
   blocks=blocks.filter(b=>b.time!==time).concat(saved);
   button.setAttribute('aria-pressed',String(saved.blocked));button.setAttribute('aria-label',`${time} Uhr am ${date} ${saved.blocked?'freigeben':'sperren'}`);
   button.classList.toggle('is-blocked',saved.blocked);button.querySelector('small').textContent=saved.blocked?'Gesperrt':'Nicht gesperrt';updateCount();
   feedback.textContent=saved.blocked?`${time} Uhr online gesperrt`:`${time} Uhr wieder freigegeben · übrige Verfügbarkeitsregeln gelten weiterhin`;
  }catch(err){
   if(!root.isConnected)return;
   feedback.textContent='Nicht gespeichert · bitte aktualisieren';feedback.setAttribute('role','alert');notice(err.message);
  }finally{saving=false;controls.forEach(b=>b.disabled=false);}
 });
}
