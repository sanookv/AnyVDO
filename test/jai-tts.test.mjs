import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {JaiTTS} from '../src/jai-tts.mjs';

test('JaiTTS requires installed assets and reference, then sends one local batch with Unicode text',async t=>{
  const appRoot=await mkdtemp(path.join(os.tmpdir(),'anyvdo-jai-'));t.after(()=>rm(appRoot,{recursive:true,force:true}));
  const calls=[];const jai=new JaiTTS({appRoot,run:async(executable,args,options)=>{
    calls.push({executable,args});const request=JSON.parse(await readFile(args.at(-1),'utf8'));
    assert.equal(request.text,'เสียงตัวอย่าง');assert.equal(request.cues[0].text,'สวัสดี');assert.equal(request.device,'cpu');assert.equal(request.nfe,16);
    assert.equal(request.reference,path.join(appRoot,'data','jaitts','reference.wav'));
    assert.equal(options.signal,signal);options.onLine('{"completed":1,"total":1}');
  }});
  assert.equal(jai.status().ready,false);
  const directory=path.join(appRoot,'work');await mkdir(directory);const signal=new AbortController().signal;
  await assert.rejects(jai.synthesize({cues:[],directory,signal}),/Setup-JaiTTS/);assert.equal(calls.length,0);
  for(const relative of ['repo/.venv-tts/Scripts/python.exe','repo/flowtts/inference.py','models/model.pt','models/vocab.txt','models/vocos/config.yaml','models/vocos/pytorch_model.bin','ready.json']){const file=path.join(jai.root,relative);await mkdir(path.dirname(file),{recursive:true});await writeFile(file,'fixture');}
  assert.equal(jai.status().installed,true);assert.equal(jai.status().ready,false);
  await mkdir(jai.data,{recursive:true});await writeFile(path.join(jai.data,'reference.wav'),'fixture');await writeFile(path.join(jai.data,'voice.json'),JSON.stringify({text:'เสียงตัวอย่าง',nfe:16,device:'cpu'}));
  assert.equal(jai.status().ready,true);let progress;
  await jai.synthesize({cues:[{start:0,end:1,text:'สวัสดี'}],directory,signal,onProgress:p=>progress=p});
  assert.equal(calls.length,1);assert.equal(calls[0].executable,jai.python);assert.equal(progress.percent,55);
});

test('reference validation rejects remote paths, missing transcript and overlong audio',async t=>{
  const appRoot=await mkdtemp(path.join(os.tmpdir(),'anyvdo-jai-validation-'));t.after(()=>rm(appRoot,{recursive:true,force:true}));
  let called=0;const jai=new JaiTTS({appRoot,run:async()=>{called++;return JSON.stringify({format:{duration:'15'}});}});
  await assert.rejects(jai.configure({referencePath:'https://example.com/a.wav',text:'test'}));
  await assert.rejects(jai.configure({referencePath:'\\\\server\\a.wav',text:'test'}));
  await assert.rejects(jai.configure({referencePath:path.join(appRoot,'a.wav'),text:''}));
  assert.equal(called,0);
  await assert.rejects(jai.configure({referencePath:path.join(appRoot,'a.wav'),text:'test'}),/3–12/);assert.equal(called,1);
});

test('installed libraries do not enable dubbing while gated model files are unavailable',async t=>{
  const appRoot=await mkdtemp(path.join(os.tmpdir(),'anyvdo-jai-access-'));t.after(()=>rm(appRoot,{recursive:true,force:true}));
  const jai=new JaiTTS({appRoot});
  await mkdir(path.dirname(jai.python),{recursive:true});await writeFile(jai.python,'fixture');
  await mkdir(path.join(jai.root,'repo','.venv-tts','Lib','site-packages','torch'),{recursive:true});
  await writeFile(path.join(jai.root,'setup-state.json'),JSON.stringify({phase:'access_required'}));
  const status=jai.status();assert.equal(status.runtime,true);assert.equal(status.accessRequired,true);
  assert.equal(status.model,'JTS-AI/OpenJaiTTS-v1.0');assert.equal(status.installed,false);assert.equal(status.ready,false);
  assert.equal(JSON.stringify(status).includes(appRoot),false);
});
