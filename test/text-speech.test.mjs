import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {VideoTranslations} from '../src/translations.mjs';
import {ThaiDubbing} from '../src/thai-dubbing.mjs';
import {runTool} from '../src/engine.mjs';
import {createApp} from '../server.mjs';

async function until(check){for(let i=0;i<300;i++){if(check())return;await new Promise(r=>setTimeout(r,10));}throw new Error('Speech timed out');}
test('text speech uses the shared queue without video, Whisper or Ollama; validates input and cancels',async t=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'anyvdo-text-'));
  const service=new VideoTranslations({appRoot:root,getDownloads:()=>[],getInfo:()=>{throw new Error('No video');},translator:{models:()=>{throw new Error('No Ollama');}},dubber:{ready:()=>true,createFromText:async({text,directory,base,onProgress})=>{
    assert.equal(text,'สวัสดีครับ');onProgress({phase:'สร้างเสียง',percent:90});const voiceFile=path.join(directory,base+'.wav');await writeFile(voiceFile,'voice');return {voiceFile};
  }}});
  t.after(async()=>{await service.close();await rm(root,{recursive:true,force:true});});
  for(const text of ['', '  ', 'ก'.repeat(5001),null,'a\0b'])await assert.rejects(service.createTextSpeech({text}));
  const job=await service.createTextSpeech({text:' สวัสดีครับ '});await until(()=>!service.active);
  assert.equal(job.status,'completed',job.error);assert.equal(job.output,'text-speech');assert.equal(service.file(job.id,'audio'),job.voiceFile);assert.throws(()=>service.file(job.id,'srt'));
  assert.equal(await readFile(job.voiceFile,'utf8'),'voice');assert.equal(path.dirname(job.voiceFile),path.join(root,'downloads','voices'));
  service.dubber.createFromText=async({signal})=>new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(new Error('aborted')),{once:true}));
  const cancelled=await service.createTextSpeech({text:'ยกเลิก'});await until(()=>service.active);await new Promise(r=>setTimeout(r,30));service.cancel(cancelled.id);await until(()=>!service.active);
  assert.equal(cancelled.status,'cancelled');assert.equal(cancelled.voiceFile,undefined);
});

test('typed speech concatenates all generated clips into playable WAV without tempo changes',async t=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'anyvdo-text-native-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const dubber=new ThaiDubbing({appRoot:path.resolve('.')});dubber.ready=()=>true;
  let count=0;const text='สวัสดีครับ '.repeat(45)+'จบแล้วครับ';
  dubber.jai.synthesize=async({cues,directory,timingMode})=>{
    assert.equal(timingMode,'natural-v1');assert.equal(cues.map(c=>c.text).join('').replace(/\s/g,''),text.replace(/\s/g,''));assert.ok(cues.length>1);
    count=cues.length;
    for(const [i,cue]of cues.entries()){
      assert.ok(cue.text.length<=180);
      await runTool(path.resolve('bin/ffmpeg.exe'),['-hide_banner','-loglevel','error','-nostdin','-y','-f','lavfi','-i','sine=frequency=440:duration=0.1','-ar','24000','-c:a','pcm_s16le',path.join(directory,`voice-${String(i).padStart(5,'0')}.wav`)]);
    }
  };
  const work=path.join(root,'work');await mkdir(work);
  const result=await dubber.createFromText({text,work,directory:root,base:'speech',signal:new AbortController().signal});
  const probe=JSON.parse(await runTool(path.resolve('bin/ffprobe.exe'),['-v','error','-show_entries','format=duration:stream=codec_name','-of','json',result.voiceFile]));
  assert.equal(probe.streams[0].codec_name,'pcm_s16le');assert.ok(Math.abs(Number(probe.format.duration)-count*0.1)<0.01);
  await assert.rejects(dubber.createFromText({text,work,directory:root,base:'speech',signal:new AbortController().signal}),/exist/i);
});

test('text speech API requires CSRF and protects generated audio',async t=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'anyvdo-text-api-'));
  const app=await createApp({appRoot:root,dubber:{ready:()=>true,createFromText:async({directory,base})=>{const voiceFile=path.join(directory,base+'.wav');await writeFile(voiceFile,'fixture');return {voiceFile};}}});
  await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
  t.after(async()=>{await app.translations.close();await app.editor.close();await app.queue.close();app.server.closeAllConnections();await new Promise(r=>app.server.close(r));await rm(root,{recursive:true,force:true});});
  const base=`http://127.0.0.1:${app.server.address().port}`,session=await(await fetch(base+'/api/session')).json();
  const post=(token,text)=>fetch(base+'/api/translations/text-speech',{method:'POST',headers:{'Content-Type':'application/json','X-AnyVDO-Token':token},body:JSON.stringify({text})});
  assert.equal((await post('bad','สวัสดี')).status,403);assert.equal((await post(session.token,'')).status,400);
  const response=await post(session.token,'สวัสดี');assert.equal(response.status,201);const job=await response.json();await until(()=>!app.translations.active);
  assert.equal((await fetch(`${base}/api/translations/${job.id}/audio`)).status,403);
  assert.equal((await fetch(`${base}/api/translations/${job.id}/audio?token=${session.token}`)).status,200);
});
