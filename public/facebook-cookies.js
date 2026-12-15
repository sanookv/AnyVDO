// Shared by the local server and browser; never returns cookies for other sites.
export function facebookTarget(value){
  let url;try{url=new URL(value);}catch{throw new Error('ลิงก์ Facebook ไม่ถูกต้อง');}
  const host=url.hostname.toLowerCase();
  if(url.protocol!=='https:'||url.username||url.password||!(host==='facebook.com'||host.endsWith('.facebook.com')||host==='fb.watch'))throw new Error('ใช้ cookies ได้เฉพาะลิงก์ Facebook แบบ HTTPS');
  url.hash='';return url.href;
}

export function sanitizeFacebookCookies(text,now=Date.now()){
  if(typeof text!=='string'||text.length>262144)throw new Error('เลือกไฟล์ cookies.txt ขนาดไม่เกิน 256 KB');
  const lines=text.replace(/^\uFEFF/,'').split(/\r?\n/);
  if(!/^# (?:Netscape HTTP Cookie File|HTTP Cookie File)\s*$/.test(lines[0]||''))throw new Error('ไฟล์ต้องเป็น cookies.txt รูปแบบ Netscape');
  const filtered=[];
  for(let line of lines.slice(1)){
    if(!line.trim()||line.startsWith('#')&&!line.startsWith('#HttpOnly_'))continue;
    const httpOnly=line.startsWith('#HttpOnly_');if(httpOnly)line=line.slice(10);
    const fields=line.split('\t');if(fields.length!==7)throw new Error('รูปแบบบรรทัดในไฟล์ cookies ไม่ถูกต้อง');
    const [domain,subdomains,cookiePath,secure,expiry,name,value]=fields,host=domain.replace(/^\./,'').toLowerCase();
    if(!(host==='facebook.com'||host.endsWith('.facebook.com')))continue;
    if(!/^(TRUE|FALSE)$/.test(subdomains)||!cookiePath.startsWith('/')||!cookiePath.length||!/^(TRUE|FALSE)$/.test(secure)||!/^\d+$/.test(expiry)||!name||/[\x00-\x20\x7f;=]/.test(name)||/[\x00-\x1f\x7f]/.test(value)||value.length>8192||/[\x00-\x1f\x7f]/.test(cookiePath))throw new Error('ข้อมูล cookies ของ Facebook ไม่ถูกต้อง');
    if(expiry!=='0'&&Number(expiry)<=now/1000)continue;
    // The authenticated transport is always HTTPS, even for exported nonsecure cookies.
    filtered.push(`${httpOnly?'#HttpOnly_':''}${domain}\t${subdomains}\t${cookiePath}\tTRUE\t${expiry}\t${name}\t${value}`);
  }
  if(!filtered.length)throw new Error('ไม่พบ cookies ของ Facebook ที่ยังใช้ได้ กรุณาส่งออกจากบัญชีที่เปิดคลิปได้');
  return '# Netscape HTTP Cookie File\r\n'+filtered.join('\r\n')+'\r\n';
}
