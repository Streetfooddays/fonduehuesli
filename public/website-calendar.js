// Shared website loader: reservations and anonymous visitor statistics.
(function(){if(typeof window==='undefined'||!['fonduehuesli.ch','www.fonduehuesli.ch'].includes(window.location?.hostname))return;const s=document.createElement('script');s.src='https://fonduehuesli-reservationen.onrender.com/website-tracker.js?v=20261207';s.async=true;document.head.appendChild(s);})();
// Embedded on fonduehuesli.ch; this endpoint exposes availability only, never guests.
(function(){'use strict';
function findControl(form,label){
 const field=[...form.querySelectorAll('.wsite-form-field')].find(el=>label.test(el.querySelector('label')?.textContent?.trim()||''));
 return field?.querySelector('input:not([type="hidden"]),select')||null;
}
function init(){document.querySelectorAll('form').forEach(initForm);}
function initForm(form,index){
 const input=form.querySelector('[id="input-618423413317317508"]')||findControl(form,/^Datum\b/i);
 if(!input||input.dataset.fhCalendar)return;
 input.dataset.fhCalendar='all-forms-20261205';
 const widgetId=value=>value+(index?'-'+index:'');
 const endpoint='https://lfngszulhqncyqkxlcbs.supabase.co/rest/v1/rpc/reservation_calendar_arrivals';
 const key='sb_publishable_u_9eWGABqMzXDZ6bvjRSBQ_8YH176Fw';
 const pad=n=>String(n).padStart(2,'0');
 function swissNow(){const p=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Zurich',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23'}).formatToParts(new Date()).map(x=>[x.type,x.value]));return {date:p.year+'-'+p.month+'-'+p.day,hour:Number(p.hour)};}
 function permitted(iso){const n=swissNow();const a=availability[iso];return !!a?.bookable&&Array.isArray(a.available_times)&&a.available_times.length>0&&(iso>n.date||iso===n.date&&n.hour<12);}
 let availability={},loading=null,error='',selected='',month=0,approvedUntil=0,loadedPeople=0;
 const minMonth=2026*12+10,maxMonth=2027*12+1;
 const dialog=document.createElement('dialog');dialog.id=widgetId('fh-date-dialog');dialog.className='fh-date-dialog';dialog.setAttribute('aria-labelledby',widgetId('fh-date-title'));
 dialog.innerHTML='<h2 id="fh-date-title">Reservationsdatum wählen</h2><div class="fh-month-nav"><button type="button" id="fh-prev" aria-label="Vorheriger Monat">‹</button><span id="fh-month-title" aria-live="polite"></span><button type="button" id="fh-next" aria-label="Nächster Monat">›</button></div><div id="fh-calendar-grid" class="fh-days"></div><p id="fh-calendar-status" role="status" aria-live="polite"></p><button type="button" id="fh-calendar-retry" hidden>Verfügbarkeit erneut laden</button><p id="fh-calendar-hint">🟢 genügend Platz · 🟠 wenig Platz</p><button type="button" class="fh-close">Schliessen</button>';
 dialog.innerHTML=dialog.innerHTML.replace(/id="(fh-[^"]+)"/g,(_,value)=>`id="${widgetId(value)}"`);
 document.body.appendChild(dialog);
 const newYearDialog=document.createElement('dialog');newYearDialog.id=widgetId('fh-new-year-dialog');newYearDialog.className='fh-date-dialog fh-new-year-dialog';newYearDialog.setAttribute('aria-labelledby',widgetId('fh-new-year-title'));
 newYearDialog.innerHTML='<h2 id="'+widgetId('fh-new-year-title')+'">Silvestermenü · 31. Dezember</h2><p class="fh-menu-notice">Am 31. Dezember servieren wir ausschliesslich das Silvestermenü.</p><dl class="fh-menu-courses"><dt>Apéro</dt><dd>1 Glas Weisswein, Prosecco, Rimuss oder Glühwein</dd><dt>Amuse Bouche</dt><dt>Vorspeise</dt><dd>Nüsslisalat mit Ei, Speck und Croûtons<br>oder Chürbiscrèmesuppe</dd><dt>Fondue à Discrétion</dt><dd>Mit hellem und dunklem Brot sowie Kartoffeln<br>Hausmischung · Bergkäse · Chili · Bier · Chrüter · Züri Weissgold · Trüffel (Aufpreis CHF 3.–)</dd><dt>Dessert</dt><dd>Dessert-Trio Surprise</dd></dl><p class="fh-menu-price" style="text-align:center;font-weight:bold;font-size:19px">CHF 84.– pro Person</p><button type="button" class="fh-close">Verstanden</button>';
 document.body.appendChild(newYearDialog);
 function closeNewYear(){newYearDialog.close();input.focus();}
 newYearDialog.querySelector('.fh-close').onclick=closeNewYear;
 newYearDialog.addEventListener('cancel',()=>setTimeout(()=>input.focus(),0));
 newYearDialog.addEventListener('click',ev=>{if(ev.target===newYearDialog){const r=newYearDialog.getBoundingClientRect();if(ev.clientX<r.left||ev.clientX>r.right||ev.clientY<r.top||ev.clientY>r.bottom)closeNewYear();}});
 const style=document.createElement('style');style.textContent=`
 .fh-date-dialog{box-sizing:border-box;width:min(430px,calc(100vw - 24px));max-width:430px;max-height:calc(100dvh - 24px);overflow:auto;padding:22px;border:1px solid #b79c76;border-radius:12px;background:#fffdf8;color:#30271f;font:16px/1.45 Arial,sans-serif;box-shadow:0 12px 45px #0005}
 .fh-date-dialog::backdrop{background:rgba(25,20,15,.48)}.fh-date-dialog h2{font:bold 21px/1.3 Georgia,serif;margin:0 0 18px;color:#30271f}
 .fh-date-dialog .fh-month-nav{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:16px;font-weight:bold}
 .fh-date-dialog button{box-sizing:border-box;cursor:pointer;font:inherit;line-height:1.3;border:1px solid #c8b393;border-radius:6px;color:#30271f;background:#f5eee3;min-height:40px;padding:8px}
 .fh-date-dialog .fh-month-nav button{width:42px;font-size:22px}.fh-date-dialog button:disabled{opacity:.5;cursor:wait}
 .fh-date-dialog .fh-days{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:6px;align-items:center}
 .fh-date-dialog .fh-weekday{display:block;text-align:center;font-weight:bold;font-size:13px;padding:4px 0}
 .fh-date-dialog .fh-day{display:block;width:100%;padding:6px 2px;min-height:40px;text-align:center;font-size:16px;background:#deefd9;color:#234c29;border-color:#a6c49e}
 .fh-date-dialog .fh-day.fh-orange{background:#ffe0a3;color:#674100;border-color:#d6a04c}.fh-date-dialog .fh-day:hover:enabled{filter:brightness(.95)}
 .fh-date-dialog .fh-day[aria-pressed=true]{outline:3px solid #634c2d;outline-offset:-3px}.fh-date-dialog button:focus-visible{outline:3px solid #634c2d;outline-offset:2px}
 .fh-date-dialog [id^=fh-calendar-status],.fh-date-dialog [id^=fh-calendar-hint]{font:13px/1.5 Arial,sans-serif;margin:16px 0 10px}
 .fh-date-dialog [id^=fh-calendar-retry],.fh-date-dialog .fh-close{width:100%;margin-top:10px}.fh-date-dialog [hidden]{display:none!important}
 .fh-date-dialog.fh-new-year-dialog{width:min(580px,calc(100vw - 24px));max-width:580px}.fh-new-year-dialog .fh-menu-notice{padding:12px;border-left:4px solid #915f38;background:#f5eee3;font-weight:bold}.fh-new-year-dialog .fh-menu-courses{margin:18px 0;text-align:center}.fh-new-year-dialog dt{font:bold 19px/1.4 Georgia,serif;margin-top:18px;color:#754a2b}.fh-new-year-dialog dd{margin:6px 0 0;line-height:1.55}.fh-new-year-dialog .fh-close{position:sticky;bottom:0;background:#754a2b;color:white}
 @media(max-width:380px){.fh-date-dialog{padding:16px 12px}.fh-date-dialog .fh-days{gap:4px}.fh-date-dialog .fh-day{min-height:36px;font-size:14px}}
 `;document.head.appendChild(style);
 input.readOnly=true;input.placeholder='TT.MM.JJJJ';input.setAttribute('aria-haspopup','dialog');input.setAttribute('aria-controls',dialog.id);input.autocomplete='off';
 // Update the old same-day notice without altering the original Weebly form fields.
 const walker=document.createTreeWalker(form,4);let node;while((node=walker.nextNode())){if(node.textContent.includes('Für den gleichen Tag bitte anrufen'))node.textContent=node.textContent.replace(/Für den gleichen Tag bitte anrufen ab 13\.00 Uhr auf 079 484 46 84/,'Für heute online bis 12.00 Uhr reservieren. Danach bitte ab 13.00 Uhr anrufen: 079 484 46 84');}
 function close(){dialog.close();input.focus();}
 function render(){
  const y=Math.floor(month/12),m=month%12,grid=dialog.querySelector('#'+widgetId('fh-calendar-grid'));grid.replaceChildren();
  dialog.querySelector('#'+widgetId('fh-month-title')).textContent=new Intl.DateTimeFormat('de-CH',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(Date.UTC(y,m,1)));
  dialog.querySelector('#'+widgetId('fh-prev')).disabled=month<=minMonth;dialog.querySelector('#'+widgetId('fh-next')).disabled=month>=maxMonth;
  for(const s of ['Mo','Di','Mi','Do','Fr','Sa','So']){const h=document.createElement('span');h.className='fh-weekday';h.textContent=s;grid.appendChild(h);}
  for(let i=0;i<(new Date(Date.UTC(y,m,1)).getUTCDay()+6)%7;i++){const h=document.createElement('span');h.setAttribute('aria-hidden','true');grid.appendChild(h);}
  for(let d=1;d<=new Date(Date.UTC(y,m+1,0)).getUTCDate();d++){
   const iso=y+'-'+pad(m+1)+'-'+pad(d),a=availability[iso];
   if(!permitted(iso)){const gap=document.createElement('span');gap.className='fh-unavailable';gap.setAttribute('aria-hidden','true');grid.appendChild(gap);continue;}
   const b=document.createElement('button');
   b.type='button';b.className='fh-day'+(a?.is_open?' fh-'+a.status:'');b.textContent=d;b.dataset.date=iso;b.disabled=!!loading||!permitted(iso);
   const label=a?.is_open?({green:'verfügbar',orange:'gut belegt',red:'ausgebucht'}[a.status]):'geschlossen';
   b.setAttribute('aria-pressed',String(selected===iso));b.setAttribute('aria-label',new Intl.DateTimeFormat('de-CH',{dateStyle:'full',timeZone:'UTC'}).format(new Date(iso+'T12:00:00Z'))+' – '+(loading?'wird geprüft':label)+(b.disabled?' – nicht online buchbar':''));
   b.onclick=async()=>{if(!await refresh()||!permitted(iso)){render();return;}selected=iso;const a=iso.split('-');input.value=a[2]+'.'+a[1]+'.'+a[0];input.setCustomValidity('');input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));close();if(iso.endsWith('-12-31')){newYearDialog.showModal();newYearDialog.scrollTop=0;newYearDialog.querySelector('.fh-close').focus({preventScroll:true});}};grid.appendChild(b);
  }
  dialog.querySelector('#'+widgetId('fh-calendar-status')).textContent=loading?'Verfügbarkeit wird geladen …':error||'Mit dem Reservationsbuch verbunden.';
  dialog.querySelector('#'+widgetId('fh-calendar-retry')).hidden=!error;
 }
 function refresh(){
  if(loading)return loading.then(ok=>loadedPeople===partySize()?ok:refresh());
  const requestedPeople=partySize();
  loading=(async()=>{const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),10000);
   try{const res=await fetch(endpoint,{method:'POST',headers:{apikey:key,'Content-Type':'application/json'},body:JSON.stringify({p_from:'2026-11-11',p_to:'2027-02-06',p_people:requestedPeople}),cache:'no-store',signal:controller.signal});if(!res.ok)throw Error('Verbindung fehlgeschlagen');const data=await res.json();if(!Array.isArray(data)||!data.length)throw Error('Keine Verfügbarkeit');availability=Object.fromEntries(data.map(a=>[a.date,a]));loadedPeople=requestedPeople;error='';return true;}
   catch{availability={};error='Die Verfügbarkeit konnte nicht geladen werden. Bitte erneut versuchen oder anrufen: 079 484 46 84.';return false;}
   finally{clearTimeout(timeout);loading=null;updateGondola();updateTimes();if(dialog.open)render();}
  })();if(dialog.open)render();return loading;
 }
 function open(){if(dialog.open)return;const a=(selected||swissNow().date).split('-');month=Math.min(maxMonth,Math.max(minMonth,Number(a[0])*12+Number(a[1])-1));render();dialog.showModal();refresh();dialog.querySelector('.fh-close').focus();}
 input.onclick=open;input.onkeydown=ev=>{if(['Enter',' ','ArrowDown'].includes(ev.key)){ev.preventDefault();open();}};
 dialog.querySelector('#'+widgetId('fh-prev')).onclick=()=>{if(month>minMonth){month--;render();}};dialog.querySelector('#'+widgetId('fh-next')).onclick=()=>{if(month<maxMonth){month++;render();}};
 dialog.querySelector('.fh-close').onclick=close;dialog.querySelector('#'+widgetId('fh-calendar-retry')).onclick=refresh;
 dialog.addEventListener('cancel',()=>setTimeout(()=>input.focus(),0));
 dialog.addEventListener('click',ev=>{if(ev.target===dialog){const r=dialog.getBoundingClientRect();if(ev.clientX<r.left||ev.clientX>r.right||ev.clientY<r.top||ev.clientY>r.bottom)close();}});
 window.addEventListener('focus',()=>{if(dialog.open||chosenDate())refresh();});
 setInterval(()=>{if(dialog.open||chosenDate())refresh();},30000);
 const oldTime=form.querySelector('[id="input-367563345927268218"]')||findControl(form,/^Uhrzeit\b/i);let timeSelect,allowedTimes=[];
 if(oldTime){
  timeSelect=document.createElement('select');timeSelect.id=oldTime.id;timeSelect.name=oldTime.name;timeSelect.className=oldTime.className+' wsite-form-select';timeSelect.required=true;timeSelect.setAttribute('aria-required','true');timeSelect.dataset.fhTimeSelect='1';timeSelect.style.cssText='box-sizing:border-box;min-height:44px;max-width:100%;padding:8px 10px;background:#fffdf9;color:#30271f;font-size:16px;';
  const empty=document.createElement('option');empty.value='';empty.textContent='Uhrzeit wählen';empty.disabled=true;empty.selected=true;timeSelect.appendChild(empty);
  for(let n=17*60;n<=21*60+30;n+=30){const v=pad(Math.floor(n/60))+':'+pad(n%60),opt=document.createElement('option');opt.value=v;opt.textContent=v.replace(':','.')+' Uhr';allowedTimes.push(v);timeSelect.appendChild(opt);}
  const value=oldTime.value.trim().replace('.',':');if(allowedTimes.includes(value))timeSelect.value=value;oldTime.replaceWith(timeSelect);timeSelect.onchange=()=>{approvedUntil=0;timeSelect.setCustomValidity('');};
 }
 const gondola=form.querySelector('[id="checkbox-0-_u643396129652693572"]'),people=form.querySelector('[id="input-847606787351375730"]')||findControl(form,/^Anzahl (?:Pers\.|Personen)/i);
 let gondolaHint;
 if(gondola){
  gondolaHint=document.createElement('p');gondolaHint.id=widgetId('fh-gondola-status');gondolaHint.setAttribute('role','status');gondolaHint.setAttribute('aria-live','polite');gondolaHint.style.cssText='font:16px/1.5 Arial,sans-serif;margin:10px 0;color:#30271f;background:#fff6e7;padding:10px 12px;border-radius:5px;';
  gondola.closest('.wsite-form-field').appendChild(gondolaHint);gondola.setAttribute('aria-describedby',gondolaHint.id);
  gondola.addEventListener('change',()=>{approvedUntil=0;updateGondola();if(chosenDate())refresh();});

 }
 people?.addEventListener('change',()=>{approvedUntil=0;updateGondola();updateTimes();if(chosenDate())refresh();});
 input.addEventListener('change',()=>{approvedUntil=0;updateGondola();updateTimes();});
 const timeHint=document.createElement('p');timeHint.id=widgetId('fh-time-status');timeHint.setAttribute('role','status');timeHint.setAttribute('aria-live','polite');
 if(timeSelect){timeSelect.after(timeHint);timeSelect.setAttribute('aria-describedby',timeHint.id);}
 function partySize(){const n=Number(String(people?.value||'1').replace(/[^0-9]/g,''));return Number.isInteger(n)&&n>0?n:1;}
 function availableTimes(){const a=availability[chosenDate()];return loadedPeople===partySize()&&Array.isArray(a?.available_times)?a.available_times:[];}
 function timeProblem(){return timeSelect&&!availableTimes().includes(timeSelect.value)?'Diese Uhrzeit ist für eure Personenzahl nicht mehr verfügbar. Bitte eine andere Uhrzeit wählen.':'';}
 function updateTimes(){
  if(!timeSelect)return;
  const previous=timeSelect.value,available=chosenDate()?availableTimes():allowedTimes;
  for(const option of [...timeSelect.querySelectorAll('option')])if(option.value)option.remove();
  for(const value of allowedTimes.filter(t=>available.includes(t))){const option=document.createElement('option');option.value=value;option.textContent=value.replace(':','.')+' Uhr';timeSelect.appendChild(option);}
  timeSelect.value=available.includes(previous)?previous:'';
  if(previous&&!available.includes(previous))timeSelect.setCustomValidity(timeProblem());else timeSelect.setCustomValidity('');
  timeHint.textContent=!chosenDate()?'Bitte zuerst ein Datum wählen.':loadedPeople!==partySize()?'Verfügbare Uhrzeiten werden geprüft …':!available.length?'Für diese Personenzahl sind an diesem Datum keine Ankunftszeiten mehr verfügbar. Bitte ein anderes Datum wählen.':previous&&!available.includes(previous)?'Die gewählte Uhrzeit ist nicht mehr verfügbar. Bitte eine andere Uhrzeit wählen.':'';
  timeHint.hidden=!timeHint.textContent;
 }
 function gondolaProblem(){
  if(!gondola?.checked)return '';
  const messages=[],a=availability[chosenDate()];
  if(Number(String(people?.value||'').replace(/[^0-9]/g,''))>4)messages.push('In einer Fonduegondel haben maximal 4 Personen Platz.');
  if(a?.gondolas_available===false)messages.push('Für dieses Datum sind alle Gondeln ausgebucht.');
  else if(chosenDate()&&(!a||typeof a.gondolas_available!=='boolean'))messages.push('Die Gondel-Verfügbarkeit konnte nicht geprüft werden. Bitte erneut versuchen oder anrufen: 079 484 46 84.');
  return messages.join(' ');
 }
 function updateGondola(){
  if(!gondolaHint)return;
  const problem=gondolaProblem(),a=availability[chosenDate()];
  gondola.setCustomValidity(problem);
  gondolaHint.textContent=problem||(a?.gondolas_available===false?'Für dieses Datum sind alle Gondeln ausgebucht.':a?.gondolas_available===true?'Fonduegondel verfügbar. Maximal 4 Personen pro Gondel.':'Bitte ein Datum wählen, um die Gondel-Verfügbarkeit zu prüfen.');
  gondolaHint.dataset.state=problem||a?.gondolas_available===false?'unavailable':'available';
 }
 function chosenDate(){const a=input.value.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);return a?a[3]+'-'+a[2]+'-'+a[1]:'';}
 async function guard(ev){
  const submit=ev.type==='submit'?ev.submitter:ev.target.closest('.wsite-button,button[type=submit],input[type=submit]');if(ev.type!=='submit'&&!submit)return;
  if(Date.now()<approvedUntil&&permitted(chosenDate())&&!gondolaProblem()&&!timeProblem())return;
  ev.preventDefault();ev.stopImmediatePropagation();
  if(timeSelect&&!allowedTimes.includes(timeSelect.value)){timeSelect.setCustomValidity('Bitte eine Uhrzeit zwischen 17.00 und 21.30 Uhr wählen.');timeSelect.focus();timeSelect.reportValidity();return;}
  if(!await refresh()||!permitted(chosenDate())){input.setCustomValidity('Bitte einen verfügbaren Tag wählen. Heute ist online bis 12.00 Uhr buchbar.');open();return;}
  updateTimes();if(timeProblem()){timeSelect.setCustomValidity(timeProblem());timeSelect.focus();timeSelect.reportValidity();return;}
  updateGondola();if(gondolaProblem()){gondola.focus();gondola.reportValidity();return;}
  input.setCustomValidity('');approvedUntil=Date.now()+1000;
  if(submit)submit.click();else form.requestSubmit();
 }
 updateGondola();updateTimes();
 form.addEventListener('click',guard,true);form.addEventListener('submit',guard,true);
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
