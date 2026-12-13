import { existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile, rename, unlink } from 'node:fs/promises';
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
  async synthesize({cues,directory,signal,onProgress=()=>{}}){
    if(!this.status().ready)throw new Error('JaiTTS ยังไม่พร้อม: รัน Setup-JaiTTS.cmd และบันทึกเสียงตัวอย่างในแอป');
    const settings=this.settings(),request=path.join(directory,'jai-request.json');
    await writeFile(request,JSON.stringify({root:this.root,reference:path.join(this.data,'reference.wav'),text:settings.text,nfe:settings.nfe,device:settings.device,cues}));
    await this.run(this.python,['-I','-S',runner,request],{signal,timeout:0,onLine:line=>{try{const p=JSON.parse(line);if(p.completed)onProgress({phase:`JaiTTS สร้างเสียง ${p.completed}/${p.total}`,percent:p.completed/p.total*55});}catch{}}});
  }
}
