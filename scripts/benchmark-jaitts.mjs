import {mkdir,mkdtemp,writeFile,readFile} from 'node:fs/promises';
import path from 'node:path';
import {runTool} from '../src/engine.mjs';
const root=path.resolve('bin/jaitts'),kind=process.argv[2]||'cpu';
if(!['cpu','cuda'].includes(kind))throw new Error('Choose cpu or cuda');
const python=path.join(root,'repo',kind==='cuda'?'.venv-tts-cuda':'.venv-tts','Scripts/python.exe');
const directory=await mkdtemp(path.resolve('tmp',`jai-benchmark-${kind}-`));
const scenarios=kind==='cuda'?[{device:'cuda',threads:8,nfe:16},{device:'cuda',threads:8,nfe:32},{device:'cuda',threads:8,nfe:16,label:'long',text:'วันนี้เราจะทดสอบการสร้างเสียงภาษาไทยสำหรับวิดีโอ โดยตรวจสอบว่าประโยคที่ยาวขึ้นยังทำงานได้อย่างถูกต้อง เสียงทั้งหมดถูกสร้างขึ้นในคอมพิวเตอร์เครื่องนี้ และไม่ต้องส่งข้อความหรือเสียงไปยังบริการภายนอก'}]:[{device:'cpu',threads:2,nfe:16},{device:'cpu',threads:4,nfe:16},{device:'cpu',threads:8,nfe:16},{device:'cpu',threads:4,nfe:32}];
const results=[];
for(const scenario of scenarios){
 const work=path.join(directory,`${scenario.label||'short'}-${scenario.threads}-${scenario.nfe}`);await mkdir(work);
 const request=path.join(work,'request.json');
 await writeFile(request,JSON.stringify({root,reference:path.join(root,'repo/flowtts/infer/examples/basic/basic_ref_en.wav'),text:'Some call me nature, others call me mother nature.',cues:[{start:0,end:60,text:scenario.text||'สวัสดีครับ ยินดีต้อนรับ'}],device:scenario.device,nfe:scenario.nfe,cpu_threads:scenario.threads,benchmark:true}));
 console.log('Starting '+JSON.stringify(scenario));const started=Date.now();let timing;
 try{
   await runTool(python,['-I','-S',path.resolve('scripts/jai_tts_runner.py'),request],{timeout:600000,onLine:line=>{try{const p=JSON.parse(line);if(p.completed)timing=p;if(p.completed||p.stage)console.log(JSON.stringify(p));}catch{}}});
   const probe=JSON.parse(await runTool(path.resolve('bin/ffprobe.exe'),['-v','error','-show_entries','format=duration','-of','json',path.join(work,'voice-00000.wav')]));
   const audio=path.join(work,'voice-00000.wav'),bytes=await readFile(audio);let peak=0;
   for(let offset=12;offset+8<=bytes.length;){
     const length=bytes.readUInt32LE(offset+4),end=Math.min(bytes.length,offset+8+length);
     if(bytes.toString('ascii',offset,offset+4)==='data'){for(let i=offset+8;i+1<end;i+=2)peak=Math.max(peak,Math.abs(bytes.readInt16LE(i)));break;}
     offset+=8+length+length%2;
   }
   const audioSeconds=Number(probe.format.duration);
   if(peak<100||!Number.isFinite(audioSeconds)||audioSeconds<=0||!Number.isFinite(timing?.seconds))throw new Error('Generated speech is silent or invalid');
   results.push({...scenario,success:true,wallSeconds:(Date.now()-started)/1000,seconds:timing.seconds,audioSeconds,peak,audio});
 }catch(error){results.push({...scenario,success:false,wallSeconds:(Date.now()-started)/1000,error:error.message.slice(-2000)});}
 await writeFile(path.join(directory,'report.json'),JSON.stringify(results,null,2));
 console.log(JSON.stringify(results.at(-1)));
}
console.log('Report: '+path.join(directory,'report.json'));
if(!results.some(result=>result.success))process.exitCode=1;
