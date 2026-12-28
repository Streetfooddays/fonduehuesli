// First-party anonymous visit statistics; no cookies or personal form values.
(function(){'use strict';
 if(!['fonduehuesli.ch','www.fonduehuesli.ch'].includes(location.hostname)||window.fhWebsiteStats)return;
 window.fhWebsiteStats=true;
 if(navigator.doNotTrack==='1'||navigator.globalPrivacyControl===true)return;
 let session,last=0;const storageKey='fh-anonymous-visit';
 function identity(){try{const saved=JSON.parse(sessionStorage.getItem(storageKey)||'null');if(saved&&Date.now()-saved.last<1800000)session=saved.id;else session=crypto.randomUUID();sessionStorage.setItem(storageKey,JSON.stringify({id:session,last:Date.now()}));}catch{session=session||crypto.randomUUID();}return session;}
 function source(){try{const u=new URL(location.href),mark=u.searchParams.get('utm_source')?.toLowerCase();if(mark==='blick')return 'blick';if(mark==='klicktipp'||mark==='newsletter')return 'newsletter';const host=document.referrer?new URL(document.referrer).hostname:'';if(host==='blick.ch'||host.endsWith('.blick.ch'))return 'blick';if(/(^|\.)google\.[a-z.]+$/.test(host))return 'google';if(/(^|\.)(facebook\.com|instagram\.com|t\.co|linkedin\.com)$/.test(host))return 'social';return host&&!['fonduehuesli.ch','www.fonduehuesli.ch'].includes(host)?'referral':'direct';}catch{return 'direct';}}
 function track(kind){if(kind==='ping'&&document.visibilityState!=='visible')return;identity();last=Date.now();fetch('https://lfngszulhqncyqkxlcbs.supabase.co/rest/v1/rpc/website_track',{method:'POST',headers:{apikey:'sb_publishable_u_9eWGABqMzXDZ6bvjRSBQ_8YH176Fw','Content-Type':'application/json'},body:JSON.stringify({p:{session,id:crypto.randomUUID(),page:location.pathname,source:source(),kind}}),keepalive:true}).catch(()=>{});}
 track('view');setInterval(()=>track('ping'),30000);
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&Date.now()-last>30000)track('ping');});
 function trackLink(ev){const a=ev.target.closest?.('a[href]');if(!a)return;try{const u=new URL(a.href);if(a.matches('a.fh-wg-order')&&['artoffondue.ch','www.artoffondue.ch'].includes(u.hostname)&&u.pathname.replace(/\/$/,'')==='/de/fondue/zueri-fondue-weissgold')track('popup_weissgold');else if((u.hostname==='blick.ch'||u.hostname.endsWith('.blick.ch'))&&/6b3ve17/.test(u.pathname))track('vote');}catch{}}
 document.addEventListener('click',trackLink,true);
 document.addEventListener('auxclick',ev=>{if(ev.button===1)trackLink(ev);},true);
})();
