import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
class Element extends EventTarget{constructor(){super();this.children=[];this.value='';this.files=[];this.disabled=false;this.textContent='';}append(...items){this.children.push(...items);}replaceChildren(...items){this.children=[...items];}setAttribute(name,value){this[name]=value;}click(){this.dispatchEvent(new Event('click'));}scrollIntoView(){}}
async function until(check){for(let i=0;i<100;i++){if(check())return;await new Promise(r=>setTimeout(r,5));}throw new Error('Translation UI timed out');}

test('subtitle UI works without dubbing and submits only a subtitle request',async()=>{
  const html=await readFile('public/index.html','utf8'),script=await readFile('public/translations.js','utf8');
  const elements=new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(m=>[m[1],new Element()]));
  const el=id=>elements.get(id),document=new EventTarget();document.getElementById=el;document.createElement=()=>new Element();
  el('translation-mode').value='speech';
  let posted,voicePosted;const source={id:'12345678-1234-1234-1234-123456789abc',title:'Fixture'};
  const fetch=async(route,options={})=>({ok:true,json:async()=>{
    if(route==='/api/session')return {token:'test',defaultDirectory:'C:\\Videos',features:{localTranslations:true}};
    if(route==='/api/translations/status')return {models:[{name:'local-model',size:100000000}],speech:true,dubbing:false,offline:true,voice:{accessRequired:true}};
    if(route==='/api/translations/voice'){voicePosted=JSON.parse(options.body);return {ready:false};}
    if(route==='/api/translations/subtitles'&&options.method==='POST'){posted=JSON.parse(options.body);return {id:'new-job'};}
    if(route==='/api/translations')return {sources:[source],jobs:[]};
    throw new Error(route);
  }});
  vm.runInNewContext(script,{document,fetch,console,setInterval:()=>0});
  await until(()=>el('translation-health').textContent.includes('Ollama'));
  el('translation-source').value=source.id;el('translation-model').value='local-model';el('translation-source').dispatchEvent(new Event('change'));
  assert.equal(el('translation-start').disabled,false);assert.ok(el('translation-health').textContent.includes('Login-HuggingFace.cmd'));
  el('translation-mode').value='file';el('translation-mode').dispatchEvent(new Event('change'));
  assert.equal(el('translation-caption-label').hidden,false);assert.equal(el('translation-start').disabled,false);
  const text='1\n00:00:00,000 --> 00:00:01,000\nHello\n';el('translation-caption').files=[{size:text.length,text:async()=>text}];
  el('translation-start').click();await until(()=>posted);
  el('jai-reference').value='C:\\Voices\\reference.wav';el('jai-text').value='เสียงตัวอย่าง';el('jai-device').value='cpu';el('jai-nfe').value='16';el('jai-save').click();await until(()=>voicePosted);assert.equal(voicePosted.text,'เสียงตัวอย่าง');assert.equal(voicePosted.device,'cpu');assert.equal(voicePosted.nfe,16);
  assert.equal(posted.sourceId,source.id);assert.equal(posted.model,'local-model');assert.equal(posted.captionText,text);assert.equal(posted.output,undefined);assert.equal(posted.captionMode,'file');
});

test('independent dubbing can use a completed subtitle job while Ollama and Whisper are unavailable',async()=>{
  const html=await readFile('public/index.html','utf8'),script=await readFile('public/translations.js','utf8');
  const elements=new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(m=>[m[1],new Element()]));
  const el=id=>elements.get(id),document=new EventTarget();document.getElementById=el;document.createElement=()=>new Element();
  let requested;const job={id:'subtitle-job',title:'Fixture',output:'subtitles',status:'completed',createdAt:new Date().toISOString()};
  const fetch=async(route,options={})=>({ok:true,json:async()=>{
    if(route==='/api/session')return {token:'test',features:{localTranslations:true}};
    if(route==='/api/translations/status')return {models:[],speech:false,dubbing:true,voice:{},error:'Ollama offline'};
    if(route==='/api/translations')return {sources:[],jobs:[job]};
    if(options.method==='POST'){requested=route;return {};}
    throw new Error(route);
  }});
  vm.runInNewContext(script,{document,fetch,console,setInterval:()=>0});
  await until(()=>el('translation-health').textContent.includes('Ollama offline'));
  assert.equal(el('translation-start').disabled,true);
  el('dubbing-source').value=job.id;el('dubbing-source').dispatchEvent(new Event('change'));
  assert.equal(el('dubbing-start').disabled,false);
  el('dubbing-start').click();await until(()=>requested);
  assert.equal(requested,'/api/translations/subtitle-job/dubbing');
});

test('typed speech submits text without a video or translation model and displays audio controls',async()=>{
  const html=await readFile('public/index.html','utf8'),script=await readFile('public/translations.js','utf8');
  const elements=new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(m=>[m[1],new Element()]));
  const el=id=>elements.get(id),document=new EventTarget();document.getElementById=el;document.createElement=()=>new Element();
  let posted;const job={id:'voice-job',title:'สวัสดี',output:'text-speech',status:'completed',voiceFile:'speech.wav'};
  const fetch=async(route,options={})=>({ok:true,json:async()=>{
    if(route==='/api/session')return {token:'test',features:{localTranslations:true}};
    if(route==='/api/translations/status')return {models:[],speech:false,dubbing:true,voice:{}};
    if(route==='/api/translations/text-speech'){posted=JSON.parse(options.body);return {};}
    if(route==='/api/translations')return {sources:[],jobs:[job]};
    throw new Error(route);
  }});
  vm.runInNewContext(script,{document,fetch,console,setInterval:()=>0});
  await until(()=>el('translation-health').textContent.includes('Ollama'));
  assert.equal(el('speech-start').disabled,true);
  el('speech-text').value='สวัสดีครับ';el('speech-text').dispatchEvent(new Event('input'));assert.equal(el('speech-start').disabled,false);
  el('speech-start').click();await until(()=>posted);assert.deepEqual(posted,{text:'สวัสดีครับ'});
  assert.equal(el('dubbing-source').children.length,1);
  const card=el('translation-jobs').children[0];assert.ok(card.children.some(c=>c.controls===true&&c.src.includes('/audio?token=')));
});

test('translation progress shows percent, a live elapsed clock and estimated total; completed clocks stay fixed',async()=>{
  const html=await readFile('public/index.html','utf8'),script=await readFile('public/translations.js','utf8');
  const elements=new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(m=>[m[1],new Element()]));
  const document=new EventTarget();document.getElementById=id=>elements.get(id);document.createElement=()=>new Element();
  let now=10000000;const timers=new Map(),iso=milliseconds=>new Date(milliseconds).toISOString();
  const jobs=[
    {id:'running',title:'Running',status:'processing',percent:25,startedAt:iso(now-120000),createdAt:iso(now-600000)},
    {id:'queued',title:'Queued',status:'queued',percent:0,createdAt:iso(now-600000)},
    {id:'done',title:'Done',status:'completed',percent:100,startedAt:iso(now-3661000),completedAt:iso(now)}
  ];
  const fetch=async route=>({ok:true,json:async()=>route==='/api/session'?{token:'test',features:{localTranslations:true}}:route==='/api/translations/status'?{models:[],voice:{}}:{sources:[],jobs}});
  vm.runInNewContext(script,{document,fetch,console,Date:class extends Date{static now(){return now;}},setInterval:(fn,ms)=>timers.set(ms,fn)});
  await until(()=>timers.has(1000));
  const rows=elements.get('translation-jobs').children.map(card=>card.children.find(child=>child.className==='translation-progress-details'));
  assert.equal(rows[0].children[0].textContent,'25.0%');assert.equal(rows[0].children[1].textContent,'2:00 / ≈ 8:00');
  assert.equal(rows[1].children[1].textContent,'0:00 / กำลังคำนวณ…');
  assert.equal(rows[2].children[0].textContent,'100.0%');assert.equal(rows[2].children[1].textContent,'1:01:01 / 1:01:01');
  now+=10000;timers.get(1000)();
  assert.equal(rows[0].children[1].textContent,'2:10 / ≈ 8:40');
  assert.equal(rows[2].children[1].textContent,'1:01:01 / 1:01:01');
});
