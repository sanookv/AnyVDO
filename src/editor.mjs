import { randomUUID, createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, rename, stat, unlink, rm } from 'node:fs/promises';
import { existsSync, createWriteStream } from 'node:fs';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { runTool } from './engine.mjs';
import { exportFileName, publishExport } from './export-path.mjs';

export function tempoFilters(speed) {
  const filters = [];
  while (speed > 2) { filters.push('atempo=2'); speed /= 2; }
  while (speed < 0.5) { filters.push('atempo=0.5'); speed /= 0.5; }
  filters.push(`atempo=${speed}`); return filters.join(',');
}

export class VideoEditor {
  constructor({ appRoot, getDownloads }) {
    this.root = path.join(appRoot, 'data', 'editor');
    this.ffmpeg = path.join(appRoot, 'bin', 'ffmpeg.exe');
    this.ffprobe = path.join(appRoot, 'bin', 'ffprobe.exe');
    this.getDownloads = getDownloads;
    this.imports = []; this.exports = []; this.metadata = new Map(); this.previews = new Map();
    this.previewTail = Promise.resolve(); this.writes = Promise.resolve(); this.active = null; this.closed = false;
    this.previewControllers = new Set();
    this.importing = 0; this.draft = null;
  }
  async load() {
    try {
      const saved = JSON.parse(await readFile(path.join(this.root, 'state.json'), 'utf8'));
      this.imports = saved.imports || [];
      this.draft = saved.draft || null;
      this.exports = (saved.exports || []).map(job => ['queued','exporting'].includes(job.status) ? { ...job, status: 'interrupted', phase: 'หยุดเมื่อปิดแอป' } : job);
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  save() {
    const data = JSON.stringify({ imports: this.imports, exports: this.exports, draft: this.draft });
    this.writes = this.writes.catch(() => {}).then(async () => {
      await mkdir(this.root, { recursive: true });
      await writeFile(path.join(this.root, 'state.tmp'), data);
      await rename(path.join(this.root, 'state.tmp'), path.join(this.root, 'state.json'));
    });
    this.writes.catch(error => console.error('Editor history:', error.message));
    return this.writes;
  }
  sources() {
    return [...this.getDownloads().filter(j => j.status === 'completed' && j.file), ...this.imports, ...this.exports.filter(j=>j.status==='completed')]
      .map(j => ({ id: j.id, title: j.title, imported: Boolean(j.imported) }));
  }
  source(id) {
    if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) throw new Error('คลิปไม่ถูกต้อง');
    const source = [...this.getDownloads().filter(j => j.status === 'completed'), ...this.imports, ...this.exports.filter(j=>j.status==='completed')].find(j => j.id === id);
    if (!source?.file) throw new Error('ไม่พบคลิปต้นฉบับ');
    return source;
  }
  async inspect(id) {
    const source = this.source(id), info = await stat(source.file);
    if (!info.isFile()) throw new Error('ไม่พบไฟล์วิดีโอ');
    const key = createHash('sha256').update(JSON.stringify([id, source.file, info.size, info.mtimeMs])).digest('hex');
    if (this.metadata.has(key)) return this.metadata.get(key);
    const parsed = JSON.parse(await runTool(this.ffprobe, ['-v','error','-show_streams','-show_format','-of','json',source.file], { timeout: 20000 }));
    const video = parsed.streams.find(s => s.codec_type === 'video');
    const duration = Number(parsed.format?.duration || video?.duration);
    if (!video || !Number.isFinite(duration) || duration <= 0) throw new Error('อ่านความยาววิดีโอไม่ได้');
    const result = { id, title: source.title, file: source.file, key, duration, width: video.width, height: video.height, hasAudio: parsed.streams.some(s => s.codec_type === 'audio') };
    this.metadata.set(key, result); return result;
  }
  async preparePreview(id) {
    if (this.closed) throw new Error('แอปกำลังปิด');
    const info = await this.inspect(id), file = path.join(this.root, 'previews', `${info.key}.mp4`);
    if (existsSync(file)) return { status: 'ready' };
    const previous = this.previews.get(info.key);
    if (previous && previous.status !== 'failed') return { status: previous.status };
    const preview = { status: 'preparing' }; this.previews.set(info.key, preview);
    const controller = new AbortController(); this.previewControllers.add(controller);
    const task = this.previewTail.catch(() => {}).then(async () => {
      const temporary = file + '.part.mp4';
      try {
        if (controller.signal.aborted) throw new Error('หยุดการสร้างพรีวิว');
        await mkdir(path.dirname(file), { recursive: true });
        await runTool(this.ffmpeg, ['-hide_banner','-loglevel','error','-nostdin','-y','-i',info.file,'-map','0:v:0','-map','0:a:0?',
          '-vf',"scale=w='min(640,iw)':h=-2",'-c:v','libx264','-preset','ultrafast','-crf','28','-pix_fmt','yuv420p',
          '-c:a','aac','-ac','2','-movflags','+faststart',temporary], { signal: controller.signal, timeout: 0 });
        await rename(temporary, file); preview.status = 'ready';
      } catch (error) { preview.status = 'failed'; preview.error = error.message; }
      finally { this.previewControllers.delete(controller); await unlink(temporary).catch(() => {}); }
    });
    this.previewTail = task;
    return { status: preview.status };
  }
  async previewStatus(id) {
    const info = await this.inspect(id), file = path.join(this.root, 'previews', `${info.key}.mp4`);
    if (existsSync(file)) return { status:'ready' };
    return this.previews.get(info.key) || { status:'none' };
  }
  async previewFile(id) {
    const info = await this.inspect(id), file = path.join(this.root, 'previews', `${info.key}.mp4`);
    if (!existsSync(file)) throw new Error('ภาพพรีวิวยังไม่พร้อม');
    return file;
  }
  async importClip(stream, name) {
    if (this.closed || this.importing >= 2) throw new Error('กรุณารอการนำเข้าไฟล์ก่อนหน้า');
    const extension = path.extname(name || '').toLowerCase();
    if (!['.mp4','.mkv','.webm','.mov','.m4v','.avi'].includes(extension)) throw new Error('ชนิดไฟล์ไม่รองรับ');
    this.importing++;
    const id = randomUUID(), file = path.join(this.root,'imports',id+extension);
    try {
      await mkdir(path.dirname(file),{recursive:true});
      let bytes=0;
      const limit=new Transform({transform(chunk,encoding,callback){ bytes+=chunk.length; callback(bytes>2*1024**3 ? new Error('ไฟล์ใหญ่เกิน 2 GB') : null,chunk); }});
      await pipeline(stream,limit,createWriteStream(file,{flags:'wx'}));
      const source={id,title:path.basename(name).slice(0,200),file,imported:true};
      this.imports.unshift(source);
      await this.inspect(id); await this.save(); return {id,title:source.title};
    } catch(error) { this.imports=this.imports.filter(j=>j.id!==id); await unlink(file).catch(()=>{}); throw error; }
    finally { this.importing--; }
  }
  async validate(input, { allowEmpty = false } = {}) {
    if (!Array.isArray(input.clips) || input.clips.length < (allowEmpty ? 0 : 1) || input.clips.length > 30) throw new Error('เลือก 1–30 คลิป');
    if (!['16:9','9:16','1:1'].includes(input.ratio) || ![720,1080].includes(input.resolution) || !['contain','cover'].includes(input.fit)) throw new Error('รูปแบบส่งออกไม่ถูกต้อง');
    if (typeof input.directory !== 'string' || !path.isAbsolute(input.directory) || input.directory.includes('\0') || input.directory.length > 230) throw new Error('ระบุโฟลเดอร์ปลายทางเป็นพาธเต็ม');
    const clips = [];
    for (const clip of input.clips) {
      const info = await this.inspect(clip.sourceId);
      const { start, end, speed, volume } = clip;
      if (![start,end,speed,volume].every(Number.isFinite) || start < 0 || end > info.duration + 0.05 || Math.min(end,info.duration)-start < 0.1 || speed < 0.25 || speed > 4 || volume < 0 || volume > 2 || typeof clip.muted !== 'boolean') throw new Error('ช่วงตัด ความเร็ว หรือระดับเสียงไม่ถูกต้อง');
      clips.push({ sourceId: info.id, title: info.title, start, end: Math.min(end,info.duration), speed, volume, muted: clip.muted });
    }
    return { clips, ratio: input.ratio, resolution: input.resolution, fit: input.fit, directory: path.resolve(input.directory), fileName: exportFileName(input.fileName) };
  }
  async add(input) {
    if (this.closed) throw new Error('แอปกำลังปิด');
    if (this.exports.filter(j => ['queued','exporting'].includes(j.status)).length >= 10) throw new Error('คิวส่งออกเต็ม');
    const settings = await this.validate(input);
    if (this.exports.filter(j => ['queued','exporting'].includes(j.status)).length >= 10) throw new Error('คิวส่งออกเต็ม');
    const job = { id: randomUUID(), title:settings.fileName.slice(0,-4), ...settings, status:'queued', percent:0, phase:'รอส่งออก', createdAt:new Date().toISOString() };
    this.exports.unshift(job); await this.save(); void this.pump(); return job;
  }
  cancel(id) {
    const job = this.exports.find(j => j.id === id);
    if (!job) throw new Error('ไม่พบงานส่งออก');
    if (!['queued','exporting'].includes(job.status)) return;
    job.status = 'cancelled'; job.phase = 'ยกเลิกแล้ว';
    if (this.active?.id === id) this.active.controller.abort();
    void this.save();
  }
  async pump() {
    if (this.active || this.closed) return;
    const job = [...this.exports].reverse().find(j => j.status === 'queued');
    if (!job) return;
    const controller = new AbortController();
    let finish;
    const done = new Promise(resolve => { finish = resolve; });
    this.active = { id:job.id, controller, done, finish };
    job.status = 'exporting'; job.phase = 'เตรียมคลิป'; void this.save();
    const workRoot = path.join(this.root, 'work'), work = path.join(workRoot, job.id);
    const partial = path.join(job.directory, `.AnyVDO-${job.id}.part.mp4`);
    try {
      await mkdir(work, { recursive:true }); await mkdir(job.directory, { recursive:true });
      const total = job.clips.reduce((sum,c) => sum+(c.end-c.start)/c.speed,0);
      const base = job.resolution;
      const [width,height] = job.ratio === '9:16' ? [base,base*16/9] : job.ratio === '1:1' ? [base,base] : [base*16/9,base];
      const w = Math.round(width/2)*2, h = Math.round(height/2)*2;
      let finished = 0;
      const names = [];
      for (const [index,clip] of job.clips.entries()) {
        if (controller.signal.aborted) throw new Error('ยกเลิกแล้ว');
        const info = await this.inspect(clip.sourceId), length = (clip.end-clip.start)/clip.speed;
        const name = `segment-${index}.mp4`; names.push(name);
        job.phase = `ตัดต่อคลิป ${index+1}/${job.clips.length}`;
        const args = ['-hide_banner','-loglevel','error','-nostdin','-y','-ss',String(clip.start),'-t',String(clip.end-clip.start),'-i',info.file];
        if (!info.hasAudio) args.push('-f','lavfi','-i','anullsrc=r=48000:cl=stereo');
        const fit = job.fit === 'cover' ? `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}` : `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2`;
        const audio = info.hasAudio ? '0:a:0' : '1:a:0';
        const filter = `[0:v:0]setpts=(PTS-STARTPTS)/${clip.speed},${fit},setsar=1,fps=30,format=yuv420p[v];[${audio}]aformat=sample_fmts=fltp,asetpts=PTS-STARTPTS,${tempoFilters(clip.speed)},volume=${clip.muted || !info.hasAudio ? 0 : clip.volume},aresample=48000,aformat=channel_layouts=stereo,apad[a]`;
        args.push('-filter_complex',filter,'-map','[v]','-map','[a]','-t',String(length),'-c:v','libx264','-preset','veryfast','-crf','22','-c:a','aac','-ar','48000','-ac','2','-progress','pipe:1','-nostats',path.join(work,name));
        await runTool(this.ffmpeg,args,{ signal:controller.signal, timeout:0, onLine:line => {
          if (line.startsWith('out_time_us=')) { const seconds = Number(line.slice(12))/1e6; if (Number.isFinite(seconds)) job.percent = Math.min(95,(finished+Math.min(seconds,length))/total*95); }
        }});
        finished += length;
      }
      job.phase = 'รวมคลิปและบันทึก'; job.percent = 96;
      const manifest = path.join(work,'concat.txt'); await writeFile(manifest,names.map(name => `file '${name}'`).join('\n'));
      await runTool(this.ffmpeg,['-hide_banner','-loglevel','error','-nostdin','-y','-f','concat','-safe','1','-i',manifest,'-c','copy','-movflags','+faststart',partial],{ signal:controller.signal,timeout:0 });
      if (controller.signal.aborted) throw new Error('ยกเลิกแล้ว');
      const file = await publishExport(partial,job.directory,job.fileName || `AnyVDO-edit-${job.id}`,controller.signal);
      Object.assign(job,{status:'completed',percent:100,phase:'ส่งออกสำเร็จ',file,fileName:path.basename(file),title:path.basename(file,'.mp4'),completedAt:new Date().toISOString()});
    } catch(error) {
      if (!controller.signal.aborted) Object.assign(job,{status:'failed',phase:'ส่งออกไม่สำเร็จ',error:error.message.slice(-2500)});
    } finally {
      await unlink(partial).catch(() => {});
      if (path.dirname(path.resolve(work)) === path.resolve(workRoot)) await rm(work,{recursive:true,force:true}).catch(() => {});
      const active = this.active; this.active = null;
      try { await this.save(); } finally { active.finish(); }
      void this.pump();
    }
  }
  async close() {
    this.closed = true;
    for (const controller of this.previewControllers) controller.abort();
    const active = this.active;
    if (active) { active.controller.abort(); const job = this.exports.find(j => j.id === active.id); if(job?.status==='exporting') Object.assign(job,{status:'interrupted',phase:'หยุดเมื่อปิดแอป'}); await active.done; }
    await this.previewTail;
    await this.save();
  }
}
