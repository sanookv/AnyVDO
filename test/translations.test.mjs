import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,mkdir,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {VideoTranslations} from '../src/translations.mjs';
import {parseSubtitles} from '../src/subtitles.mjs';

const captions='1\n00:00:00,500 --> 00:00:01,500\nHello\n\n2\n00:00:02,000 --> 00:00:03,000\nThank you\n';
async function until(check){for(let i=0;i<300;i++){if(check())return;await new Promise(r=>setTimeout(r,10));}throw new Error('Translation job timed out');}
async function fixture(t,overrides={}){
  const root=await mkdtemp(path.join(os.tmpdir(),'anyvdo-translate-'));
  const source={id:'12345678-1234-1234-1234-123456789abc',title:'Test source',status:'completed',url:'https://youtu.be/abcdefghijk',file:path.join(root,'source.mp4')};await writeFile(source.file,'original');
  const translator={models:async()=>[{name:'local-test',size:100000000}],translate:async batch=>batch.map(c=>({id:c.id,text:c.id===0?'สวัสดี':'ขอบคุณ'}))};
  const dubber={ready:()=>true,create:async({cues,base})=>{assert.equal(cues[0].text,'สวัสดี');const voiceFile=path.join(root,base+'.wav'),dubbedVideo=path.join(root,base+'.mp4');await writeFile(voiceFile,'voice');await writeFile(dubbedVideo,'dubbed');return {voiceFile,dubbedVideo};}};
  const service=new VideoTranslations({appRoot:root,getDownloads:()=>[source],getInfo:async()=>({duration:4,hasAudio:true}),translator,dubber,...overrides});
  t.after(async()=>{await service.close();await rm(root,{recursive:true,force:true});});return {root,source,service};
}

test('translation queue publishes SRT/VTT and dubbing files, preserves time and original, and recovers history',async t=>{
  const {root,source,service}=await fixture(t);
  const job=await service.add({sourceId:source.id,model:'local-test',captionMode:'file',captionText:captions,output:'both'});
  await until(()=>!service.active&&['failed','completed'].includes(job.status));assert.equal(job.status,'completed',job.error);
  const translated=parseSubtitles(await readFile(job.thaiFile,'utf8'));assert.equal(translated[0].start,0.5);assert.equal(translated[0].end,1.5);assert.equal(translated[0].text,'สวัสดี');
  assert.ok((await readFile(job.vttFile,'utf8')).startsWith('WEBVTT'));assert.equal(await readFile(source.file,'utf8'),'original');assert.equal(service.file(job.id,'srt'),job.thaiFile);
  assert.equal((await service.result(job.id)).thai.length,2);assert.throws(()=>service.file('../escape','srt'));
  const restored=new VideoTranslations({appRoot:root,getDownloads:()=>[source],getInfo:async()=>({duration:4})});await restored.load();assert.equal(restored.jobs[0].status,'completed');
});

test('cancel aborts a running local translation and does not report success',async t=>{
  const {source,service}=await fixture(t,{translator:{models:async()=>[{name:'local-test'}],translate:async(batch,model,signal)=>new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(new Error('aborted')),{once:true}))}});
  const job=await service.add({sourceId:source.id,model:'local-test',captionMode:'file',captionText:captions,output:'subtitles'});
  await until(()=>job.phase.startsWith('แปลอังกฤษ'));service.cancel(job.id);await until(()=>!service.active);assert.equal(job.status,'cancelled');assert.equal(job.thaiFile,undefined);
});

test('auto mode falls back to local speech recognition and validates source and output',async t=>{
  const {source,service}=await fixture(t);service.englishCaptions=async()=>{throw new Error('no captions');};service.transcribe=async()=>parseSubtitles(captions);
  const job=await service.add({sourceId:source.id,model:'local-test',captionMode:'auto',output:'subtitles'});await until(()=>!service.active);assert.equal(job.status,'completed',job.error);assert.equal(job.captionSource,'speech');
  await assert.rejects(service.add({sourceId:source.id,model:'cloud',captionMode:'file',captionText:captions,output:'subtitles'}));
  await assert.rejects(service.add({sourceId:'not-a-source',model:'local-test',captionMode:'speech',output:'both'}));
});

test('caption retrieval uses English subtitles only and local transcription uses English Whisper without upload',async t=>{
  let calls=[];
  const {root,source,service}=await fixture(t,{run:async(executable,args)=>{
    calls.push({executable,args});
    if(args.includes('--dump-single-json'))return JSON.stringify({subtitles:{'en-US':[{}]},automatic_captions:{en:[{}]}});
    if(args.includes('--write-subs')){const file=args[args.indexOf('-o')+1].replace('.%(ext)s','.en-US.json3');await writeFile(file,JSON.stringify({events:[{tStartMs:0,dDurationMs:1000,segs:[{utf8:'Hello'}]}]}));}
    if(args.includes('-osrt'))await writeFile(args[args.indexOf('-of')+1]+'.srt',captions);
    return '';
  }});
  const work=path.join(root,'fixture');await mkdir(work);const signal=new AbortController().signal;
  assert.equal((await service.englishCaptions(source,work,signal))[0].text,'Hello');assert.ok(calls[1].args.includes('^en-US$'));
  await mkdir(path.join(root,'bin','whisper'),{recursive:true});await writeFile(path.join(root,'bin','whisper','whisper-cli.exe'),'fixture');await writeFile(path.join(root,'bin','whisper','ggml-base.en.bin'),'fixture');
  assert.equal((await service.transcribe(source,work,signal)).length,2);const whisper=calls.at(-1);assert.ok(whisper.args.includes('-l'));assert.ok(!whisper.args.includes('-tr'));assert.ok(!whisper.args.some(a=>a.startsWith('http')));
});
