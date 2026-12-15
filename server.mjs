import http from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile, mkdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { StringDecoder } from 'node:string_decoder';
import { VideoEngine, validateUrl, formatSelector } from './src/engine.mjs';
import { DownloadQueue } from './src/queue.mjs';
import { revealFile } from './src/reveal-file.mjs';
import { ThumbnailStore } from './src/thumbnails.mjs';
import { VideoEditor } from './src/editor.mjs';
import { sendVideo } from './src/media-response.mjs';
import { DirectoryBrowser } from './src/folder-picker.mjs';
import { VideoTranslations } from './src/translations.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));

export async function createApp({ appRoot = root, engine = new VideoEngine(path.join(root, 'bin')), reveal = revealFile, directoryBrowser = new DirectoryBrowser({initialDirectory:appRoot}), translator, dubber } = {}) {
  await engine.initialize?.();
  const token = randomBytes(32).toString('hex');
  const queue = new DownloadQueue(engine, path.join(appRoot, 'data', 'history.json'));
  await queue.load();
  const editor = new VideoEditor({ appRoot, getDownloads: () => queue.jobs });
  await editor.load();
  const translations = new VideoTranslations({appRoot,getDownloads:()=>queue.jobs,getInfo:id=>editor.inspect(id),translator,dubber});
  await translations.load();
  const thumbnails = new ThumbnailStore({ executable: path.join(appRoot, 'bin', 'ffmpeg.exe'), directory: path.join(appRoot, 'data', 'thumbnails') });
  const defaultDirectory = path.join(appRoot, 'downloads');
  const json = (res, code, data) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(data)); };
  async function body(req, limit=32768) {
    let text = '', bytes=0;const decoder=new StringDecoder('utf8');
    for await (const chunk of req) {
      bytes+=chunk.length;
      if (bytes > limit) throw new Error('คำขอใหญ่เกินไป');
      text += decoder.write(chunk);
    }
    text+=decoder.end();
    try { return JSON.parse(text); } catch { throw new Error('ข้อมูล JSON ไม่ถูกต้อง'); }
  }
  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' https: http:; media-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    // Exact loopback Host and same-origin checks prevent DNS rebinding and cross-site writes.
    const expected = `127.0.0.1:${server.address().port}`;
    if (req.headers.host !== expected || (req.headers.origin && req.headers.origin !== `http://${expected}`)) return json(res, 403, { error: 'Origin ไม่ถูกต้อง' });
    const url = new URL(req.url, `http://${expected}`);
    try {
      if (req.method === 'GET' && url.pathname === '/api/session') return json(res, 200, { token, defaultDirectory, capabilities: engine.capabilities(), features:{directoryBrowser:true,localTranslations:true}, version: '0.3.4' });
      if (req.method === 'GET' && url.pathname === '/api/jobs') return json(res, 200, queue.jobs);
      if (req.method === 'GET' && url.pathname === '/api/editor') return json(res,200,{ sources:editor.sources(), exports:editor.exports, draft:editor.draft });
      if(req.method==='GET'&&url.pathname==='/api/translations')return json(res,200,{sources:translations.sources(),jobs:translations.jobs});
      if(req.method==='GET'&&url.pathname==='/api/translations/status')return json(res,200,await translations.status());
      const translationFile=url.pathname.match(/^\/api\/translations\/([a-f0-9-]{36})\/(srt|english|vtt|audio|video|result)$/);
      if(['GET','HEAD'].includes(req.method)&&translationFile){
        const supplied=Buffer.from(url.searchParams.get('token')||''),actual=Buffer.from(token);
        if(supplied.length!==actual.length||!timingSafeEqual(supplied,actual))return json(res,403,{error:'Invalid translation token'});
        const [,id,kind]=translationFile;
        if(kind==='result')return json(res,200,await translations.result(id));
        const file=translations.file(id,kind);
        if(kind==='video')return await sendVideo(req,res,file);
        if(kind==='audio')return await sendVideo(req,res,file,{contentType:'audio/wav',downloadName:path.basename(file)});
        const bytes=await readFile(file);
        res.writeHead(200,{'Content-Type':kind==='audio'?'audio/wav':kind==='vtt'?'text/vtt; charset=utf-8':'application/x-subrip; charset=utf-8',...(kind==='vtt'?{}:{'Content-Disposition':`attachment; filename*=UTF-8''${encodeURIComponent(path.basename(file))}`})});
        return res.end(req.method==='HEAD'?undefined:bytes);
      }
      const mediaMatch = url.pathname.match(/^\/api\/editor\/(sources|exports)\/([a-f0-9-]{36})\/media$/);
      if (['GET','HEAD'].includes(req.method) && mediaMatch) {
        const supplied=Buffer.from(url.searchParams.get('token')||''),actual=Buffer.from(token);
        if(supplied.length!==actual.length || !timingSafeEqual(supplied,actual)) return json(res,403,{error:'Invalid media token'});
        const [,kind,id]=mediaMatch;
        const file=kind==='sources' ? await editor.previewFile(id) : editor.exports.find(j=>j.id===id && j.status==='completed')?.file;
        if(!file) return json(res,404,{error:'ไม่พบวิดีโอ'});
        return await sendVideo(req,res,file);
      }
      const thumbnailMatch = url.pathname.match(/^\/api\/jobs\/([a-f0-9-]{36})\/thumbnail$/);
      if (req.method === 'GET' && thumbnailMatch) {
        const supplied = Buffer.from(url.searchParams.get('token') || '');
        const actual = Buffer.from(token);
        if (supplied.length !== actual.length || !timingSafeEqual(supplied, actual)) return json(res, 403, { error: 'Invalid thumbnail token' });
        try {
          const bytes = await thumbnails.get(queue.jobs.find(job => job.id === thumbnailMatch[1]));
          res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': bytes.length, 'Cache-Control': 'private, max-age=86400' });
          return res.end(bytes);
        } catch { return json(res, 404, { error: 'Thumbnail unavailable' }); }
      }
      if (req.method === 'POST' && url.pathname.startsWith('/api/')) {
        const sent = Buffer.from(req.headers['x-anyvdo-token'] || '');
        const actual = Buffer.from(token);
        if (sent.length !== actual.length || !timingSafeEqual(sent, actual)) return json(res, 403, { error: 'กรุณาโหลดหน้าใหม่' });
        if(url.pathname==='/api/editor/import') {
          if(!req.headers['content-type']?.startsWith('application/octet-stream')) return json(res,415,{error:'Invalid upload type'});
          return json(res,201,await editor.importClip(req,url.searchParams.get('name')));
        }
        if (!req.headers['content-type']?.startsWith('application/json')) return json(res, 415, { error: 'ต้องเป็น application/json' });
        const input = await body(req,['/api/translations','/api/translations/subtitles'].includes(url.pathname)?8*1024*1024+32768:url.pathname==='/api/auth/facebook'?524288:32768);
        if(url.pathname==='/api/auth/facebook'){
          if(!engine.importFacebookCookies)throw new Error('ตัวดาวน์โหลดนี้ยังไม่รองรับไฟล์ cookies');
          return json(res,201,engine.importFacebookCookies(input.cookies,input.url));
        }
        if(url.pathname==='/api/translations/voice')return json(res,200,await translations.configureVoice(input));
        if(url.pathname==='/api/translations/subtitles')return json(res,201,await translations.createSubtitles(input));
        if(url.pathname==='/api/translations/text-speech')return json(res,201,await translations.createTextSpeech(input));
        if(url.pathname==='/api/translations')return json(res,201,await translations.add(input));
        const translationAction=url.pathname.match(/^\/api\/translations\/([a-f0-9-]{36})\/(cancel|open|resume|redub|dubbing)$/);
        if(translationAction){const[,id,action]=translationAction;if(action==='dubbing')return json(res,201,await translations.createDubbing(id));if(action==='redub')return json(res,201,await translations.redub(id));if(action==='resume')return json(res,200,await translations.resume(id));if(action==='cancel'){translations.cancel(id);return json(res,200,{ok:true});}return json(res,200,{ok:true,...await reveal(translations.file(id,input.kind||'srt'))});}
        if(url.pathname==='/api/editor/directories') return json(res,200,await directoryBrowser.list(input.directory));
        if(url.pathname==='/api/editor/export') return json(res,201,await editor.add(input));
        if(url.pathname==='/api/editor/draft') { editor.draft=await editor.validate(input,{allowEmpty:true}); await editor.save(); return json(res,200,{ok:true}); }
        const sourceAction=url.pathname.match(/^\/api\/editor\/sources\/([a-f0-9-]{36})\/(inspect|preview|preview-status)$/);
        if(sourceAction) {
          const [,id,action]=sourceAction;
          if(action==='preview') return json(res,202,await editor.preparePreview(id));
          if(action==='preview-status') return json(res,200,await editor.previewStatus(id));
          const {file,key,...info}=await editor.inspect(id); return json(res,200,info);
        }
        const exportAction=url.pathname.match(/^\/api\/editor\/exports\/([a-f0-9-]{36})\/(cancel|open)$/);
        if(exportAction) {
          const [,id,action]=exportAction;
          if(action==='cancel') { editor.cancel(id); return json(res,200,{ok:true}); }
          const job=editor.exports.find(j=>j.id===id && j.status==='completed');
          if(!job?.file) throw new Error('ไม่พบไฟล์ส่งออก');
          return json(res,200,{ok:true,...await reveal(job.file)});
        }
        if (url.pathname === '/api/inspect') {
          const controller = new AbortController();
          res.on('close', () => { if (!res.writableEnded) controller.abort(); });
          return json(res, 200, await engine.inspect(input.url, input.mode, { signal: controller.signal,facebookSessionId:input.facebookSessionId }));
        }
        if (url.pathname === '/api/jobs') {
          const videoUrl = validateUrl(input.url);
          if (!['website','direct'].includes(input.mode)) throw new Error('โหมดไม่ถูกต้อง');
          formatSelector(input.quality, true);
          if(input.facebookSessionId){if(!engine.validateFacebookSession)throw new Error('ตัวดาวน์โหลดไม่รองรับเซสชัน Facebook');if(input.mode!=='website')throw new Error('ใช้ cookies ได้กับโหมดเว็บไซต์เท่านั้น');engine.validateFacebookSession(input.facebookSessionId,videoUrl);}
          if (typeof input.directory !== 'string' || !path.isAbsolute(input.directory) || input.directory.length > 240 || input.directory.includes('\0')) throw new Error('กรุณาระบุโฟลเดอร์เป็นพาธเต็ม');
          const directory = path.resolve(input.directory);
          await mkdir(directory, { recursive: true });
          return json(res, 201, queue.add({ url: videoUrl, mode: input.mode, quality: input.quality, title: String(input.title || 'Video').slice(0, 250), directory },{facebookSessionId:input.facebookSessionId}));
        }
        const match = url.pathname.match(/^\/api\/jobs\/([a-f0-9-]{36})\/(cancel|retry|open)$/);
        if (match) {
          const [, id, action] = match;
          if (action === 'cancel') queue.cancel(id);
          if (action === 'retry') return json(res, 201, queue.retry(id));
          if (action === 'open') {
            const job = queue.jobs.find(j => j.id === id && j.status === 'completed');
            if (!job?.file) throw new Error('ไม่พบรายการไฟล์ที่ดาวน์โหลดเสร็จแล้ว');
            const location = await reveal(job.file);
            return json(res, 200, { ok: true, ...location });
          }
          return json(res, 200, { ok: true });
        }
        return json(res, 404, { error: 'ไม่พบคำสั่ง' });
      }
      const assets = { '/': ['index.html','text/html'], '/app.js': ['app.js','text/javascript'], '/facebook-cookies.js':['facebook-cookies.js','text/javascript'], '/editor.js':['editor.js','text/javascript'], '/translations.js':['translations.js','text/javascript'], '/style.css': ['style.css','text/css'] };
      if (req.method === 'GET' && assets[url.pathname]) {
        const [name, mime] = assets[url.pathname];
        res.writeHead(200, { 'Content-Type': `${mime}; charset=utf-8` });
        return res.end(await readFile(path.join(root, 'public', name)));
      }
      json(res, 404, { error: 'ไม่พบหน้านี้' });
    } catch (error) {
      if (!res.destroyed && !res.writableEnded) json(res, 400, { error: error.message });
    }
  });
  server.requestTimeout = 180000;
  server.headersTimeout = 15000;
  return { server, queue, editor, translations };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { server, queue, editor, translations } = await createApp();
  server.listen(0, '127.0.0.1', () => {
    const url = `http://127.0.0.1:${server.address().port}`;
    console.log(`\nAnyVDO 0.3.4\n${url}\nKeep this window open while downloading. Ctrl+C to stop.\n`);
    if (process.argv.includes('--open') && process.platform === 'win32') {
      const child = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], { windowsHide: true, stdio: 'ignore' });
      child.on('error', () => console.log('Open the URL above in your browser.'));
    }
  });
  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    await queue.close();
    await translations.close();
    await editor.close();
    server.closeAllConnections(); server.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);
}
