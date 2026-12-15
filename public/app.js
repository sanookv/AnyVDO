const $ = id => document.getElementById(id);
let session, video, submitting = false, inspecting = false, inspectionController;
let selectedTabUrl = '';
let facebookSessionId,facebookFile,facebookAuthUrl='',facebookExpires=0;
const actionMessages = new Map();
const labels = { queued: 'รอคิว', downloading: 'กำลังดาวน์โหลด', completed: 'เสร็จแล้ว', cancelled: 'ยกเลิกแล้ว', failed: 'ไม่สำเร็จ', interrupted: 'หยุดทำงาน' };
function showError(message = '') {
  if(/requires authentication|login required|log in to|cookies/i.test(message)&&/https:\/\/([^/]+\.)?facebook\.com\//i.test($('url').value)){
    $('facebook-auth').open=true;
    if(/requires authentication|login required|log in to/i.test(message))message=$('facebook-auth-enabled').checked?'Facebook ยังไม่ยอมรับเซสชันนี้ กรุณาส่งออก cookies ใหม่จากบัญชีที่เปิดคลิปได้ และตรวจสอบว่ามีขั้นตอนยืนยันบัญชีใน Facebook หรือไม่':'Facebook ต้องใช้เซสชันบัญชีที่เปิดคลิปได้ เปิด “Facebook ที่ต้องล็อกอิน” แล้วเลือกไฟล์ cookies.txt และอนุญาตใช้งาน จากนั้นตรวจสอบลิงก์ใหม่';
  }
  $('error').hidden = !message; $('error').textContent = message;
}
async function api(endpoint, data, signal) {
  const response = await fetch(endpoint, data === undefined ? { signal } : { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-AnyVDO-Token': session.token }, body: JSON.stringify(data), signal });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'เชื่อมต่อไม่สำเร็จ');
  return result;
}
function element(tag, className, content) {
  const node = document.createElement(tag); if (className) node.className = className; if (content !== undefined) node.textContent = content; return node;
}
function invalidate() { video = null; $('preview').hidden = true; }
function resetFacebookAuth(){facebookSessionId=undefined;facebookFile=undefined;facebookAuthUrl='';facebookExpires=0;$('facebook-auth-status').textContent='';inspectionController?.abort();invalidate();}
$('facebook-auth-enabled').addEventListener('change',()=>{resetFacebookAuth();$('facebook-cookies').disabled=!$('facebook-auth-enabled').checked;if(!$('facebook-auth-enabled').checked)$('facebook-cookies').value='';});
$('facebook-cookies').addEventListener('change',resetFacebookAuth);
async function facebookAuthentication(url){
  if(!$('facebook-auth-enabled').checked)return undefined;
  const {facebookTarget,sanitizeFacebookCookies}=await import('/facebook-cookies.js');
  const target=facebookTarget(url),file=$('facebook-cookies').files[0];
  if(!file||file.size>262144)throw new Error('เลือกไฟล์ cookies.txt ของ Facebook ขนาดไม่เกิน 256 KB');
  if(facebookSessionId&&facebookFile===file&&facebookAuthUrl===target&&facebookExpires>Date.now())return facebookSessionId;
  const cookies=sanitizeFacebookCookies(await file.text());
  const imported=await api('/api/auth/facebook',{cookies,url:target});
  facebookSessionId=imported.id;facebookFile=file;facebookAuthUrl=target;facebookExpires=Date.parse(imported.expiresAt);
  $('facebook-auth-status').textContent='เตรียมเซสชันสำหรับลิงก์นี้แล้ว · ยังต้องตรวจสอบว่า Facebook ยอมรับการเข้าสู่ระบบ';
  return facebookSessionId;
}
$('url').addEventListener('input', () => { inspectionController?.abort(); invalidate(); });
$('mode').addEventListener('change', () => { inspectionController?.abort(); invalidate(); });
$('thumbnail').addEventListener('error', () => { $('thumbnail').hidden = true; });
$('inspect-form').addEventListener('submit', async event => {
  event.preventDefault(); if (!session || inspecting) return;
  showError(); invalidate(); inspecting = true; $('inspect').disabled = true; $('inspect').textContent = 'กำลังตรวจสอบ…';
  inspectionController = new AbortController();
  const url = $('url').value.trim(), mode = $('mode').value;
  try {
    if($('facebook-auth-enabled').checked&&mode!=='website')throw new Error('เลือกโหมดหน้าเว็บไซต์ / โซเชียลเพื่อใช้ cookies ของ Facebook');
    const authId=await facebookAuthentication(url);
    if(inspectionController.signal.aborted)return;
    if(authId&&mode!=='website')throw new Error('เลือกโหมดหน้าเว็บไซต์ / โซเชียลเพื่อใช้ cookies ของ Facebook');
    const result = await api('/api/inspect', { url, mode,facebookSessionId:authId }, inspectionController.signal);
    if ($('url').value.trim() !== url || $('mode').value !== mode) return;
    video = { ...result, mode }; selectedTabUrl = url;
    if(authId)$('facebook-auth-status').textContent='ตรวจสอบคลิปโดยใช้เซสชัน Facebook สำเร็จ';
    $('video-title').textContent = video.title;
    $('video-meta').textContent = video.direct ? 'ไฟล์ต้นฉบับ · ไม่แปลงคุณภาพ' : `${video.extractor || 'เว็บไซต์'}${video.duration ? ` · ${Math.round(video.duration / 60)} นาที` : ''}`;
    $('thumbnail').hidden = !video.thumbnail;
    if (video.thumbnail) $('thumbnail').src = video.thumbnail;
    $('quality').replaceChildren();
    const choices = video.direct ? [['best','ไฟล์ต้นฉบับ']] : [['best','สูงสุดที่ดาวน์โหลดได้'], ...['1080','720','480'].filter(h => video.heights.some(v => v <= Number(h))).map(h => [h,`ไม่เกิน ${h}p`])];
    for (const [value,label] of choices) { const option = element('option', '', label); option.value = value; $('quality').append(option); }
    $('preview').hidden = false;
  } catch (error) { if (error.name !== 'AbortError') showError(error.message); }
  finally { inspecting = false; $('inspect').disabled = false; $('inspect').textContent = 'ตรวจสอบลิงก์ ↗'; }
});
$('download').addEventListener('click', async () => {
  if (!video || submitting || selectedTabUrl !== $('url').value.trim()) return;
  showError(); submitting = true; $('download').disabled = true;
  try {
    const authId=$('facebook-auth-enabled').checked?await facebookAuthentication(video.url):undefined;
    await api('/api/jobs', { url: video.url, title: video.title, mode: video.mode, quality: $('quality').value, directory: $('directory').value.trim(),facebookSessionId:authId });
    invalidate(); await refresh(); $('history').scrollIntoView({ behavior: 'smooth' });
  } catch (error) { showError(error.message); }
  finally { submitting = false; $('download').disabled = false; }
});
function render(jobs) {
  $('empty').hidden = jobs.length > 0; $('count').textContent = `${jobs.length} รายการ`;
  const fragment = document.createDocumentFragment();
  for (const job of jobs) {
    const card = element('article', 'job'), top = element('div', 'job-top'), text = element('div');
    text.className = 'job-info';
    if (job.status === 'completed' && job.file) {
      const thumbnail = element('div', 'job-thumbnail');
      const placeholder = element('span', 'job-thumbnail-placeholder', '▶');
      placeholder.setAttribute('aria-hidden', 'true');
      const image = element('img', 'job-thumbnail-image');
      image.alt = `ภาพตัวอย่าง ${job.title}`;
      image.width = 160; image.height = 90; image.loading = 'lazy'; image.decoding = 'async';
      image.src = `/api/jobs/${encodeURIComponent(job.id)}/thumbnail?token=${encodeURIComponent(session.token)}`;
      image.addEventListener('load', () => { placeholder.hidden = true; });
      image.addEventListener('error', () => { image.hidden = true; thumbnail.title = 'ไม่มีภาพตัวอย่าง'; });
      thumbnail.append(placeholder, image); top.append(thumbnail);
    }
    text.append(element('div', 'job-title', job.title), element('div', 'job-meta', new URL(job.url).hostname));
    top.append(text, element('span', 'job-status', labels[job.status] || job.status)); card.append(top);
    if (job.status === 'downloading') {
      const progress = element('div', `progress${job.percent === null ? ' indeterminate' : ''}`), fill = element('div','progress-fill');
      fill.style.width = `${Math.max(0, Math.min(100, job.percent || 0))}%`; progress.append(fill); card.append(progress);
    }
    if (job.error) card.append(element('p','job-error',job.error));
    const bottom = element('div','job-bottom');
    const details = [job.phase];
    if (job.status === 'downloading') {
      if (Number.isFinite(job.percent)) details.push(`${job.percent.toFixed(1)}%`);
      if (job.speed) details.push(`${(job.speed / 1048576).toFixed(1)} MB/s`);
      if (Number.isFinite(job.eta)) details.push(`เหลือ ~${Math.ceil(job.eta)} วินาที`);
    }
    if (job.file) details.push(job.file);
    bottom.append(element('span','job-detail',details.filter(Boolean).join(' · ')));
    const action = ['queued','downloading'].includes(job.status) ? 'cancel' : job.status === 'completed' ? 'open' : 'retry';
    const button = element('button','small-button', { cancel: 'ยกเลิก', open: 'แสดงไฟล์', retry: 'ลองใหม่' }[action]);
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        await api(`/api/jobs/${job.id}/${action}`, {});
        actionMessages.set(job.id, { text: action === 'open' ? 'ส่งคำสั่งเปิดตำแหน่งไฟล์ใน File Explorer แล้ว' : 'ดำเนินการแล้ว' });
      } catch (error) {
        actionMessages.set(job.id, { text: error.message, error: true });
      } finally { button.disabled = false; lastJobs = ''; await refresh().catch(error => showError(error.message)); }
    });
    bottom.append(button); card.append(bottom); fragment.append(card);
    if(job.status==='completed' && job.file) {
      const edit=element('button','small-button','✂ ตัดต่อ');
      edit.addEventListener('click',()=>{document.dispatchEvent(new CustomEvent('anyvdo-edit',{detail:job.id}));document.getElementById('editor').scrollIntoView({behavior:'smooth'});});
      bottom.append(edit);
      try{
        const link=new URL(job.url);
        if(['youtube.com','www.youtube.com','m.youtube.com','music.youtube.com','youtu.be'].includes(link.hostname)){
          const translate=element('button','small-button','แปลไทย / พากย์ไทย');
          translate.addEventListener('click',()=>document.dispatchEvent(new CustomEvent('anyvdo-translate',{detail:job.id})));
          bottom.append(translate);
        }
      }catch{}
    }
    const actionMessage = actionMessages.get(job.id);
    if (actionMessage) {
      const status = element('div', actionMessage.error ? 'job-error' : 'job-detail', actionMessage.text);
      status.setAttribute('role', 'status'); card.append(status);
    }
  }
  $('jobs').replaceChildren(fragment);
}
let refreshing = false, lastJobs = '';
async function refresh() {
  if (refreshing) return;
  refreshing = true;
  try { const jobs = await api('/api/jobs'); const serialized = JSON.stringify(jobs); if (serialized !== lastJobs) { render(jobs); lastJobs = serialized; } }
  finally { refreshing = false; }
}
async function start() {
  try {
    session = await api('/api/session');
    $('directory').value = localStorage.getItem('anyvdo-directory') || session.defaultDirectory;
    $('directory').addEventListener('change', () => { try { localStorage.setItem('anyvdo-directory', $('directory').value); } catch {} });
    const c = session.capabilities;
    $('notice').textContent = !c.ytdlp ? 'ยังไม่ได้ติดตั้งตัวดึงวิดีโอ: เปิด Setup-Tools.cmd สำหรับ YouTube / Facebook / Instagram / TikTok และเว็บอื่น ๆ\nโหมดไฟล์วิดีโอโดยตรงใช้งานได้แล้ว' : !c.ffmpeg ? 'yt-dlp พร้อมใช้งาน · ยังไม่มี FFmpeg: ดาวน์โหลดได้เฉพาะรูปแบบที่มีภาพและเสียงรวมกัน คุณภาพสูงบางรายการอาจใช้ไม่ได้' : 'ระบบพร้อมใช้งาน · รองรับการดาวน์โหลดและรวมภาพกับเสียง';
    await refresh();
    setInterval(() => refresh().catch(() => { $('notice').textContent = 'ขาดการเชื่อมต่อกับ AnyVDO กรุณาตรวจสอบหน้าต่างโปรแกรม แล้วโหลดหน้าใหม่'; }), 1200);
  } catch (error) { showError(error.message); $('inspect').disabled = true; }
}
start();
