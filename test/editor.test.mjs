import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, writeFile, rm, readdir } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { Readable } from 'node:stream';
import { VideoEditor, tempoFilters } from '../src/editor.mjs';
import { sendVideo } from '../src/media-response.mjs';
import { runTool } from '../src/engine.mjs';

const bin=path.resolve('bin'), ffmpeg=path.join(bin,'ffmpeg.exe'),ffprobe=path.join(bin,'ffprobe.exe');
async function until(predicate){for(let i=0;i<600;i++){if(predicate())return;await new Promise(r=>setTimeout(r,50));}throw new Error('Timed out waiting for render');}

test('speed filters cover 0.25x to 4x without exceeding per-filter bounds',()=>{
  assert.equal(tempoFilters(0.25),'atempo=0.5,atempo=0.5');
  assert.equal(tempoFilters(4),'atempo=2,atempo=2');
  assert.equal(tempoFilters(1.5),'atempo=1.5');
});

test('video ranges support seeking and reject invalid ranges',async t=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'anyvdo-range-'));const file=path.join(dir,'preview.mp4');await writeFile(file,'0123456789');
  const server=http.createServer((req,res)=>sendVideo(req,res,file).catch(()=>{res.writeHead(500);res.end();}));
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true});});
  const url=`http://127.0.0.1:${server.address().port}`;
  const range=await fetch(url,{headers:{Range:'bytes=2-5'}});assert.equal(range.status,206);assert.equal(range.headers.get('content-range'),'bytes 2-5/10');assert.equal(await range.text(),'2345');
  assert.equal(await (await fetch(url,{headers:{Range:'bytes=-3'}})).text(),'789');
  assert.equal((await fetch(url,{headers:{Range:'bytes=100-200'}})).status,416);
  assert.equal((await fetch(url,{headers:{Range:'bytes=0-1,3-4'}})).status,416);
  const head=await fetch(url,{method:'HEAD'});assert.equal(head.headers.get('content-length'),'10');assert.equal(await head.text(),'');
});

test('native editor imports, previews, trims, retimes, joins mixed clips and preserves originals', {skip:!existsSync(ffmpeg),timeout:90000},async t=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'anyvdo-edit-'));
  const sourceA=path.join(dir,'silent source.mp4'),sourceB=path.join(dir,'audio source.mp4');
  const common=['-hide_banner','-loglevel','error','-y'];
  await runTool(ffmpeg,[...common,'-f','lavfi','-i','color=c=red:s=320x180:r=24:d=2','-c:v','libx264','-pix_fmt','yuv420p',sourceA]);
  await runTool(ffmpeg,[...common,'-f','lavfi','-i','color=c=green:s=240x320:r=25:d=2','-f','lavfi','-i','sine=frequency=440:duration=2','-c:v','libx264','-c:a','aac','-shortest',sourceB]);
  const before=await readFile(sourceA);
  const sources=[{id:'12345678-1234-1234-1234-123456789abc',title:'Silent',status:'completed',file:sourceA},{id:'22345678-1234-1234-1234-123456789abc',title:'Audio',status:'completed',file:sourceB}];
  const editor=new VideoEditor({appRoot:dir,getDownloads:()=>sources});editor.ffmpeg=ffmpeg;editor.ffprobe=ffprobe;
  t.after(async()=>{await editor.close();await rm(dir,{recursive:true,force:true});});
  assert.equal((await editor.inspect(sources[0].id)).hasAudio,false);
  assert.equal((await editor.inspect(sources[1].id)).hasAudio,true);
  const imported=await editor.importClip(Readable.from(await readFile(sourceA)),'local clip.mp4');assert.ok(editor.sources().some(s=>s.id===imported.id));
  await assert.rejects(editor.importClip(Readable.from('bad'),'malicious.exe'));
  await editor.preparePreview(sources[0].id);await editor.previewTail;
  assert.equal((await editor.previewStatus(sources[0].id)).status,'ready');
  assert.ok(existsSync(await editor.previewFile(sources[0].id)));
  const clips=[{sourceId:sources[0].id,start:0.2,end:1.2,speed:2,volume:1,muted:false},{sourceId:sources[1].id,start:0.3,end:1.3,speed:0.5,volume:1,muted:true}];
  const settings={clips,ratio:'9:16',resolution:720,fit:'contain',directory:path.join(dir,'chosen export folder'),fileName:'คลิปทดสอบ.mp4'};
  await assert.rejects(editor.validate({...settings,clips:[{...clips[0],speed:0}]}));
  await assert.rejects(editor.validate({...settings,clips:[{...clips[0],end:99}]}));
  await assert.rejects(editor.validate({...settings,directory:'../escape'}));
  await assert.rejects(editor.validate({...settings,ratio:'--exec'}));
  const cancelled=await editor.add(settings);editor.cancel(cancelled.id);await until(()=>!editor.active);
  assert.equal(cancelled.status,'cancelled');assert.equal((await readdir(settings.directory)).filter(x=>x.includes(cancelled.id)).length,0);
  const job=await editor.add(settings);await until(()=>['completed','failed'].includes(job.status)&&!editor.active);
  assert.equal(job.status,'completed',job.error);
  assert.equal(path.basename(job.file),'คลิปทดสอบ.mp4');assert.equal(path.dirname(job.file),settings.directory);
  const output=JSON.parse(await runTool(ffprobe,['-v','error','-show_streams','-show_format','-of','json',job.file]));
  const v=output.streams.find(s=>s.codec_type==='video'),a=output.streams.find(s=>s.codec_type==='audio');
  assert.equal(v.width,720);assert.equal(v.height,1280);assert.equal(v.codec_name,'h264');assert.equal(a.codec_name,'aac');
  assert.ok(Math.abs(Number(output.format.duration)-2.5)<0.25,output.format.duration);
  const pcm=path.join(dir,'silence.raw');await runTool(ffmpeg,[...common,'-i',job.file,'-map','0:a:0','-f','s16le','-c:a','pcm_s16le',pcm]);
  const audio=await readFile(pcm);let peak=0;for(let i=0;i+1<audio.length;i+=2)peak=Math.max(peak,Math.abs(audio.readInt16LE(i)));assert.ok(peak<8,`Muted output peak: ${peak}`);
  const audible=await editor.add({...settings,ratio:'1:1',fit:'cover',clips:[{...clips[1],speed:1.5,muted:false,volume:0.5}]});
  await until(()=>['completed','failed'].includes(audible.status)&&!editor.active);assert.equal(audible.status,'completed',audible.error);
  assert.equal(path.basename(audible.file),'คลิปทดสอบ (1).mp4');
  const square=JSON.parse(await runTool(ffprobe,['-v','error','-show_streams','-of','json',audible.file]));assert.equal(square.streams.find(s=>s.codec_type==='video').width,720);assert.equal(square.streams.find(s=>s.codec_type==='video').height,720);
  await runTool(ffmpeg,[...common,'-i',audible.file,'-map','0:a:0','-f','s16le','-c:a','pcm_s16le',pcm]);
  const sound=await readFile(pcm);let audiblePeak=0;for(let i=0;i+1<sound.length;i+=2)audiblePeak=Math.max(audiblePeak,Math.abs(sound.readInt16LE(i)));assert.ok(audiblePeak>100&&audiblePeak<6000,`Audio volume peak: ${audiblePeak}`);
  assert.deepEqual(await readFile(sourceA),before);
  editor.draft=await editor.validate(settings);await editor.save();
  const restored=new VideoEditor({appRoot:dir,getDownloads:()=>sources});await restored.load();assert.equal(restored.draft.clips.length,2);assert.equal(restored.draft.fileName,'คลิปทดสอบ.mp4');assert.equal(restored.draft.directory,settings.directory);assert.ok(restored.exports.some(j=>j.status==='completed'));
});
