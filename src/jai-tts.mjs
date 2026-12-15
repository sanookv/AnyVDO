import { existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile, rename, unlink, readFile, stat, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { runTool } from './engine.mjs';

const runner=fileURLToPath(new URL('../scripts/jai_tts_runner.py',import.meta.url));
export class JaiTTS {
  constructor({appRoot,run=runTool}){
    this.root=path.join(appRoot,'bin','jaitts');this.data=path.join(appRoot,'data','jaitts');this.bin=path.join(appRoot,'bin');this.run=run;
    this.python=path.join(this.root,'repo','.venv-tts','Scripts','python.exe');
  }
  settings(){try{return JSON.parse(readFileSync(path.join(this.data,'voice.json'),'utf8'));}catch{return {};}}
  status(){
    const settings=this.settings();
    const installed=['repo/.venv-tts/Scripts/python.exe','repo/flowtts/inference.py','models/model.pt','models/vocab.txt','models/vocos/config.yaml','models/vocos/pytorch_model.bin','ready.json'].every(p=>existsSync(path.join(this.root,p)));
    const reference=Boolean(settings.text?.trim())&&existsSync(path.join(this.data,'reference.wav'));
    let setup={};try{setup=JSON.parse(readFileSync(path.join(this.root,'setup-state.json'),'utf8'));}catch{}
    const runtime=existsSync(this.python)&&existsSync(path.join(this.root,'repo','.venv-tts','Lib','site-packages','torch'));
    return {engine:'jaitts',installed,runtime,reference,ready:installed&&reference,nfe:settings.nfe||32,device:settings.device||'auto',accessRequired:setup.phase==='access_required',model:'JTS-AI/OpenJaiTTS-v1.0'};
  }
  async configure(input){
    if(typeof input.referencePath!=='string'||!path.isAbsolute(input.referencePath)||input.referencePath.startsWith('\\\\')||!/^\.wav$/i.test(path.extname(input.referencePath)))throw new Error('กรุณาระบุพาธไฟล์ WAV ในเครื่อง เช่น C:\\Voices\\reference.wav');
    if(typeof input.text!=='string'||!input.text.trim()||input.text.length>2000)throw new Error('กรอกข้อความที่พูดในเสียงตัวอย่างให้ตรงกับเสียง');
    const nfe=Number(input.nfe??32),device=input.device||'auto';
    if(![16,32,64].includes(nfe)||!['auto','cpu','cuda'].includes(device))throw new Error('ค่าการสร้างเสียงไม่ถูกต้อง');
    const probe=JSON.parse(await this.run(path.join(this.bin,'ffprobe.exe'),['-v','error','-show_entries','format=duration','-of','json',input.referencePath],{timeout:15000}));
    const duration=Number(probe.format?.duration);
    if(!Number.isFinite(duration)||duration<3||duration>12)throw new Error('ใช้เสียงตัวอย่าง WAV ยาว 3–12 วินาที และข้อความที่ตรงกัน');
    await mkdir(this.data,{recursive:true});const temporary=path.join(this.data,randomUUID()+'.wav');
    try{
      await this.run(path.join(this.bin,'ffmpeg.exe'),['-hide_banner','-loglevel','error','-nostdin','-n','-i',input.referencePath,'-vn','-ac','1','-ar','24000','-c:a','pcm_s16le',temporary],{timeout:30000});
      await rename(temporary,path.join(this.data,'reference.wav'));
      await writeFile(path.join(this.data,'voice.json'),JSON.stringify({text:input.text.trim(),nfe,device}));
    }finally{await unlink(temporary).catch(()=>{});}
    return this.status();
  }
  async synthesize({cues,directory,signal,onProgress=()=>{},timingMode='subtitle-v1'}){
    if(!['subtitle-v1','natural-v1'].includes(timingMode))throw new Error('Invalid speech timing mode');
    if(!this.status().ready)throw new Error('JaiTTS ยังไม่พร้อม: รัน Setup-JaiTTS.cmd และบันทึกเสียงตัวอย่างในแอป');
    const settings=this.settings(),request=path.join(directory,'jai-request.json'),reference=path.join(this.data,'reference.wav');
    let profile={};try{profile=JSON.parse(await readFile(path.join(this.root,'performance.json'),'utf8'));}catch{}
    const referenceHash=createHash('sha256').update(await readFile(reference)).digest('hex');
    let modelSources='';try{modelSources=await readFile(path.join(this.root,'model-sources.json'),'utf8');}catch(error){if(error.code!=='ENOENT')throw error;}
    const identity={root:this.root,referenceHash,text:settings.text,cues,modelSources,timingMode};
    const fingerprint=createHash('sha256').update(JSON.stringify(identity)).digest('hex');
    const checkpointFile=path.join(directory,'checkpoint.json');
    let checkpoint;try{checkpoint=JSON.parse(await readFile(checkpointFile,'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
    if(checkpoint&&checkpoint.fingerprint!==fingerprint)throw new Error('เสียงอ้างอิงหรือคำแปลเปลี่ยน ไม่สามารถใช้เสียงเดิมต่อได้ กรุณาเริ่มงานใหม่');
    if(!checkpoint){
      const voices=(await readdir(directory)).filter(name=>/^voice-\d+\.wav$/.test(name));
      if(voices.length){
        const previous=JSON.parse(await readFile(request,'utf8'));
        const compatible=previous.timing_mode===timingMode&&previous.root===this.root&&previous.reference===reference&&previous.text===settings.text&&JSON.stringify(previous.cues)===JSON.stringify(cues)&&(await stat(reference)).mtimeMs<=(await stat(request)).mtimeMs;
        if(!compatible)throw new Error('เสียงเดิมไม่ตรงกับงานนี้ ไม่สามารถทำต่อได้');
      }
      await writeFile(checkpointFile+'.tmp',JSON.stringify({version:1,fingerprint}));await rename(checkpointFile+'.tmp',checkpointFile);
    }
    const cudaPython=path.join(this.root,'repo','.venv-tts-cuda','Scripts','python.exe');
    const useCuda=(profile.runtime==='cuda'||settings.device==='cuda')&&settings.device!=='cpu'&&existsSync(cudaPython)&&existsSync(path.join(this.root,'cuda-ready.json'));
    if(settings.device==='cuda'&&!useCuda)throw new Error('CUDA ยังไม่ผ่านการติดตั้งและทดสอบ กรุณาเลือก auto หรือ CPU');
    const payload={root:this.root,reference,text:settings.text,nfe:settings.nfe||32,device:useCuda?'cuda':profile.runtime==='cpu'?'cpu':settings.device||'auto',cpu_threads:profile.cpuThreads,cues,resume:true,timing_mode:timingMode};
    const options={signal,timeout:0,onLine:line=>{try{const p=JSON.parse(line);if(p.completed)onProgress({phase:`JaiTTS สร้างเสียง ${p.completed}/${p.total}${p.reused?' · ใช้เสียงเดิม':''}`,percent:p.completed/p.total*55,device:p.device,seconds:p.seconds});}catch{}}};
    const saveRequest=async()=>{await writeFile(request+'.tmp',JSON.stringify(payload));await rename(request+'.tmp',request);};
    await saveRequest();
    try{await this.run(useCuda?cudaPython:this.python,['-I','-S',runner,request],options);}
    catch(error){
      if(!useCuda||signal?.aborted||!/out of memory|CUDA error|CUDA is unavailable|no NVIDIA driver|not compiled with CUDA|CUBLAS|CUDNN/i.test(error.message))throw error;
      onProgress({phase:'GPU ใช้งานไม่ได้ กำลังทำต่อบน CPU',percent:0});
      payload.device='cpu';await saveRequest();
      await this.run(this.python,['-I','-S',runner,request],options);
    }
  }
}
