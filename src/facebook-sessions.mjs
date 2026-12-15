import {randomUUID} from 'node:crypto';
import {mkdir,writeFile,unlink,readdir} from 'node:fs/promises';
import path from 'node:path';
import {facebookTarget,sanitizeFacebookCookies} from '../public/facebook-cookies.js';

export class FacebookSessions{
  constructor(directory,{now=Date.now,ttl=3600000}={}){this.directory=path.resolve(directory);this.now=now;this.ttl=ttl;this.sessions=new Map();}
  purge(){for(const [id,item]of this.sessions)if(item.expires<=this.now()){clearTimeout(item.timer);this.sessions.delete(id);}}
  add(text,url){
    const target=facebookTarget(url),cookies=sanitizeFacebookCookies(text,this.now());this.purge();
    if(this.sessions.size>=20)throw new Error('มีเซสชัน Facebook มากเกินไป กรุณาเปิดโปรแกรมใหม่');
    const id=randomUUID(),expires=this.now()+this.ttl,timer=setTimeout(()=>this.sessions.delete(id),this.ttl);timer.unref?.();this.sessions.set(id,{target,cookies,expires,timer});return{id,expiresAt:new Date(expires).toISOString()};
  }
  get(id,url){
    const target=facebookTarget(url);this.purge();const item=this.sessions.get(id);
    if(!item||item.target!==target)throw new Error('เซสชัน Facebook หมดอายุหรือไม่ตรงกับลิงก์ กรุณาเลือกไฟล์ cookies แล้วตรวจสอบลิงก์ใหม่');
    return item;
  }
  async withFile(id,url,run){
    if(!id)return run(null);
    const item=this.get(id,url);await mkdir(this.directory,{recursive:true,mode:0o700});
    const file=path.join(this.directory,`facebook-${process.pid}-${randomUUID()}.cookies.txt`);
    await writeFile(file,item.cookies,{flag:'wx',mode:0o600});
    try{return await run(file);}
    catch(error){
      let message=String(error.message||'Facebook request failed');
      for(const line of item.cookies.split(/\r?\n/)){const value=line.split('\t')[6];if(value)message=message.split(value).join('[redacted]');}
      throw new Error(message);
    }finally{await unlink(file).catch(error=>{if(error.code!=='ENOENT')throw new Error('ลบไฟล์ cookies ชั่วคราวไม่ได้ กรุณาปิดโปรแกรมและตรวจสิทธิ์โฟลเดอร์ data');});}
  }
  async cleanup(){
    let names;try{names=await readdir(this.directory);}catch(error){if(error.code==='ENOENT')return;throw error;}
    for(const name of names){
      const match=name.match(/^facebook-(\d+)-[a-f0-9-]{36}\.cookies\.txt$/);if(!match)continue;
      const pid=Number(match[1]);let alive=pid!==process.pid;
      if(alive){try{process.kill(pid,0);}catch(error){if(error.code==='ESRCH')alive=false;}}
      if(!alive)await unlink(path.join(this.directory,name)).catch(error=>{if(error.code!=='ENOENT')throw error;});
    }
  }
  clear(){for(const item of this.sessions.values())clearTimeout(item.timer);this.sessions.clear();}
}
