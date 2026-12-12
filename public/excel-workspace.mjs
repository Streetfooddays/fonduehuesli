import {reservationMailHistoryHTML} from './reservation-mail-history.mjs';
import {resolveRequestBooking,findContactReservations} from './request-matching.mjs';
import {compactRequestHTML} from './request-summary.mjs';
import {parseMail} from './mail-core.mjs';
import {isVoucherRequest} from './voucher-request.mjs';
import {renderExcelOverview} from './excel-overview.mjs';
import {guest,escapeHTML as e} from './core.mjs';
import {floorPlan,setFloorLayouts,tableAssignments} from './floor-plan.mjs';
import {bindTablePicker,bindTableDragging} from './floor-interactions.mjs';
import {tableGroupAssignment} from './table-groups.mjs';
const validDay=d=>/^\d{4}-\d{2}-\d{2}$/.test(d||'');
export function matchingRequestBooking(mail,rows){const match=resolveRequestBooking(mail,rows);return ['linked','exact'].includes(match.kind)?match.booking:null;}
export function relatedRequestBooking(mail,rows){const match=resolveRequestBooking(mail,rows);return match.kind==='related'?match.booking:null;}
export function requestSelection(mail,rows){
 if(isVoucherRequest(mail.subject))return {kind:'none',mailId:mail.id,day:'',tables:'',name:'Gutscheinbestellung'};
 const booking=matchingRequestBooking(mail,rows)||relatedRequestBooking(mail,rows),draft=mail.draft||{};
 return {kind:'mail',mailId:mail.id,booking,rowId:booking?.id||null,day:booking?.date||draft.date||'',time:booking?.time||draft.time||'',people:booking?.people??draft.people??0,tables:booking?.table_no||'',name:[(booking?guest(booking):draft.data)?.first,(booking?guest(booking):draft.data)?.last].filter(Boolean).join(' ')||'Anfrage ohne Namen'};
}
export function oldestRequestsFirst(items){return [...items].sort((a,b)=>(Date.parse(a.received_at)||0)-(Date.parse(b.received_at)||0)||String(a.id).localeCompare(String(b.id)));}
export function enrichRequestDraft(mail,body){
 const parsed=parseMail(body,{receivedAt:mail.received_at,sender:mail.sender,subject:mail.subject}),old=mail.draft||{},data={...(old.data||{})};
 for(const [key,value] of Object.entries(parsed.draft.data||{}))if(value)data[key]=value;
 const draft={...old,data,is_reply:parsed.draft.is_reply||old.is_reply,thread_references:parsed.draft.thread_references||old.thread_references||[]};for(const key of ['date','time','people'])if(parsed.draft[key])draft[key]=parsed.draft[key];
 const missingFixed=issue=>/Datum fehlt/.test(issue)&&draft.date||/Uhrzeit fehlt/.test(issue)&&draft.time||/Personenzahl fehlt/.test(issue)&&draft.people||/Name fehlt/.test(issue)&&(data.first||data.last);
 const issues=[...new Set([...(mail.issues||[]).filter(i=>!missingFixed(i)),...parsed.issues.filter(i=>!missingFixed(i))])];
 return {...mail,draft,issues};
}
export function renderExcelWorkspace(root,api){
 const memo=api.memo||{},state=()=>api.getState();let disposed=false,busy=false,planInteracting=false,selection={kind:'none',day:api.date,tables:''},chosen='',tableChanged=false,bodyToken=0,selectedMail=null;
 let planDayOverride='';const bodyCache=new Map();let requestsSignature='',displayedMail=null,highlightedMail=null;
 root.classList.remove('day-compact');root.innerHTML='<div class="excel-workspace-left"></div><aside class="excel-workspace-right"><section class="wb-requests"><div class="wb-heading"><h2>Reservationsanfragen · älteste zuerst</h2><span id="wb-request-count"></span></div><div class="wb-request-selector"><button type="button" class="secondary small" id="wb-prev-request" aria-label="Vorherige Anfrage" title="Vorherige Anfrage">‹</button><select id="wb-request-select" aria-label="Reservationsanfrage auswählen"></select><button type="button" class="secondary small" id="wb-next-request" aria-label="Nächste Anfrage" title="Nächste Anfrage offen lassen und weiter">›</button><button type="button" class="secondary small" id="wb-refresh">↻</button></div><div id="wb-request-content" class="wb-request-content"></div><div id="wb-request-actions" class="wb-request-actions"></div><p id="wb-request-feedback" class="wb-feedback" role="status"></p></section><div class="wb-plan-launch"><button type="button" id="wb-open-plan">Tischplan öffnen</button></div></aside><dialog class="wb-plan-dialog"><section class="wb-plan"><div class="wb-heading"><h2>Tischplan · klicken zum Auswählen, ziehen zum Verschieben</h2><div><button type="button" class="quiet small" id="wb-close-plan" aria-label="Tischplan schliessen">✕</button></div></div><label class="wb-plan-date">Datum des Tischplans<input id="wb-plan-day" type="date"></label><p id="wb-plan-context"></p><div id="wb-plan-content" class="wb-plan-content"></div><div class="wb-plan-actions"><span id="wb-picked" role="status"></span><button type="button" class="small" id="wb-apply-tables">Tischwahl übernehmen</button></div><p id="wb-plan-feedback" class="wb-feedback" role="status"></p></section></dialog>';
 const $=s=>root.querySelector(s),message=(text,where='#wb-request-feedback')=>{if(!disposed)$(where).textContent=text;};
 let sheet;
 function choose(next,{navigate=true}={}){
  const same=selection.kind===next.kind&&selection.mailId===next.mailId&&selection.rowId===next.rowId;
  const fingerprint=x=>JSON.stringify([x.day,x.time,x.people,x.tables]);
  const changed=!same||fingerprint(selection)!==fingerprint(next);
  if(planInteracting&&changed){message('Tischposition wird noch gespeichert.','#wb-plan-feedback');return;}
  selection=next;memo.selection=next;if(changed)planDayOverride='';
  if(!same||changed){chosen=next.tables||'';tableChanged=false;}
  if(validDay(next.day)){api.onDate(next.day);if(navigate)sheet?.navigate(next.day);}
  if(changed)drawPlan();
 }
 function drawPlan(){
  if(disposed)return;const s=state();setFloorLayouts(s.layouts);
  $('#wb-plan-context').textContent=validDay(selection.day)?`${selection.day} · ${selection.name||'Zeile oder Anfrage auswählen'}`:'Anfrage ohne eindeutiges Datum – bitte zuerst Datum ergänzen.';
  $('#wb-apply-tables').disabled=planInteracting||selection.kind==='none'||!validDay(selection.day);
  $('#wb-open-plan').disabled=false;const planDay=validDay(selection.day)?selection.day:planDayOverride;$('#wb-plan-day').value=planDay||'';$('#wb-plan-day').readOnly=validDay(selection.day);
  if(!validDay(planDay)){$('#wb-plan-content').innerHTML='<p class="hint">Ohne eindeutiges Reservationsdatum wird kein Tischplan angezeigt.</p>';$('#wb-picked').textContent='';return;}
  const host=$('#wb-plan-content'),oldScroll=host.scrollTop;host.classList.add('floor-moving');
  host.innerHTML=floorPlan(s.rows.filter(r=>r.id!==selection.booking?.id),planDay,'all');host.scrollTop=oldScroll;
  const picked=()=>{$('#wb-picked').textContent='Auswahl: '+(chosen||'keine Tische');};picked();
  bindTablePicker(host,()=>chosen,value=>{
   try{chosen=tableGroupAssignment(value,selection.people);tableChanged=true;picked();message('Tischwahl übernehmen, um sie zu speichern.','#wb-plan-feedback');}
   catch(err){message(err.message,'#wb-plan-feedback');}
  },tableAssignments);
  const positions={...(s.layouts.find(l=>l.date===planDay)?.positions||{})};
  bindTableDragging(host,positions,async(number,position)=>{
   $('#wb-close-plan').disabled=true;message('Tischposition wird gespeichert …','#wb-plan-feedback');
   try{await api.savePosition(planDay,number,position);message('Tischposition gespeichert.','#wb-plan-feedback');if(!disposed)drawPlan();}catch(err){message(err.message,'#wb-plan-feedback');throw err;}finally{if(!disposed)$('#wb-close-plan').disabled=false;}
  },{selectOnClick:true,onDragState:active=>{planInteracting=active;if(!disposed){$('#wb-apply-tables').disabled=active||selection.kind==='none'||!validDay(selection.day);$('#wb-close-plan').disabled=active;}}});

 }
 const initial=state();
 sheet=renderExcelOverview($('.excel-workspace-left'),{rows:initial.rows,outbox:initial.outbox,mailButton:api.mailButton,onOpenMail:api.openMailHistory,onNoShow:api.openNoShow,onStatusChanged:api.statusChanged,onOpenVoucher:api.openVoucher,onRequestVoucher:api.openMailVoucher,date:api.date,onCalendarDay:day=>{if(actionAllowed())api.onCalendarDay?.(day);},save:api.saveReservation,onSaved:api.afterSave,onDate:day=>{api.onDate(day);choose({kind:'none',day,tables:''},{navigate:false});},notice:api.notice,onSelectRow:ctx=>{choose({kind:'row',rowId:ctx.rowId,booking:ctx.booking,day:ctx.day,time:ctx.values.time,people:Number(ctx.values.people),tables:ctx.values.tableNo||'',name:[ctx.values.first,ctx.values.last].filter(Boolean).join(' ')||'Neue Reservation'},{navigate:false});},onDelete:id=>{if(actionAllowed())api.deleteReservation(id);},onRequestEdit:id=>{if(actionAllowed())api.editRequest(id);},onReservationChanged:()=>{if(disposed)return;drawRequests();drawPlan();}});
 function actionAllowed(){if(busy)return false;if(sheet.isDirty()){message('Bitte zuerst die geänderten Excel-Zeilen speichern.');return false;}return true;}
 async function refresh({silent=false}={}){
  if(disposed||busy||planInteracting)return;try{await api.reload();if(disposed)return;const s=state();sheet.replaceData(s.rows,s.outbox);if(selection.booking){const latest=s.rows.find(r=>r.id===selection.booking.id);if(latest){selection={...selection,booking:latest};if(!tableChanged)chosen=latest.table_no||'';}}drawRequests();drawPlan();if(!silent)message('Anfragen und Belegung aktualisiert.');}catch(err){if(!silent)message(err.message);}
 }
 function drawRequests(){
  if(disposed)return;const s=state();for(const mail of s.inbox)if(bodyCache.has(mail.id))Object.assign(mail,enrichRequestDraft(mail,bodyCache.get(mail.id)));const pending=oldestRequestsFirst(s.inbox.filter(api.needsAction));
  const signature=JSON.stringify([pending.map(m=>[m.id,m.state,m.reservation_id,m.draft,matchingRequestBooking(m,s.rows)?.revision]),[...s.outbox,...(s.replies||[])].map(o=>[o.id,o.state])]);$('#wb-request-count').textContent=String(pending.length);
  if(!pending.some(m=>m.id===selectedMail))selectedMail=pending[0]?.id||null;
  memo.mailId=selectedMail;const requestIndex=pending.findIndex(m=>m.id===selectedMail);$('#wb-prev-request').disabled=requestIndex<=0;$('#wb-next-request').disabled=requestIndex<0||requestIndex>=pending.length-1;
  if(requestsSignature!==signature){requestsSignature=signature;$('#wb-request-select').innerHTML=pending.map(m=>{const ctx=requestSelection(m,s.rows);return `<option value="${e(m.id)}" ${m.id===selectedMail?'selected':''}>${e(ctx.day||'Datum offen')} · ${e(ctx.name)}</option>`;}).join('');$('#wb-request-select').disabled=!pending.length;}
  const mail=pending.find(m=>m.id===selectedMail);
  const voucherOrder=!!mail&&isVoucherRequest(mail.subject);
  const activeBooking=mail&&!voucherOrder&&(matchingRequestBooking(mail,s.rows)||relatedRequestBooking(mail,s.rows));
  sheet?.showRequestPreview(mail&&!activeBooking&&!voucherOrder?mail:null);
  const highlightId=activeBooking?.id||(mail&&!voucherOrder?'request-preview-'+mail.id:null);const highlightKey=JSON.stringify([selectedMail,highlightId,activeBooking?.date||mail?.draft?.date]);sheet?.setCurrentRequest(highlightId,{scroll:highlightedMail!==highlightKey});highlightedMail=highlightKey;
  if(!mail){displayedMail=null;$('#wb-request-content').innerHTML='<p class="muted">Keine offenen Reservationsanfragen.</p>';$('#wb-request-actions').innerHTML='';return;}
  $('#wb-request-select').value=selectedMail;
  const ctx=requestSelection(mail,s.rows),d=ctx.booking?guest(ctx.booking):mail.draft?.data||{},contentSignature=JSON.stringify([mail.id,mail.state,mail.draft,ctx.booking?.revision,[...s.outbox,...(s.replies||[])].map(o=>[o.id,o.state]),s.inbox.map(m=>[m.id,m.reservation_id,m.state,m.draft]),s.rows.map(r=>[r.id,r.revision])]);
  if(displayedMail===mail.id&&$('#wb-request-content').dataset.signature===contentSignature)return;
  displayedMail=mail.id;$('#wb-request-content').dataset.signature=contentSignature;
  if(voucherOrder){
   const token=++bodyToken;
   $('#wb-request-content').innerHTML=compactRequestHTML(mail);
   const original=$('#wb-request-content .request-original');
   original.ontoggle=async()=>{
    if(!original.open)return;
    const body=original.querySelector('.mail-original-body');
    try{if(!bodyCache.has(mail.id))bodyCache.set(mail.id,(await api.readMail(mail.id)).body||'');
     if(!disposed&&token===bodyToken)body.textContent=bodyCache.get(mail.id);
    }catch(err){if(!disposed&&token===bodyToken)body.textContent=err.message;}
   };
   $('#wb-request-actions').innerHTML=api.openMailVoucher?'<button type="button" class="small" id="wb-voucher">Gutschein</button>':'';
   if(api.openMailVoucher)$('#wb-voucher').onclick=()=>{if(!busy)api.openMailVoucher(mail);};
   return;
  }
  const linked=!!mail.reservation_id,related=relatedRequestBooking(mail,s.rows),duplicate=!linked&&!!ctx.booking&&!related,queued=s.outbox.find(o=>o.state!=='sent'&&(o.mail_id===mail.id||o.reservation_id===ctx.booking?.id));
  $('#wb-request-content').innerHTML=compactRequestHTML(mail,ctx.booking||related,{includeOriginal:false})+(duplicate?'<p class="hint">Passender Eintrag bereits vorhanden. Beim Übernehmen wird die Anfrage damit verknüpft.</p>':related?'<p class="hint">Passende bestehende Reservation gefunden. Abweichende Angaben bitte prüfen.</p>':'')+(resolveRequestBooking(mail,s.rows).kind==='ambiguous'?'<p class="hint">Mehrere passende Reservationen gefunden. Bitte manuell zuordnen.</p>':'')+(mail.issues?.length?`<details class="wb-review"><summary>Prüfhinweise (${mail.issues.length})</summary>${mail.issues.map(e).join('<br>')}</details>`:'');
  if(ctx.booking&&((mail.draft?.date&&mail.draft.date!==ctx.booking.date)||(mail.draft?.time&&mail.draft.time!==ctx.booking.time)||(mail.draft?.people&&Number(mail.draft.people)!==Number(ctx.booking.people))))$('#wb-request-content').insertAdjacentHTML('beforeend',`<p class="hint">Neuere Angaben im Mail: ${e(mail.draft.date||'Datum offen')} · ${e(mail.draft.time||'Zeit offen')} · ${e(mail.draft.people||'?')} Personen. Bitte über «Reservation bearbeiten» prüfen.</p>`);
  const replies=(s.replies||[]).filter(r=>r.mail_id===mail.id),pendingReply=replies.find(r=>r.state!=='sent'),lastReply=replies.find(r=>r.state==='sent');
  if(lastReply)$('#wb-request-content').insertAdjacentHTML('beforeend',`<p class="muted">Antwort bereits gesendet${lastReply.sent_at?' · '+e(new Intl.DateTimeFormat('de-CH',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Zurich'}).format(new Date(lastReply.sent_at))):''}. Die Anfrage bleibt offen.</p>`);
  $('#wb-request-content').insertAdjacentHTML('beforeend','<section class="wb-matched-reservation" aria-label="Passende Reservation"><h3>Reservationstreffer im Buch</h3><div data-request-match></div></section><section class="wb-mail-history" aria-label="Gesamter Mailverlauf"><h3>Gesamter Mailverlauf</h3><div data-request-history role="status">Mailverlauf wird geladen …</div></section>');
  function showMatch(match){
   const host=$('[data-request-match]'),hits=findContactReservations(mail,state().rows),candidates=new Map(hits.map(hit=>[hit.booking.id,hit]));
   for(const booking of [match.booking,...(match.candidates||[])].filter(Boolean))if(!candidates.has(booking.id))candidates.set(booking.id,{booking});
   const label=r=>{const g=guest(r);return `${[g.first,g.last].filter(Boolean).join(' ')||g.company||'Reservation'} · ${String(r.date||'').split('-').reverse().join('.')} · ${r.time||'Zeit offen'} · ${r.people} Personen · ${r.status}${r.table_no?' · Tisch '+r.table_no:''}`;};
   const found=[...candidates.values()];
   host.innerHTML=found.length?`<p class="${found.length>1?'hint':'muted'}">${found.length===1?'Eine passende Reservation gefunden.':`Mehrere mögliche Reservationen (${found.length}). Bitte den passenden Eintrag ansehen und prüfen.`}</p>`+found.map(({booking,byEmail,byPhone})=>{const g=guest(booking),reasons=[byEmail?'E-Mail':'',byPhone?'Telefon':''].filter(Boolean).join(' und ');return `<div class="wb-reservation-hit"><button type="button" class="secondary small" data-request-booking="${e(booking.id)}">${e(label(booking))}</button><p class="muted">${e(reasons?'Treffer über '+reasons:booking.id===match.booking?.id?'Zugeordnete Reservation':'Weiterer möglicher Treffer')}${g.email?' · '+e(g.email):''}${g.phone?' · '+e(g.phone):''}</p></div>`;}).join(''):'<p class="muted">Keine passende Reservation anhand von E-Mail-Adresse oder Telefonnummer gefunden.</p>';
   host.querySelectorAll('[data-request-booking]').forEach(button=>button.onclick=()=>{if(!actionAllowed())return;if(sheet.focusReservation(button.dataset.requestBooking))sheet.setCurrentRequest(button.dataset.requestBooking);});
  }
  showMatch(resolveRequestBooking(mail,s.rows));
  const showBooking=ctx.booking||related;
  $('#wb-request-actions').innerHTML=`${!linked?`<button type="button" class="secondary small" id="wb-transfer">${duplicate?'Mit Eintrag verknüpfen':related?'Abweichung prüfen':'In Liste übernehmen'}</button>`:''}<button type="button" class="secondary small" id="wb-show-booking" title="${showBooking?'Bestehenden Eintrag in der Excel-Liste anzeigen':'Anfrage als Vorschau anzeigen, ohne eine Reservation anzulegen'}">In der Liste anzeigen</button><button type="button" class="small" id="wb-confirm" ${queued?'disabled':''}>${related?'Bestehende Reservation prüfen':'Bestätigen & Mail senden'}</button><button type="button" class="secondary small" id="wb-edit-reply" ${queued?'disabled':''}>Antwort bearbeiten</button><button type="button" class="secondary small" id="wb-reply-only" ${pendingReply?'disabled':''}>Nur antworten</button>${pendingReply?'<button type="button" class="secondary small" id="wb-retry-reply">Antwortversand erneut versuchen</button>':''}<button type="button" class="quiet small" id="wb-edit-request">Reservation bearbeiten</button>${api.openMailVoucher?'<button type="button" class="secondary small" id="wb-voucher">Gutschein</button>':''}<button type="button" class="quiet small" id="wb-ignore" ${queued?'disabled':''} title="Nur die Anfrage ablegen. Die Reservation bleibt erhalten. Es wird keine E-Mail versendet.">Ignorieren</button>${queued?'<button type="button" class="small" id="wb-retry">Versand erneut versuchen</button>':''}`;
  if(api.openMailVoucher)$('#wb-voucher').onclick=()=>{if(!busy)api.openMailVoucher(mail);};
  $('#wb-reply-only').onclick=()=>{if(actionAllowed())api.replyOnly(mail.id);};if(pendingReply)$('#wb-retry-reply').onclick=async()=>{if(!actionAllowed())return;try{await api.retryReply(pendingReply.id);}catch(err){message(err.message);}};
  if(queued)$('#wb-retry').onclick=async()=>{if(!actionAllowed())return;try{await api.retryOutbox(queued.id);}catch(err){message(err.message);}};
  if($('#wb-transfer'))$('#wb-transfer').onclick=()=>runRequest('transfer');
  $('#wb-show-booking').onclick=()=>{if(busy)return;if(showBooking){if(!sheet.isDirty())sheet.replaceData(state().rows,state().outbox);if(!sheet.focusReservation(showBooking.id)){message('Bitte zuerst die geänderten Excel-Zeilen speichern, bevor die Woche gewechselt wird.');return;}sheet.setCurrentRequest(showBooking.id);message(related?'Passende bestehende Reservation angezeigt. Abweichende Angaben bitte prüfen.':'Reservation in der Liste angezeigt.');}else{sheet.showRequestPreview(mail);sheet.setCurrentRequest('request-preview-'+mail.id,{scroll:true});choose(requestSelection(mail,state().rows));message('Anfrage als Vorschau angezeigt. Noch keine Reservation angelegt.');}};
  $('#wb-ignore').onclick=()=>runRequest('ignore');$('#wb-confirm').onclick=()=>runRequest('confirm');$('#wb-edit-reply').onclick=()=>runRequest('edit');$('#wb-edit-request').onclick=()=>{if(actionAllowed())api.editRequest(mail.id);};
  const token=++bodyToken;
  (async()=>{try{
   if(!bodyCache.has(mail.id)){const original=await api.readMail(mail.id);bodyCache.set(mail.id,original.body||'');}
   const current=state().inbox.find(m=>m.id===mail.id);
   if(current){const enriched=enrichRequestDraft(current,bodyCache.get(mail.id));if(JSON.stringify([enriched.draft,enriched.issues])!==JSON.stringify([current.draft,current.issues])){Object.assign(current,enriched);if(!disposed&&selectedMail===mail.id){displayedMail=null;drawRequests();choose(requestSelection(current,state().rows));return;}}}
   const result=api.loadRequestHistory?await api.loadRequestHistory(current||mail):{...resolveRequestBooking(current||mail,state().rows),messages:[{...mail,type:'incoming',body:bodyCache.get(mail.id)}]};
   if(disposed||token!==bodyToken||selectedMail!==mail.id)return;
   showMatch(result);
   const history=$('[data-request-history]');history.removeAttribute('role');history.innerHTML=reservationMailHistoryHTML(result.messages,{collapsible:false});
   if(result.booking){const key=JSON.stringify([mail.id,result.booking.id,result.booking.date]);sheet.setCurrentRequest(result.booking.id,{scroll:highlightedMail!==key});highlightedMail=key;}

   }catch(err){if(!disposed&&token===bodyToken&&selectedMail===mail.id){const history=$('[data-request-history]');history.setAttribute('role','alert');history.textContent='Der vollständige Mailverlauf konnte nicht geladen werden: '+err.message;const retry=document.createElement('button');retry.type='button';retry.className='secondary small';retry.textContent='Mailverlauf erneut laden';retry.onclick=()=>{displayedMail=null;drawRequests();};history.appendChild(retry);}}})();
 }
 async function runRequest(action){
  if(!actionAllowed())return;
  const id=selectedMail;if(!id)return;
  const s=state(),m=s.inbox.find(m=>m.id===id);if(!m)return;
  const isSelected=selection.kind==='mail'&&selection.mailId===id||selection.booking?.id===matchingRequestBooking(m,s.rows)?.id&&!!selection.booking;
  const tableValue=isSelected&&tableChanged?chosen:undefined;
  busy=true;$('#wb-request-actions').querySelectorAll('button').forEach(b=>b.disabled=true);message('Wird verarbeitet …');
  try{
   if(action==='ignore'){
    await api.ignore(id);if(disposed)return;const fresh=state();sheet.replaceData(fresh.rows,fresh.outbox);drawRequests();const next=fresh.inbox.find(m=>m.id===selectedMail);choose(next?requestSelection(next,fresh.rows):{kind:'none',day:selection.day,tables:''});message('Anfrage ignoriert. Die Reservation bleibt erhalten. Es wurde keine E-Mail versendet.');
   }else if(action==='transfer'){
    const booking=await api.transfer(id,tableValue);if(disposed)return;
    if(booking){const fresh=state();sheet.replaceData(fresh.rows,fresh.outbox);sheet.focusReservation(booking.id);message('In Liste übernommen. Es wurde keine E-Mail versendet.');drawRequests();drawPlan();}else message('Bitte die fehlenden oder unklaren Angaben im Formular prüfen.');
   }else{const result=await api.confirm(id,action==='edit',tableValue);if(!disposed)message(result?.message||(result?.outcome==='error'?'Bestätigung konnte nicht abgeschlossen werden.':result?.outcome==='review'||action==='edit'?'Bitte die Angaben und die manuelle Freigabe im geöffneten Formular prüfen.':result?.outcome==='pending'?'Mailversand noch offen. Bitte Versandstatus prüfen.':'Bestätigung bearbeitet.'));}
  }catch(err){message(err.message);}finally{busy=false;if(!disposed){displayedMail=null;drawRequests();}}
 }
 function selectRequest(id){if(planInteracting||!actionAllowed()){$('#wb-request-select').value=selectedMail;return;}selectedMail=id;memo.mailId=selectedMail;displayedMail=null;drawRequests();const m=state().inbox.find(m=>m.id===selectedMail);if(m)choose(requestSelection(m,state().rows));}
 $('#wb-request-select').onchange=()=>selectRequest($('#wb-request-select').value);
 const nextRequest=step=>{const pending=oldestRequestsFirst(state().inbox.filter(api.needsAction)),index=pending.findIndex(m=>m.id===selectedMail),next=pending[index+step];if(next)selectRequest(next.id);};
 $('#wb-prev-request').onclick=()=>nextRequest(-1);$('#wb-next-request').onclick=()=>nextRequest(1);
 $('#wb-plan-day').onchange=ev=>{planDayOverride=validDay(ev.target.value)?ev.target.value:'';drawPlan();};
 $('#wb-refresh').onclick=()=>refresh();const planDialog=$('.wb-plan-dialog');$('#wb-open-plan').onclick=()=>{drawPlan();planDialog.showModal();};$('#wb-close-plan').onclick=()=>planDialog.close();planDialog.onclose=()=>{if(!disposed)drawPlan();};planDialog.oncancel=ev=>{if(planInteracting)ev.preventDefault();};
 $('#wb-apply-tables').onclick=async()=>{
  if(planInteracting||selection.kind==='none')return;
  if(selection.kind==='mail'){if(!actionAllowed())return;await runRequest('transfer');return;}
  if(selection.booking){
   const button=$('#wb-apply-tables');button.disabled=true;
   try{const saved=await api.saveTables(selection.booking,chosen);if(disposed)return;selection={...selection,booking:saved,tables:saved.table_no};chosen=saved.table_no;tableChanged=false;sheet.applyTable(saved.id,saved.table_no,saved);drawPlan();message('Tischzuordnung gespeichert.','#wb-plan-feedback');}catch(err){message(err.message,'#wb-plan-feedback');}finally{if(!disposed)button.disabled=false;}
  }else{sheet.applyTable(selection.rowId,chosen);message('Tischwahl in Eingabezeile übernommen. Zeile mit «Eintragen» speichern.','#wb-plan-feedback');}
 };
 drawRequests();const first=state().inbox.find(m=>m.id===selectedMail),restore=memo.selection;if(first)choose(requestSelection(first,state().rows));else if(restore?.kind==='row'&&state().rows.some(r=>r.id===restore.rowId)){sheet.focusReservation(restore.rowId);}else drawPlan();
 const timer=setInterval(()=>refresh({silent:true}),30000);
 return {refreshRequests(){
  const previous=selectedMail;
  drawRequests();
  if(previous!==selectedMail&&selection.mailId===previous){
   const next=state().inbox.find(mail=>mail.id===selectedMail);
   choose(next?requestSelection(next,state().rows):{kind:'none',day:api.date,tables:''},{navigate:false});
  }
 },refreshFromState(){const s=state();sheet.replaceData(s.rows,s.outbox);drawRequests();drawPlan();},canLeave:()=>sheet.canLeave(),isDirty:()=>sheet.isDirty(),refreshPlan:drawPlan,dispose(){planDialog.close();disposed=true;bodyToken++;clearInterval(timer);sheet.dispose();}};
}
