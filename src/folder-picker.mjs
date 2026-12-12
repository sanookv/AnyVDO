import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';

export class DirectoryBrowser {
  constructor({ initialDirectory = process.cwd(), roots } = {}) {
    this.initialDirectory = initialDirectory;
    this.fixedRoots = roots;
  }
  async roots() {
    if (this.fixedRoots) return this.fixedRoots;
    if (process.platform !== 'win32') return [path.parse(this.initialDirectory).root];
    const candidates = Array.from({ length:26 },(_,i)=>`${String.fromCharCode(65+i)}:\\`);
    const found = await Promise.all(candidates.map(async directory=>{
      try { return (await stat(directory)).isDirectory() ? directory : null; } catch { return null; }
    }));
    return found.filter(Boolean);
  }
  async list(requested = '') {
    if(typeof requested !== 'string' || requested.length>1024 || /[\x00-\x1f]/.test(requested)) throw new Error('พาธโฟลเดอร์ไม่ถูกต้อง');
    let directory = requested.trim() || this.initialDirectory;
    if(!path.isAbsolute(directory)) throw new Error('กรุณาระบุพาธเต็ม เช่น C:\\Videos');
    directory = path.resolve(directory);
    // A draft can point to a not-yet-created export subfolder. Start at its
    // nearest existing parent instead of showing an empty or stuck picker.
    for(;;) {
      try { if(!(await stat(directory)).isDirectory()) throw new Error('ตำแหน่งนี้ไม่ใช่โฟลเดอร์'); break; }
      catch(error) {
        if(error.code !== 'ENOENT') throw new Error('อ่านโฟลเดอร์ไม่ได้ กรุณาเลือกตำแหน่งอื่น');
        const parent=path.dirname(directory);
        if(parent===directory) throw new Error('ไม่พบไดรฟ์หรือโฟลเดอร์นี้');
        directory=parent;
      }
    }
    let entries;
    try { entries=await readdir(directory,{withFileTypes:true}); }
    catch { throw new Error('ไม่มีสิทธิ์อ่านโฟลเดอร์นี้ กรุณาเลือกตำแหน่งอื่น'); }
    const folders=entries.filter(e=>e.isDirectory()&&!e.name.startsWith('.')&&!e.name.startsWith('$'))
      .map(e=>({name:e.name,path:path.join(directory,e.name)}))
      .sort((a,b)=>a.name.localeCompare(b.name,'th',{numeric:true}));
    const parent=path.dirname(directory);
    return {directory,parent:parent===directory?null:parent,roots:await this.roots(),folders};
  }
}
