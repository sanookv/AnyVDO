import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {mkdtemp,readFile,writeFile,mkdir,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {ThaiDubbing,wavHeader} from '../src/thai-dubbing.mjs';
import {runTool} from '../src/engine.mjs';
import {toSrt} from '../src/subtitles.mjs';

test('WAV header represents bounded stereo PCM frames',()=>{
  const header=wavHeader(48000);assert.equal(header.toString('ascii',0,4),'RIFF');assert.equal(header.readUInt32LE(40),192000);assert.equal(header.readUInt32LE(24),48000);assert.throws(()=>wavHeader(-1));assert.throws(()=>wavHeader(2**32));
});

test('native dubbing aligns synthetic speech, keeps original audio and adds Thai subtitle/audio tracks',{skip:!existsSync(path.resolve('bin/ffmpeg.exe')),timeout:60000},async t=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'anyvdo-dub-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const ffmpeg=path.resolve('bin/ffmpeg.exe'),ffprobe=path.resolve('bin/ffprobe.exe');const common=['-hide_banner','-loglevel','error','-y'];
  const source={file:path.join(dir,'source.mp4')};
  await runTool(ffmpeg,[...common,'-f','lavfi','-i','color=c=blue:s=320x180:r=24:d=3','-f','lavfi','-i','sine=frequency=220:duration=3','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac','-shortest',source.file]);
  const original=await readFile(source.file),work=path.join(dir,'work');await mkdir(work);
  const cues=[{start:0.5,end:1.5,text:'สวัสดี'},{start:2,end:2.5,text:'ขอบคุณ'}],subtitleFile=path.join(work,'thai.srt');await writeFile(subtitleFile,toSrt(cues));
  const dubber=new ThaiDubbing({appRoot:process.cwd(),run:async(executable,args,options)=>{
    if(executable===dubber.jai.python){
      const request=JSON.parse(await readFile(args.at(-1),'utf8')).cues;for(let index=0;index<request.length;index++)await runTool(ffmpeg,[...common,'-f','lavfi','-i',`sine=frequency=660:duration=${index?0.25:2}`,'-c:a','pcm_s16le',path.join(path.dirname(args.at(-1)),`voice-${String(index).padStart(5,'0')}.wav`)]);return '';
    }
    return runTool(executable,args,options);
  }});dubber.jai.status=()=>({ready:true});dubber.jai.settings=()=>({text:'fixture reference',device:'cpu',nfe:16});
  const result=await dubber.create({source,info:{duration:3,hasAudio:true},cues,work,base:'synthetic-dubbing-test',subtitleFile,signal:new AbortController().signal});
  const wav=await readFile(result.voiceFile);assert.equal(wav.length,44+3*48000*4);
  function peak(time){let value=0;const offset=44+Math.round(time*48000)*4;for(let i=offset;i<Math.min(offset+2400,wav.length-1);i+=2)value=Math.max(value,Math.abs(wav.readInt16LE(i)));return value;}
  assert.equal(peak(0.1),0);assert.ok(peak(0.8)>100);assert.equal(peak(1.8),0);assert.ok(peak(2.1)>100);assert.equal(peak(2.9),0);
  const probe=JSON.parse(await runTool(ffprobe,['-v','error','-show_streams','-show_format','-of','json',result.dubbedVideo]));
  const audio=probe.streams.filter(s=>s.codec_type==='audio');assert.equal(audio.length,2);assert.equal(audio[0].tags.language,'tha');assert.equal(audio[1].tags.language,'eng');assert.equal(probe.streams.find(s=>s.codec_type==='subtitle').tags.language,'tha');assert.ok(Math.abs(Number(probe.format.duration)-3)<0.1);
  assert.deepEqual(await readFile(source.file),original);
});
