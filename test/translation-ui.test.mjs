import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
class Element extends EventTarget{constructor(){super();this.children=[];this.value='';this.files=[];this.disabled=false;this.textContent='';}append(...items){this.children.push(...items);}replaceChildren(...items){this.children=[...items];}click(){this.dispatchEvent(new Event('click'));}scrollIntoView(){}}
async function until(check){for(let i=0;i<100;i++){if(check())return;await new Promise(r=>setTimeout(r,5));}throw new Error('Translation UI timed out');}

test('translation UI blocks unavailable dubbing and submits local subtitle jobs with the chosen source',async()=>{
  const html=await readFile('public/index.html','utf8'),script=await readFile('public/translations.js','utf8');
  const elements=new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(m=>[m[1],new Element()]));
  const el=id=>elements.get(id),document=new EventTarget();document.getElementById=el;document.createElement=()=>new Element();
  el('translation-mode').value='speech';el('translation-output').value='both';
  let posted,voicePosted;const source={id:'12345678-1234-1234-1234-123456789abc',title:'Fixture'};
  const fetch=async(route,options={})=>({ok:true,json:async()=>{
    if(route==='/api/session')return {token:'test',defaultDirectory:'C:\\Videos',features:{localTranslations:true}};
    if(route==='/api/translations/status')return {models:[{name:'local-model',size:100000000}],speech:true,dubbing:false,offline:true,voice:{accessRequired:true}};
    if(route==='/api/translations/voice'){voicePosted=JSON.parse(options.body);return {ready:false};}
    if(route==='/api/translations'&&options.method==='POST'){posted=JSON.parse(options.body);return {id:'new-job'};}
    if(route==='/api/translations')return {sources:[source],jobs:[]};
    throw new Error(route);
  }});
  vm.runInNewContext(script,{document,fetch,console,setInterval:()=>0});
  await until(()=>el('translation-health').textContent.includes('Ollama'));
  el('translation-source').value=source.id;el('translation-model').value='local-model';el('translation-source').dispatchEvent(new Event('change'));
  assert.equal(el('translation-start').disabled,true);assert.ok(el('translation-health').textContent.includes('Login-HuggingFace.cmd'));
  el('translation-output').value='subtitles';el('translation-mode').value='file';el('translation-mode').dispatchEvent(new Event('change'));
  assert.equal(el('translation-caption-label').hidden,false);assert.equal(el('translation-start').disabled,false);
  const text='1\n00:00:00,000 --> 00:00:01,000\nHello\n';el('translation-caption').files=[{size:text.length,text:async()=>text}];
  el('translation-start').click();await until(()=>posted);
  el('jai-reference').value='C:\\Voices\\reference.wav';el('jai-text').value='เสียงตัวอย่าง';el('jai-device').value='cpu';el('jai-nfe').value='16';el('jai-save').click();await until(()=>voicePosted);assert.equal(voicePosted.text,'เสียงตัวอย่าง');assert.equal(voicePosted.device,'cpu');assert.equal(voicePosted.nfe,16);
  assert.equal(posted.sourceId,source.id);assert.equal(posted.model,'local-model');assert.equal(posted.captionText,text);assert.equal(posted.output,'subtitles');assert.equal(posted.captionMode,'file');
});
