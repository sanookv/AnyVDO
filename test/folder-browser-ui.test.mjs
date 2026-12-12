import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

class Element extends EventTarget {
  constructor(){super();this.children=[];this.value='';this.open=false;this.returnValue='';this.disabled=false;this.textContent='';}
  append(...nodes){this.children.push(...nodes);}
  replaceChildren(...nodes){this.children=[...nodes];}
  setAttribute(name,value){this[name]=value;}
  removeAttribute(name){delete this[name];}
  getAttribute(name){return this[name]??null;}
  showModal(){this.open=true;}
  close(value=''){this.returnValue=value;this.open=false;this.dispatchEvent(new Event('close'));}
  click(){this.dispatchEvent(new Event('click'));}
  pause(){} load(){}
}
async function until(check){for(let n=0;n<100;n++){if(check())return;await new Promise(resolve=>setTimeout(resolve,5));}throw new Error('UI did not update');}

test('click opens in-page folder chooser immediately; confirm, cancel and errors are visible',async t=>{
  const html=await readFile('public/index.html','utf8'),script=await readFile('public/editor.js','utf8');
  const elements=new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(match=>[match[1],new Element()]));
  const document=new EventTarget();document.getElementById=id=>elements.get(id)||null;document.createElement=()=>new Element();
  const timers=[];let fail=false;
  const fetch=async(route,options={})=>{
    if(route==='/api/session')return {ok:true,json:async()=>({token:'test',defaultDirectory:'C:\\Videos',capabilities:{ffmpeg:true}})};
    if(route==='/api/editor')return {ok:true,json:async()=>({sources:[],exports:[],draft:null})};
    if(route==='/api/editor/directories'){
      if(fail)return {ok:false,json:async()=>({error:'Access denied'})};
      const {directory}=JSON.parse(options.body);
      return {ok:true,json:async()=>({directory,parent:'C:\\',roots:['C:\\'],folders:[{name:'My clips',path:'C:\\Videos\\My clips'}]})};
    }
    if(route==='/api/editor/draft')return {ok:true,json:async()=>({ok:true})};
    throw new Error(`Unexpected UI request: ${route}`);
  };
  t.after(()=>timers.forEach(clearTimeout));
  vm.runInNewContext(script,{document,fetch,structuredClone,console,setInterval:()=>0,setTimeout:(fn,ms)=>{const timer=setTimeout(fn,ms);timers.push(timer);return timer;},clearTimeout});
  const get=id=>elements.get(id);
  await until(()=>get('editor-directory').value!=='' );
  get('editor-choose-directory').click();assert.equal(get('folder-browser').open,true);
  await until(()=>!get('folder-browser-select').disabled);
  get('folder-browser-folders').children[0].click();
  await until(()=>get('folder-browser-path').value==='C:\\Videos\\My clips');
  get('folder-browser-select').click();assert.equal(get('folder-browser').open,false);assert.equal(get('editor-directory').value,'C:\\Videos\\My clips');
  get('editor-choose-directory').click();await until(()=>!get('folder-browser-select').disabled);
  get('folder-browser-roots').children[0].click();await until(()=>get('folder-browser-path').value==='C:\\');
  get('folder-browser-cancel').click();assert.equal(get('editor-directory').value,'C:\\Videos\\My clips');
  fail=true;get('editor-choose-directory').click();await until(()=>get('folder-browser-message').textContent.includes('Access denied'));
  assert.equal(get('folder-browser').open,true);assert.equal(get('folder-browser-select').disabled,true);
});
