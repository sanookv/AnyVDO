// Explicit real-model test. Uses an upstream demo reference and invented text;
// never reads or changes the user's configured voice or download history.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { ThaiDubbing } from '../src/thai-dubbing.mjs';
import { runTool } from '../src/engine.mjs';
import { toSrt } from '../src/subtitles.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const device=process.argv.includes('--cuda')?'cuda':'cpu';
await mkdir(path.join(root,'tmp'),{recursive:true});
const directory=await mkdtemp(path.join(root,'tmp','jai-smoke-'));
const work=path.join(directory,'work');await mkdir(work);
const dubber=new ThaiDubbing({appRoot:root});
if(!dubber.jai.status().installed)throw new Error('Complete the offline model load before this test.');
// Isolate reference storage from the actual data/jaitts user settings.
dubber.jai.data=path.join(directory,'test-reference');
await dubber.jai.configure({
  referencePath:path.join(root,'bin','jaitts','repo','flowtts','infer','examples','basic','basic_ref_en.wav'),
  text:'Some call me nature, others call me mother nature.',nfe:16,device
});
const source={file:path.join(directory,'source.mp4')};
const ffmpeg=path.join(root,'bin','ffmpeg.exe');
await runTool(ffmpeg,['-hide_banner','-loglevel','error','-nostdin','-n','-f','lavfi','-i','color=c=blue:s=480x270:r=24:d=18','-f','lavfi','-i','sine=frequency=220:duration=18','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac','-shortest',source.file]);
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const original=hash(await readFile(source.file));
const cues=[{start:1,end:16,text:'สวัสดีครับ ยินดีต้อนรับ'}];
const subtitleFile=path.join(directory,'thai.srt');await writeFile(subtitleFile,toSrt(cues));
const started=Date.now();
let actualDevice;
const result=await dubber.create({source,info:{duration:18,hasAudio:true},cues,work,base:'thai-test',subtitleFile,signal:new AbortController().signal,onProgress:p=>{if(p.device)actualDevice=p.device;console.log(JSON.stringify(p));}});
if(device==='cuda')assert.equal(actualDevice,'cuda','CUDA smoke test must not silently fall back to CPU');
const audio=await readFile(result.voiceFile);assert.equal(audio.length,44+18*48000*4);
let peak=0;for(let i=44;i<audio.length-1;i+=2)peak=Math.max(peak,Math.abs(audio.readInt16LE(i)));assert.ok(peak>100,'Speech must not be silent');
const probe=JSON.parse(await runTool(path.join(root,'bin','ffprobe.exe'),['-v','error','-show_streams','-show_format','-of','json',result.dubbedVideo]));
const tracks=probe.streams.filter(s=>s.codec_type==='audio');assert.equal(tracks.length,2);assert.equal(tracks[0].tags.language,'tha');assert.equal(tracks[1].tags.language,'eng');assert.equal(probe.streams.find(s=>s.codec_type==='subtitle').tags.language,'tha');assert.equal(hash(await readFile(source.file)),original);
const report={success:true,device:actualDevice||device,seconds:Math.round((Date.now()-started)/1000),reference:'bundled upstream demo; isolated from user settings',text:cues[0].text,peak,tracks:tracks.map(t=>t.tags.language),...result};
await writeFile(path.join(directory,'report.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify(report));
