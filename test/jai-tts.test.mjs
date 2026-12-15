import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {JaiTTS} from '../src/jai-tts.mjs';
import {existsSync} from 'node:fs';
import {runTool} from '../src/engine.mjs';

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
  const request=JSON.parse(await readFile(path.join(directory,'jai-request.json'),'utf8'));assert.equal(request.resume,true);
  await jai.synthesize({cues:[{start:0,end:1,text:'สวัสดี'}],directory,signal});assert.equal(calls.length,2);
  await assert.rejects(jai.synthesize({cues:[{start:0,end:1,text:'สวัสดี'}],directory,signal,timingMode:'natural-v1'}),/ไม่สามารถใช้เสียงเดิม/);
  const naturalDirectory=path.join(appRoot,'natural');await mkdir(naturalDirectory);
  await jai.synthesize({cues:[{start:0,end:1,text:'สวัสดี'}],directory:naturalDirectory,signal,timingMode:'natural-v1'});
  assert.equal(JSON.parse(await readFile(path.join(naturalDirectory,'jai-request.json'),'utf8')).timing_mode,'natural-v1');
  await assert.rejects(jai.synthesize({cues:[{start:0,end:1,text:'คำแปลเปลี่ยน'}],directory,signal}),/ไม่สามารถใช้เสียงเดิม/);
  await writeFile(path.join(jai.data,'reference.wav'),'changed reference');
  await assert.rejects(jai.synthesize({cues:[{start:0,end:1,text:'สวัสดี'}],directory,signal}),/ไม่สามารถใช้เสียงเดิม/);assert.equal(calls.length,3);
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

test('CUDA memory failure falls back to CPU with the same resumable request',async t=>{
  const appRoot=await mkdtemp(path.join(os.tmpdir(),'anyvdo-jai-fallback-'));t.after(()=>rm(appRoot,{recursive:true,force:true}));
  const calls=[];const jai=new JaiTTS({appRoot,run:async(executable,args)=>{const request=JSON.parse(await readFile(args.at(-1),'utf8'));calls.push({executable,request});if(request.device==='cuda')throw new Error('CUDA out of memory');}});
  jai.status=()=>({ready:true});jai.settings=()=>({text:'reference',nfe:16,device:'auto'});
  const cuda=path.join(jai.root,'repo','.venv-tts-cuda','Scripts','python.exe');await mkdir(path.dirname(cuda),{recursive:true});await writeFile(cuda,'fixture');
  await writeFile(path.join(jai.root,'cuda-ready.json'),'{}');await writeFile(path.join(jai.root,'performance.json'),JSON.stringify({runtime:'cuda',cpuThreads:4}));
  await mkdir(jai.data,{recursive:true});await writeFile(path.join(jai.data,'reference.wav'),'fixture');const directory=path.join(appRoot,'work');await mkdir(directory);
  await jai.synthesize({cues:[{start:0,end:1,text:'สวัสดี'}],directory,signal:new AbortController().signal});
  assert.equal(calls.length,2);assert.equal(calls[0].executable,cuda);assert.equal(calls[1].executable,jai.python);assert.equal(calls[1].request.device,'cpu');assert.equal(calls[1].request.cpu_threads,4);assert.equal(calls[1].request.resume,true);
});

test('the private runner reuses a complete valid WAV without loading model assets',{skip:!existsSync(path.resolve('bin/jaitts/repo/.venv-tts/Scripts/python.exe'))},async t=>{
  const directory=await mkdtemp(path.join(os.tmpdir(),'anyvdo-jai-cached-'));t.after(()=>rm(directory,{recursive:true,force:true}));
  const clip=Buffer.alloc(46);clip.write('RIFF');clip.writeUInt32LE(38,4);clip.write('WAVEfmt ',8);clip.writeUInt32LE(16,16);clip.writeUInt16LE(1,20);clip.writeUInt16LE(1,22);clip.writeUInt32LE(24000,24);clip.writeUInt32LE(48000,28);clip.writeUInt16LE(2,32);clip.writeUInt16LE(16,34);clip.write('data',36);clip.writeUInt32LE(2,40);clip.writeInt16LE(1000,44);
  await writeFile(path.join(directory,'voice-00000.wav'),clip);const request=path.join(directory,'request.json');
  await writeFile(request,JSON.stringify({root:path.join(directory,'no-model-installed'),resume:true,cues:[{start:0,end:1,text:'test'}]}));
  const output=await runTool(path.resolve('bin/jaitts/repo/.venv-tts/Scripts/python.exe'),['-I','-S',path.resolve('scripts/jai_tts_runner.py'),request]);
  assert.equal(JSON.parse(output.trim()).reused,true);assert.deepEqual(await readFile(path.join(directory,'voice-00000.wav')),clip);
});
