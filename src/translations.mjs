import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile, rename, readdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import { runTool, baseArgs } from './engine.mjs';
import { LocalTranslator } from './local-translator.mjs';
import { parseSubtitles, parseYouTubeCaptions, normalizeCues, toSrt, toVtt, subtitleBatches } from './subtitles.mjs';
import { ThaiDubbing } from './thai-dubbing.mjs';

export function youtubeUrl(value){
  let url;try{url=new URL(value);}catch{throw new Error('ลิงก์ YouTube ไม่ถูกต้อง');}
  const host=url.hostname.toLowerCase(),hosted=['youtube.com','www.youtube.com','m.youtube.com','music.youtube.com'].includes(host);
  const id=host==='youtu.be'?url.pathname.slice(1).split('/')[0]:hosted?(url.pathname==='/watch'?url.searchParams.get('v'):url.pathname.match(/^\/(shorts|live|embed)\/([^/]+)/)?.[2]):null;
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password||!/^[A-Za-z0-9_-]{11}$/.test(id||''))throw new Error('รุ่นนี้รองรับวิดีโอ YouTube ที่ดาวน์โหลดสำเร็จแล้ว');
  return `https://www.youtube.com/watch?v=${id}`;
}

export class VideoTranslations {
  constructor({appRoot,getDownloads,getInfo,translator=new LocalTranslator(),run=runTool,dubber}){
    this.root=path.join(appRoot,'data','translations');this.bin=path.join(appRoot,'bin');
    this.getDownloads=getDownloads;this.getInfo=getInfo;this.translator=translator;this.run=run;
    this.dubber=dubber||new ThaiDubbing({appRoot,run});
    this.jobs=[];this.active=null;this.closed=false;this.writes=Promise.resolve();
  }
  async load(){try{const saved=JSON.parse(await readFile(path.join(this.root,'state.json'),'utf8'));this.jobs=saved.map(j=>['queued','processing'].includes(j.status)?{...j,status:'interrupted',phase:'หยุดเมื่อปิดแอป'}:j);}catch(error){if(error.code!=='ENOENT')throw error;}}
  save(){const text=JSON.stringify(this.jobs);this.writes=this.writes.catch(()=>{}).then(async()=>{await mkdir(this.root,{recursive:true});await writeFile(path.join(this.root,'state.tmp'),text);await rename(path.join(this.root,'state.tmp'),path.join(this.root,'state.json'));});this.writes.catch(e=>console.error('Translations history:',e.message));return this.writes;}
  source(id){const source=this.getDownloads().find(j=>j.id===id&&j.status==='completed'&&j.file);if(!source)throw new Error('ไม่พบวิดีโอที่ดาวน์โหลดเสร็จแล้ว');youtubeUrl(source.url);return source;}
  sources(){return this.getDownloads().filter(j=>j.status==='completed'&&j.file).filter(j=>{try{youtubeUrl(j.url);return true;}catch{return false;}}).map(j=>({id:j.id,title:j.title}));}
  async status(){
    let models=[],error='';try{models=await this.translator.models();if(!models.length)error='ไม่พบโมเดลภาษาในเครื่อง';}catch{error='เปิด Ollama ก่อนใช้งานการแปล';}
    return {models,error,offline:true,speech:existsSync(path.join(this.bin,'whisper','whisper-cli.exe'))&&existsSync(path.join(this.bin,'whisper','ggml-base.en.bin')),dubbing:this.dubber.ready(),voice:this.dubber.jai?.status()};
  }
  async configureVoice(input){
    if(this.configuringVoice||this.jobs.some(j=>['queued','processing'].includes(j.status)))throw new Error('รอให้คิวแปลเสร็จก่อนเปลี่ยนเสียงตัวอย่าง');
    if(!this.dubber.jai)throw new Error('JaiTTS is unavailable');
    this.configuringVoice=true;
    try{return await this.dubber.jai.configure(input);}finally{this.configuringVoice=false;}
  }
  async add(input){
    if(this.configuringVoice)throw new Error('กำลังบันทึกเสียงตัวอย่าง กรุณารอสักครู่');
    if(this.closed)throw new Error('แอปกำลังปิด');
    const source=this.source(input.sourceId),models=await this.translator.models();
    if(this.configuringVoice)throw new Error('กำลังบันทึกเสียงตัวอย่าง กรุณารอสักครู่');
    if(!models.some(m=>m.name===input.model))throw new Error('กรุณาเลือกโมเดล Ollama ที่ติดตั้งในเครื่อง');
    if(!['auto','speech','file'].includes(input.captionMode)||!['subtitles','both'].includes(input.output))throw new Error('ตัวเลือกการแปลไม่ถูกต้อง');
    if(input.output==='both'&&!this.dubber.ready())throw new Error('JaiTTS ยังไม่พร้อม: รัน Setup-JaiTTS.cmd และบันทึกเสียงตัวอย่าง');
    if(this.jobs.filter(j=>['queued','processing'].includes(j.status)).length>=10)throw new Error('คิวแปลเต็ม');
    const id=randomUUID(),work=path.join(this.root,id);await mkdir(work,{recursive:true});
    if(input.captionMode==='file')await writeFile(path.join(work,'input.en.srt'),toSrt(parseSubtitles(input.captionText)),{flag:'wx'});
    const job={id,sourceId:source.id,title:source.title,model:input.model,captionMode:input.captionMode,output:input.output,status:'queued',percent:0,phase:'รอแปล',createdAt:new Date().toISOString()};
    this.jobs.unshift(job);await this.save();void this.pump();return job;
  }
  cancel(id){const job=this.jobs.find(j=>j.id===id);if(!job)throw new Error('ไม่พบงานแปล');if(!['queued','processing'].includes(job.status))return;job.status='cancelled';job.phase='ยกเลิกแล้ว';if(this.active?.id===id)this.active.controller.abort();void this.save();}
  async englishCaptions(source,work,signal){
    const url=youtubeUrl(source.url),executable=path.join(this.bin,'yt-dlp.exe');
    const info=JSON.parse(await this.run(executable,[...baseArgs(this.bin),'--skip-download','--dump-single-json','--',url],{signal,timeout:90000}));
    const choose=object=>Object.keys(object||{}).filter(key=>/^en(?:[-_][a-z0-9]+)*$/i.test(key)).sort((a,b)=>(a==='en'?-1:b==='en'?1:a.localeCompare(b)))[0];
    const language=choose(info.subtitles)||choose(info.automatic_captions);
    if(!language)throw new Error('วิดีโอนี้ไม่มีคำบรรยายอังกฤษ');
    const exact='^'+language.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'$';
    await this.run(executable,[...baseArgs(this.bin),'--skip-download','--write-subs','--write-auto-subs','--sub-langs',exact,'--sub-format','json3/vtt/srt','-o',path.join(work,'youtube.%(ext)s'),'--',url],{signal,timeout:90000});
    const files=(await readdir(work)).filter(name=>name.startsWith('youtube.')&&/\.(json3|vtt|srt)$/.test(name));
    if(!files.length)throw new Error('ดาวน์โหลดคำบรรยายอังกฤษไม่สำเร็จ');
    const file=path.join(work,files[0]),text=await readFile(file,'utf8');return file.endsWith('.json3')?parseYouTubeCaptions(text):parseSubtitles(text);
  }
  async transcribe(source,work,signal){
    const executable=path.join(this.bin,'whisper','whisper-cli.exe'),model=path.join(this.bin,'whisper','ggml-base.en.bin');
    if(!existsSync(executable)||!existsSync(model))throw new Error('ยังไม่ได้ติดตั้งตัวถอดเสียงอังกฤษ เปิด Setup-Speech.cmd ก่อน');
    const audio=path.join(work,'speech.wav'),prefix=path.join(work,'speech');
    try{
      await this.run(path.join(this.bin,'ffmpeg.exe'),['-hide_banner','-loglevel','error','-nostdin','-y','-i',source.file,'-vn','-ac','1','-ar','16000','-c:a','pcm_s16le',audio],{signal,timeout:0});
      await this.run(executable,['-m',model,'-f',audio,'-l','en','-t','4','-ng','-osrt','-of',prefix],{signal,timeout:0});
      return parseSubtitles(await readFile(prefix+'.srt','utf8'));
    }finally{await unlink(audio).catch(()=>{});}
  }
  async pump(){
    if(this.active||this.closed)return;const job=[...this.jobs].reverse().find(j=>j.status==='queued');if(!job)return;
    const controller=new AbortController();let finish;const done=new Promise(resolve=>{finish=resolve;});this.active={id:job.id,controller,done};
    const work=path.join(this.root,job.id),created=[];
    Object.assign(job,{status:'processing',phase:'เตรียมคำบรรยาย',percent:1});void this.save();
    try{
      const source=this.source(job.sourceId),info=await this.getInfo(job.sourceId);if(info.duration>7200)throw new Error('รุ่นนี้รองรับวิดีโอไม่เกิน 2 ชั่วโมง');
      let english;
      if(job.captionMode==='file')english=parseSubtitles(await readFile(path.join(work,'input.en.srt'),'utf8'));
      else if(job.captionMode==='speech'){job.phase='ถอดเสียงอังกฤษในเครื่อง';english=await this.transcribe(source,work,controller.signal);job.captionSource='speech';}
      else{try{job.phase='ดึงคำบรรยายอังกฤษจาก YouTube';english=await this.englishCaptions(source,work,controller.signal);job.captionSource='youtube';}catch(error){if(controller.signal.aborted)throw error;job.captionNotice=error.message.slice(-500);job.phase='ถอดเสียงอังกฤษในเครื่อง';english=await this.transcribe(source,work,controller.signal);job.captionSource='speech';}}
      english=normalizeCues(english.map(c=>({...c,end:Math.min(c.end,info.duration)})));
      const batches=subtitleBatches(english),translated=new Array(english.length);job.cueCount=english.length;
      for(const [index,batch]of batches.entries()){
        if(controller.signal.aborted)throw new Error('ยกเลิกแล้ว');
        job.phase=`แปลอังกฤษ → ไทย ${index+1}/${batches.length}`;job.percent=10+index/batches.length*50;
        const result=await this.translator.translate(batch,job.model,controller.signal);
        for(const cue of result)translated[cue.id]={...english[cue.id],text:cue.text};
      }
      if(Array.from(translated).some(c=>!c)||translated.length!==english.length)throw new Error('คำแปลไม่ครบ');
      const base=path.basename(source.file,path.extname(source.file)).slice(0,90)+`.thai-${job.id}`;
      const paths={englishFile:path.join(path.dirname(source.file),base+'.en.srt'),thaiFile:path.join(path.dirname(source.file),base+'.th.srt'),vttFile:path.join(path.dirname(source.file),base+'.th.vtt')};
      for(const [key,text]of [['englishFile',toSrt(english)],['thaiFile',toSrt(translated)],['vttFile',toVtt(translated)]]){await writeFile(paths[key],text,{flag:'wx'});created.push(paths[key]);}
      await writeFile(path.join(work,'result.json'),JSON.stringify({english,thai:translated}));
      if(job.output==='both'){
        job.phase='สร้างเสียงพากย์ภาษาไทยในเครื่อง';job.percent=62;
        const dubbed=await this.dubber.create({source,info,cues:translated,work,base,subtitleFile:paths.thaiFile,signal:controller.signal,onProgress:p=>{job.phase=p.phase;job.percent=62+p.percent*0.37;}});
        Object.assign(paths,dubbed);created.push(...Object.values(dubbed));
      }
      if(controller.signal.aborted)throw new Error('ยกเลิกแล้ว');
      Object.assign(job,paths,{status:'completed',phase:'แปลสำเร็จ',percent:100,completedAt:new Date().toISOString()});
    }catch(error){for(const file of created)await unlink(file).catch(()=>{});if(!controller.signal.aborted)Object.assign(job,{status:'failed',phase:'แปลไม่สำเร็จ',error:error.message.slice(-3000)});}
    finally{this.active=null;try{await this.save();}finally{finish();}void this.pump();}
  }
  file(id,kind){const job=this.jobs.find(j=>j.id===id&&j.status==='completed');const keys={srt:'thaiFile',english:'englishFile',vtt:'vttFile',audio:'voiceFile',video:'dubbedVideo'};if(!job||!keys[kind]||!job[keys[kind]])throw new Error('ไม่พบไฟล์ผลลัพธ์');return job[keys[kind]];}
  async result(id){if(!this.jobs.some(j=>j.id===id&&j.status==='completed'))throw new Error('ยังไม่มีคำแปล');return JSON.parse(await readFile(path.join(this.root,id,'result.json'),'utf8'));}
  async close(){this.closed=true;const active=this.active;if(active){active.controller.abort();const job=this.jobs.find(j=>j.id===active.id);if(job?.status==='processing')Object.assign(job,{status:'interrupted',phase:'หยุดเมื่อปิดแอป'});await active.done;}await this.save();}
}
