import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';

export class DownloadQueue {
  constructor(engine, stateFile, onChange = () => {}) {
    this.engine = engine; this.stateFile = stateFile; this.onChange = onChange;
    this.jobs = []; this.active = null; this.writes = Promise.resolve(); this.closed = false;
    this.facebookAuth=new Map();
  }
  async load() {
    try {
      const saved = JSON.parse(await readFile(this.stateFile, 'utf8'));
      if (!Array.isArray(saved)) throw new Error('Invalid history');
      this.jobs = saved.slice(0, 200).map(job => ['queued', 'downloading'].includes(job.status) ? { ...job, status: 'interrupted', phase: 'งานหยุดเมื่อปิดแอป กรุณาลองใหม่' } : job);
    } catch (error) { if (error.code !== 'ENOENT') throw new Error('อ่านประวัติไม่ได้: ' + error.message); }
  }
  save() {
    const json = JSON.stringify(this.jobs, null, 2);
    this.writes = this.writes.catch(() => {}).then(async () => {
      await mkdir(path.dirname(this.stateFile), { recursive: true });
      await writeFile(this.stateFile + '.tmp', json, 'utf8');
      await rename(this.stateFile + '.tmp', this.stateFile);
    });
    this.writes.catch(error => { console.error('History save failed:', error.message); });
    return this.writes;
  }
  changed(persist = false) { this.onChange(this.jobs); if (persist) void this.save(); }
  add(input,{facebookSessionId}={}) {
    if (this.closed) throw new Error('แอปกำลังปิด');
    if (this.jobs.filter(j => ['queued','downloading'].includes(j.status)).length >= 50) throw new Error('คิวเต็ม (สูงสุด 50 รายการ)');
    const job = { ...input, id: randomUUID(), status: 'queued', phase: 'รอคิว', percent: 0, createdAt: new Date().toISOString(),authenticated:Boolean(facebookSessionId) };
    if(facebookSessionId)this.facebookAuth.set(job.id,facebookSessionId);
    this.jobs.unshift(job);
    // Preserve active/queued jobs when trimming old history.
    this.jobs = this.jobs.filter((j, i) => i < 200 || ['queued', 'downloading'].includes(j.status));
    const ids=new Set(this.jobs.map(j=>j.id));for(const id of this.facebookAuth.keys())if(!ids.has(id))this.facebookAuth.delete(id);
    this.changed(true); void this.pump(); return job;
  }
  cancel(id) {
    const job = this.jobs.find(j => j.id === id);
    if (!job) throw new Error('ไม่พบรายการ');
    if (!['queued','downloading'].includes(job.status)) return;
    job.status = 'cancelled'; job.phase = 'ยกเลิกแล้ว';
    if (this.active?.id === id) this.active.controller.abort();
    this.changed(true);
  }
  retry(id) {
    const job = this.jobs.find(j => j.id === id);
    if (!job || !['failed','cancelled','interrupted'].includes(job.status)) throw new Error('รายการนี้ยังลองใหม่ไม่ได้');
    const facebookSessionId=this.facebookAuth.get(id);
    if(job.authenticated&&!facebookSessionId)throw new Error('กรุณาเลือกไฟล์ cookies ของ Facebook และตรวจสอบลิงก์ใหม่ก่อนลองอีกครั้ง');
    return this.add({ url: job.url, title: job.title, mode: job.mode, quality: job.quality, directory: job.directory },{facebookSessionId});
  }
  async pump() {
    if (this.active || this.closed) return;
    const job = [...this.jobs].reverse().find(j => j.status === 'queued');
    if (!job) return;
    const controller = new AbortController();
    let finish;const done=new Promise(resolve=>{finish=resolve;});this.active = { id: job.id, controller,done };
    job.status = 'downloading'; job.phase = 'กำลังเริ่ม'; this.changed(true);
    try {
      const file = await this.engine.download({...job,facebookSessionId:this.facebookAuth.get(job.id)}, { signal: controller.signal, onProgress: progress => {
        if (job.status !== 'downloading') return;
        Object.assign(job, progress); this.changed();
      }});
      if (!controller.signal.aborted) Object.assign(job, { file, status: 'completed', percent: 100, speed: 0, phase: 'เสร็จแล้ว', completedAt: new Date().toISOString() });
    } catch (error) {
      if (!controller.signal.aborted) Object.assign(job, { status: 'failed', phase: 'ดาวน์โหลดไม่สำเร็จ', error: error.message.slice(-3000), speed: 0 });
    } finally {if(job.status==='completed')this.facebookAuth.delete(job.id);this.active = null; this.changed(true);finish(); void this.pump(); }
  }
  async close() {
    this.closed = true;
    const active=this.active;
    if (active) {
      const job = this.jobs.find(j => j.id === active.id);
      active.controller.abort();
      if (job?.status === 'downloading') Object.assign(job, { status: 'interrupted', phase: 'หยุดเมื่อปิดแอป' });
      await active.done;
    }
    await this.save();
    this.facebookAuth.clear();this.engine.close?.();
  }
}
