import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const events=[],listeners={};
let id=0;
const env={window:{},document:{referrer:'https://www.google.ch/',visibilityState:'visible',addEventListener:(name,fn)=>listeners[name]=fn},location:{hostname:'www.fonduehuesli.ch',pathname:'/',href:'https://www.fonduehuesli.ch/'},navigator:{},crypto:{randomUUID:()=>String(++id)},sessionStorage:{getItem:()=>null,setItem:()=>{}},URL,fetch:(_,req)=>{events.push(JSON.parse(req.body).p.kind);return Promise.resolve()},setInterval:()=>{}};
vm.runInNewContext(readFileSync(new URL('./public/website-tracker.js',import.meta.url),'utf8'),env);
function click(url,popup=false,kind='click',button=0){listeners[kind]({button,target:{closest:()=>({href:url,matches:()=>popup})}})}
const url='https://www.artoffondue.ch/de/fondue/zueri-fondue-weissgold';
click(url,false);click('https://www.artoffondue.ch/',true);click(url,true);click(url,true,'auxclick',1);click('https://www.blick.ch/foo/6b3ve17');
assert.deepEqual(events,['view','popup_weissgold','popup_weissgold','vote']);
console.log('Pop-up: Nur Bestelllink-Klicks gezählt; vorhandenes Abstimmungs-Tracking funktioniert.');
