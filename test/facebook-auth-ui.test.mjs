import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {facebookTarget,sanitizeFacebookCookies} from '../public/facebook-cookies.js';

class Element extends EventTarget{
 constructor(){super();this.value='';this.files=[];this.checked=false;this.children=[];this.style={};}
 append(...items){this.children.push(...items);}replaceChildren(...items){this.children=[...items];}setAttribute(name,value){this[name]=value;}scrollIntoView(){}
}
async function until(check){for(let i=0;i<100;i++){if(check())return;await new Promise(resolve=>setTimeout(resolve,5));}throw new Error('UI did not update');}

test('Facebook cookies require opt-in, are filtered before import, and accompany both inspect and download',async()=>{
 const html=await readFile('public/index.html','utf8');let script=await readFile('public/app.js','utf8');
 // Adapt only the module loader for the VM; exercise the actual shared parser.
 script=script.replace("await import('/facebook-cookies.js')",'facebookCookieModule');
 const elements=new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(m=>[m[1],new Element()])),get=id=>elements.get(id);
 const document={getElementById:get,createElement:()=>new Element(),createDocumentFragment:()=>new Element()};
 let reads=0,imported,posted;const inspections=[],requests=[];
 const url='https://www.facebook.com/reel/123456789';
 const raw='# Netscape HTTP Cookie File\n.facebook.com\tTRUE\t/\tTRUE\t0\txs\tFAKE_FB_SECRET\n.example.com\tTRUE\t/\tTRUE\t0\tother\tFAKE_OTHER_SECRET\n';
 get('facebook-cookies').files=[{size:raw.length,text:async()=>{reads++;return raw;}}];get('url').value=url;get('mode').value='website';
 const fetch=async(route,options={})=>{
   const input=options.body?JSON.parse(options.body):undefined;requests.push({route,input});let result;
   if(route==='/api/session')result={token:'csrf',defaultDirectory:'C:\\Videos',capabilities:{ytdlp:true,ffmpeg:true}};
   else if(route==='/api/auth/facebook'){imported=input;result={id:'opaque-id',expiresAt:new Date(Date.now()+60000).toISOString()};}
   else if(route==='/api/inspect'){inspections.push(input);result={url:input.url,title:'Fixture',heights:[720]};}
   else if(route==='/api/jobs'){if(options.method==='POST')posted=input;result=[];}
   else throw new Error(route);
   return{ok:true,json:async()=>result};
 };
 vm.runInNewContext(script,{document,fetch,console,facebookCookieModule:{facebookTarget,sanitizeFacebookCookies},URL,AbortController,Date,localStorage:{getItem:()=>null,setItem(){}},setInterval:()=>0});
 await until(()=>get('directory').value==='C:\\Videos');
 get('inspect-form').dispatchEvent(new Event('submit',{cancelable:true}));await until(()=>inspections.length===1&&!get('inspect').disabled);
 assert.equal(reads,0);assert.equal(inspections[0].facebookSessionId,undefined);assert.equal(imported,undefined);
 get('facebook-auth-enabled').checked=true;get('facebook-auth-enabled').dispatchEvent(new Event('change'));
 get('inspect-form').dispatchEvent(new Event('submit',{cancelable:true}));await until(()=>inspections.length===2&&!get('inspect').disabled).catch(error=>{throw new Error(error.message+': '+get('error').textContent);});
 assert.equal(reads,1);assert.ok(imported.cookies.includes('FAKE_FB_SECRET'));assert.ok(!imported.cookies.includes('FAKE_OTHER_SECRET'));assert.equal(inspections[1].facebookSessionId,'opaque-id');
 get('quality').value='best';get('download').dispatchEvent(new Event('click'));await until(()=>posted);
 assert.equal(posted.facebookSessionId,'opaque-id');assert.equal(posted.cookies,undefined);assert.equal(reads,1);
 const before=requests.length;get('url').value='https://youtube.com/watch?v=abcdefghijk';get('url').dispatchEvent(new Event('input'));
 get('inspect-form').dispatchEvent(new Event('submit',{cancelable:true}));await until(()=>!get('inspect').disabled);
 assert.equal(requests.length,before);assert.equal(reads,1);
});
