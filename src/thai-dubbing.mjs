import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile, open, unlink, rm, copyFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runTool } from './engine.mjs';
import { tempoFilters } from './editor.mjs';
import { JaiTTS } from './jai-tts.mjs';

const runner=fileURLToPath(new URL('../scripts/tts_runner.py',import.meta.url));
const rate=48000,channels=2,bytesPerFrame=4;
export function dubbingGroups(cues){
  const groups=[];
  for(const cue of cues){
    const previous=groups.at(-1);
    if(previous&&cue.start-previous.end<=0.8&&cue.end-previous.start<=16){previous.end=cue.end;previous.text+=' '+cue.text;}
    else groups.push({start:cue.start,end:cue.end,text:cue.text});
  }
  return groups;
}
export function wavHeader(frames){
  const size=frames*bytesPerFrame;if(!Number.isSafeInteger(frames)||frames<0||size>0xffffffff-36)throw new Error('เสียงพากย์ยาวเกินไป');
  const header=Buffer.alloc(44);header.write('RIFF',0);header.writeUInt32LE(size+36,4);header.write('WAVEfmt ',8);header.writeUInt32LE(16,16);header.writeUInt16LE(1,20);header.writeUInt16LE(channels,22);header.writeUInt32LE(rate,24);header.writeUInt32LE(rate*bytesPerFrame,28);header.writeUInt16LE(bytesPerFrame,32);header.writeUInt16LE(16,34);header.write('data',36);header.writeUInt32LE(size,40);return header;
}
async function writeAll(handle,bytes){let offset=0;while(offset<bytes.length){const result=await handle.write(bytes,offset,bytes.length-offset);if(!result.bytesWritten)throw new Error('เขียนไฟล์เสียงไม่ได้');offset+=result.bytesWritten;}}
async function silence(handle,frames){const zero=Buffer.alloc(65536);let remaining=frames*bytesPerFrame;while(remaining){const count=Math.min(remaining,zero.length);await writeAll(handle,zero.subarray(0,count));remaining-=count;}}

export class ThaiDubbing {
  constructor({appRoot,run=runTool,engine='jaitts',keepVoiceClips=false}){this.engine=engine;this.keepVoiceClips=keepVoiceClips;this.jai=new JaiTTS({appRoot,run});this.bin=path.join(appRoot,'bin');this.run=run;this.python=path.join(this.bin,'tts','python','python.exe');this.model=path.join(this.bin,'tts','th_TH-tsync2-medium.onnx');}
  ready(){return this.engine==='jaitts'?this.jai.status().ready:existsSync(this.python)&&existsSync(this.model)&&existsSync(path.join(this.bin,'tts','ready.json'));}
  async createFromText({text,work,directory,base,signal,onProgress=()=>{}}){
    if(this.engine!=='jaitts'||!this.ready())throw new Error('JaiTTS ยังไม่พร้อมสร้างเสียง');
    // Keep each inference short, preferring sentence/word boundaries.
    const chunks=[];
    for(const paragraph of text.split(/\n+/u)){
      let remaining=Array.from(paragraph.trim());
      while(remaining.length){
        let end=Math.min(180,remaining.length);
        if(end<remaining.length){
          for(let i=end-1;i>=90;i--)if(/[\s.!?。]/u.test(remaining[i])){end=i+1;break;}
        }
        chunks.push(remaining.slice(0,end).join(''));remaining=remaining.slice(end);
      }
    }
    const cues=chunks.map(text=>({start:0,end:120,text:text.trim()})).filter(cue=>cue.text);
    if(!cues.length)throw new Error('กรุณาพิมพ์ข้อความที่ต้องการสร้างเสียง');
    const voiceDirectory=path.join(work,'voice');await mkdir(voiceDirectory,{recursive:true});
    const voiceFile=path.join(directory,base+'.wav');let published=false;
    try{
      await this.jai.synthesize({cues,directory:voiceDirectory,signal,timingMode:'natural-v1',onProgress:p=>onProgress({...p,percent:p.percent/55*90})});
      if(signal?.aborted)throw new Error('ยกเลิกแล้ว');
      const list=path.join(voiceDirectory,'concat.txt');
      await writeFile(list,cues.map((_,i)=>`file 'voice-${String(i).padStart(5,'0')}.wav'`).join('\n'));
      onProgress({phase:'บันทึกเสียงพากย์ไทย WAV',percent:95});
      const temporary=path.join(work,'speech.wav');
      await this.run(path.join(this.bin,'ffmpeg.exe'),['-hide_banner','-loglevel','error','-nostdin','-y','-f','concat','-safe','1','-i',list,'-c:a','pcm_s16le',temporary],{signal,timeout:0});
      if(signal?.aborted)throw new Error('ยกเลิกแล้ว');
      await copyFile(temporary,voiceFile,constants.COPYFILE_EXCL);published=true;
      if(signal?.aborted)throw new Error('ยกเลิกแล้ว');
      return {voiceFile};
    }catch(error){if(published)await unlink(voiceFile).catch(()=>{});throw error;}
    finally{await unlink(path.join(work,'speech.wav')).catch(()=>{});if(published&&!signal?.aborted&&!this.keepVoiceClips)await rm(voiceDirectory,{recursive:true,force:true});}
  }
  async create({source,info,cues,work,base,subtitleFile,signal,onProgress=()=>{}}){
    if(!this.ready())throw new Error('JaiTTS ยังไม่พร้อม: รัน Setup-JaiTTS.cmd และบันทึกเสียงตัวอย่าง');
    if(cues.some(c=>c.end-c.start>120))throw new Error('คำบรรยายสำหรับพากย์แต่ละช่วงต้องไม่เกิน 120 วินาที');
    const speechCues=dubbingGroups(cues);
    const voiceDirectory=path.join(work,'voice');await mkdir(voiceDirectory,{recursive:true});
    const request=path.join(voiceDirectory,'request.json');await writeFile(request,JSON.stringify(cues));
    const voiceFile=path.join(path.dirname(source.file),base+'.th.wav'),dubbedVideo=path.join(path.dirname(source.file),base+'.th.mp4');
    const partialVideo=path.join(work,'dubbed.mp4');
    let voiceCreated=false,videoCreated=false,success=false;const alignment=[];
    try{
      if(this.engine==='jaitts')await this.jai.synthesize({cues:speechCues,directory:voiceDirectory,signal,onProgress});
      else await this.run(this.python,[runner,this.model,request],{signal,timeout:0,onLine:line=>{try{const p=JSON.parse(line);if(p.completed)onProgress({phase:`สร้างเสียงไทย ${p.completed}/${p.total}`,percent:p.completed/p.total*55});}catch{}}});
      const totalFrames=Math.ceil(info.duration*rate);const handle=await open(voiceFile,'wx');voiceCreated=true;
      try{
        await writeAll(handle,wavHeader(totalFrames));let cursor=0;
        for(const [index,cue]of (this.engine==='jaitts'?speechCues:cues).entries()){
          if(signal.aborted)throw new Error('ยกเลิกแล้ว');
          const start=Math.max(cursor,Math.round(cue.start*rate)),end=Math.min(totalFrames,Math.round(cue.end*rate)),frames=end-start;
          if(frames<=0)continue;
          await silence(handle,start-cursor);
          const rawVoice=path.join(voiceDirectory,`voice-${String(index).padStart(5,'0')}.wav`);
          const probe=JSON.parse(await this.run(path.join(this.bin,'ffprobe.exe'),['-v','error','-show_entries','format=duration','-of','json',rawVoice],{signal,timeout:15000}));
          const duration=Number(probe.format?.duration);if(!Number.isFinite(duration)||duration<=0)throw new Error('ตัวสร้างเสียงส่งไฟล์เสียงว่างกลับมา');
          const slot=frames/rate,speed=Math.max(1,duration/slot),pcm=path.join(voiceDirectory,`fit-${index}.pcm`);
          if(speed>1.15)throw new Error(`เสียงช่วงที่ ${index+1} ยาวเกินช่วงเวลา ต้องเร่ง ${speed.toFixed(2)} เท่า จึงหยุดแทนการบีบเสียงจนฟังไม่ชัด`);
          alignment.push({index,start:cue.start,end:cue.end,rawDuration:duration,slot,tempo:speed});
          try{
            await this.run(path.join(this.bin,'ffmpeg.exe'),['-hide_banner','-loglevel','error','-nostdin','-y','-i',rawVoice,'-af',`aformat=sample_fmts=fltp,${tempoFilters(speed)},apad,atrim=duration=${slot}`, '-ar',String(rate),'-ac','2','-c:a','pcm_s16le','-f','s16le',pcm],{signal,timeout:0});
            const bytes=await readFile(pcm),count=Math.min(frames*bytesPerFrame,bytes.length-bytes.length%bytesPerFrame);
            await writeAll(handle,bytes.subarray(0,count));await silence(handle,frames-count/bytesPerFrame);
          }finally{await unlink(pcm).catch(()=>{});}
          cursor=end;onProgress({phase:`จัดจังหวะเสียงไทย ${index+1}/${this.engine==='jaitts'?speechCues.length:cues.length}`,percent:55+(index+1)/(this.engine==='jaitts'?speechCues.length:cues.length)*30});
        }
        await silence(handle,totalFrames-cursor);
      }finally{await handle.close();}
      await writeFile(path.join(work,'alignment.json'),JSON.stringify({groups:alignment,maxTempo:Math.max(...alignment.map(item=>item.tempo))},null,2));
      if(signal.aborted)throw new Error('ยกเลิกแล้ว');
      onProgress({phase:'สร้างวิดีโอพากย์ไทยพร้อมซับ',percent:88});
      const args=['-hide_banner','-loglevel','error','-nostdin','-n','-i',source.file,'-i',voiceFile,'-i',subtitleFile,'-map','0:v:0','-map','1:a:0'];
      if(info.hasAudio)args.push('-map','0:a:0');
      args.push('-map','2:0','-c:v','libx264','-preset','veryfast','-crf','22','-pix_fmt','yuv420p','-c:a','aac','-c:s','mov_text','-metadata:s:a:0','language=tha','-disposition:a:0','default','-metadata:s:s:0','language=tha');
      if(info.hasAudio)args.push('-metadata:s:a:1','language=eng','-disposition:a:1','0');
      args.push('-t',String(info.duration),'-movflags','+faststart',partialVideo);
      // The output is uniquely named, and -n prevents replacing any existing file.
      await this.run(path.join(this.bin,'ffmpeg.exe'),args,{signal,timeout:0});
      await copyFile(partialVideo,dubbedVideo,constants.COPYFILE_EXCL);videoCreated=true;
      if(signal.aborted)throw new Error('ยกเลิกแล้ว');success=true;return {voiceFile,dubbedVideo};
    }finally{
      if(!success){if(voiceCreated)await unlink(voiceFile).catch(()=>{});if(videoCreated)await unlink(dubbedVideo).catch(()=>{});}
      await unlink(partialVideo).catch(()=>{});
      if(success&&!this.keepVoiceClips&&path.dirname(path.resolve(voiceDirectory))===path.resolve(work))await rm(voiceDirectory,{recursive:true,force:true}).catch(()=>{});
    }
  }
}
