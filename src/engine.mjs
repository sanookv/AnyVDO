import { spawn } from 'node:child_process';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdir, rename, unlink, stat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { Readable, Transform } from 'node:stream';
import path from 'node:path';
import {FacebookSessions} from './facebook-sessions.mjs';

export function validateUrl(value) {
  if (typeof value !== 'string' || value.length > 8192) throw new Error('ลิงก์ไม่ถูกต้อง');
  let url;
  try { url = new URL(value.trim()); } catch { throw new Error('กรุณาใส่ลิงก์ HTTP หรือ HTTPS'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('รองรับเฉพาะ HTTP/HTTPS ที่ไม่มีรหัสผ่านในลิงก์');
  return url.href;
}

export function formatSelector(quality, merge) {
  const heights = { '480': 480, '720': 720, '1080': 1080, best: null };
  if (!(quality in heights)) throw new Error('คุณภาพไม่ถูกต้อง');
  const cap = heights[quality] ? `[height<=${heights[quality]}]` : '';
  return merge ? `bv*${cap}+ba/b${cap}` : `b${cap}`;
}

export function baseArgs(binDir) {
  const args = ['--ignore-config', '--no-plugin-dirs', '--no-playlist', '--no-colors', '--socket-timeout', '20', '--retries', '3', '--js-runtimes', `node:${process.execPath}`];
  // Use Windows' trusted roots, including an existing corporate HTTPS proxy CA.
  // Certificate and hostname verification stay enabled.
  if (process.platform === 'win32') args.push('--compat-options', 'no-certifi');
  if (existsSync(path.join(binDir, 'ffmpeg.exe'))) args.push('--ffmpeg-location', binDir);
  return args;
}

export function stopProcess(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    const killer = spawn('taskkill.exe', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    killer.on('error', () => child.kill());
    killer.on('exit', code => { if (code !== 0) child.kill(); });
  } else child.kill('SIGTERM');
}

export function runTool(executable, args, { signal, onLine = () => {}, timeout = 120000 } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('ยกเลิกแล้ว'));
    const child = spawn(executable, args, { windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '', pending = '', timedOut = false;
    const abort = () => stopProcess(child);
    signal?.addEventListener('abort', abort, { once: true });
    const timer = timeout ? setTimeout(() => { timedOut = true; abort(); }, timeout) : null;
    child.stdout.on('data', chunk => {
      const text = chunk.toString();
      stdout = (stdout + text).slice(-8 * 1024 * 1024);
      pending += text;
      let pos;
      while ((pos = pending.indexOf('\n')) !== -1) {
        onLine(pending.slice(0, pos).trim());
        pending = pending.slice(pos + 1);
      }
    });
    child.stderr.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-12000); });
    const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); };
    child.on('error', error => { cleanup(); reject(new Error(error.code === 'ENOENT' ? 'ยังไม่มี yt-dlp: เปิด Setup-Tools.cmd ก่อน' : error.message)); });
    child.on('close', code => {
      cleanup();
      if (pending.trim()) onLine(pending.trim());
      if (signal?.aborted) reject(new Error('ยกเลิกแล้ว'));
      else if (timedOut) reject(new Error('ตรวจสอบวิดีโอนานเกินไป กรุณาลองใหม่'));
      else if (code !== 0) reject(new Error(stderr.trim() || `ตัวดาวน์โหลดหยุดทำงาน (${code})`));
      else resolve(stdout);
    });
  });
}

export class VideoEngine {
  constructor(binDir,{run=runTool,facebookSessions}={}) { this.binDir = binDir; this.executable = path.join(binDir, 'yt-dlp.exe');this.run=run;this.facebookSessions=facebookSessions||new FacebookSessions(path.resolve(binDir,'..','data','.auth-tmp')); }
  async initialize(){await this.facebookSessions.cleanup();}
  importFacebookCookies(text,url){return this.facebookSessions.add(text,url);}
  validateFacebookSession(id,url){if(id)this.facebookSessions.get(id,url);}
  close(){this.facebookSessions.clear();}
  async runForUrl(url,args,{facebookSessionId,...options}={}){
    return this.facebookSessions.withFile(facebookSessionId,url,file=>this.run(this.executable,[...args,...(file?['--cookies',file]:[]),'--',url],options));
  }
  capabilities() {
    return { ytdlp: existsSync(this.executable), ffmpeg: existsSync(path.join(this.binDir, 'ffmpeg.exe')), direct: true };
  }
  async inspect(value, mode, { signal,facebookSessionId } = {}) {
    const url = validateUrl(value);
    if(facebookSessionId&&mode!=='website')throw new Error('ใช้ cookies ได้กับโหมดหน้าเว็บไซต์ของ Facebook เท่านั้น');
    if (mode === 'direct') {
      const ext = path.extname(new URL(url).pathname).toLowerCase();
      if (!['.mp4', '.webm', '.mov', '.m4v', '.mkv'].includes(ext)) throw new Error('โหมดไฟล์ตรงต้องเป็นลิงก์ .mp4, .webm, .mov, .m4v หรือ .mkv ใช้โหมดเว็บไซต์สำหรับสตรีมและหน้าเว็บ');
      return { title: decodeURIComponent(path.basename(new URL(url).pathname)), url, direct: true, heights: [], thumbnail: null };
    }
    if (mode !== 'website') throw new Error('โหมดไม่ถูกต้อง');
    const output = await this.runForUrl(url, [...baseArgs(this.binDir), '--dump-single-json', '--skip-download'], { signal,facebookSessionId });
    let info;
    try { info = JSON.parse(output); } catch { throw new Error('อ่านข้อมูลวิดีโอไม่สำเร็จ'); }
    if (info._type === 'playlist' || info.entries) throw new Error('รุ่นนี้รองรับครั้งละหนึ่งวิดีโอ กรุณาใช้ลิงก์วิดีโอโดยตรง');
    if (info.is_live) throw new Error('รุ่นนี้ยังไม่รองรับไลฟ์ที่กำลังถ่ายทอด');
    if (info.has_drm) throw new Error('วิดีโอนี้มี DRM');
    const merge = this.capabilities().ffmpeg;
    const heights = [...new Set((info.formats || []).filter(f => f.vcodec !== 'none' && (merge || (f.acodec && f.acodec !== 'none'))).map(f => f.height).filter(Number.isFinite))].sort((a,b) => a-b);
    return { title: info.title || 'Video', url, direct: false, thumbnail: /^https?:\/\//.test(info.thumbnail || '') ? info.thumbnail : null, duration: info.duration, heights, extractor: info.extractor_key };
  }
  async download(job, { signal, onProgress }) {
    if(job.facebookSessionId&&job.mode!=='website')throw new Error('ใช้ cookies ได้กับโหมดหน้าเว็บไซต์ของ Facebook เท่านั้น');
    await mkdir(job.directory, { recursive: true });
    if (job.mode === 'direct') return this.downloadDirect(job, { signal, onProgress });
    const merge = this.capabilities().ffmpeg;
    let outputPath;
    const args = [...baseArgs(this.binDir), '--newline', '--progress', '--progress-template', '__PROGRESS__%(progress)j', '--print', 'after_move:__FILE__%(filepath)j', '--no-simulate', '--restrict-filenames', '--windows-filenames', '-f', formatSelector(job.quality, merge), '-o', path.join(job.directory, `%(title).120B [%(id)s]-${job.id}.%(ext)s`)];
    if (merge) args.push('--merge-output-format', 'mp4/mkv');
    await this.runForUrl(validateUrl(job.url), args, {
      signal, timeout: 0,facebookSessionId:job.facebookSessionId,
      onLine: line => {
        if (line.startsWith('__FILE__')) { try { outputPath = JSON.parse(line.slice(8)); } catch {} }
        if (line.startsWith('__PROGRESS__')) {
          try {
            const p = JSON.parse(line.slice(12));
            const total = p.total_bytes || p.total_bytes_estimate;
            onProgress({ percent: total ? Math.min(99, (p.downloaded_bytes || 0) / total * 100) : null, speed: p.speed || 0, eta: p.eta, phase: p.status === 'finished' ? 'กำลังรวมและบันทึกไฟล์' : 'กำลังดาวน์โหลด' });
          } catch {}
        }
      }
    });
    if (!outputPath || !path.isAbsolute(outputPath) || path.dirname(path.resolve(outputPath)) !== path.resolve(job.directory)) throw new Error('ตัวดาวน์โหลดไม่ส่งตำแหน่งไฟล์ที่ถูกต้อง');
    if (!(await stat(outputPath)).isFile()) throw new Error('ไม่พบไฟล์ที่ดาวน์โหลด');
    return outputPath;
  }
  async downloadDirect(job, { signal, onProgress }) {
    const url = validateUrl(job.url);
    const ext = path.extname(new URL(url).pathname).toLowerCase();
    if (!['.mp4', '.webm', '.mov', '.m4v', '.mkv'].includes(ext)) throw new Error('ชนิดไฟล์ไม่รองรับ');
    const name = (job.title || 'video').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/\.(mp4|webm|mov|m4v|mkv)$/i, '').slice(0,100).replace(/[. ]+$/g, '') || 'video';
    const destination = path.join(job.directory, `${name}-${job.id}${ext}`);
    const partial = `${destination}.part`;
    try {
      const headerController = new AbortController();
      const headerTimer = setTimeout(() => headerController.abort(), 30000);
      let response;
      try { response = await fetch(url, { signal: AbortSignal.any([signal, headerController.signal]) }); }
      finally { clearTimeout(headerTimer); }
      if (!response.ok || !response.body) throw new Error(`เว็บตอบกลับ HTTP ${response.status}`);
      const mime = response.headers.get('content-type') || '';
      if (/text\/|json|xml/i.test(mime)) { await response.body.cancel(); throw new Error('ลิงก์นี้ส่งหน้าเว็บกลับมา กรุณาใช้โหมดเว็บไซต์'); }
      const total = Number(response.headers.get('content-length'));
      let bytes = 0, last = 0;
      const start = Date.now();
      const monitor = new Transform({ transform(chunk, encoding, callback) {
        bytes += chunk.length;
        if (Date.now() - last > 200) {
          last = Date.now();
          const speed = bytes / Math.max(0.001, (last - start) / 1000);
          onProgress({ percent: total ? Math.min(99, bytes / total * 100) : null, speed, eta: total ? (total-bytes)/speed : null, phase: 'กำลังดาวน์โหลด' });
        }
        callback(null, chunk);
      }});
      await pipeline(Readable.fromWeb(response.body), monitor, createWriteStream(partial, { flags: 'wx' }), { signal });
      if (!bytes) throw new Error('ไฟล์ว่าง');
      await rename(partial, destination);
      return destination;
    } catch (error) { await unlink(partial).catch(() => {}); throw error; }
  }
}
