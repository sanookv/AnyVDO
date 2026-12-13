function clean(value) {
  return String(value).replace(/<[^>]*>/g,'').replace(/&(amp|lt|gt|quot|apos|nbsp);/g,(_,name)=>({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '}[name]))
    .replace(/&#(x[0-9a-f]+|[0-9]+);/gi,(_,code)=>{const n=code[0].toLowerCase()==='x'?parseInt(code.slice(1),16):Number(code);return n>0&&n<=0x10ffff?String.fromCodePoint(n):'';})
    .replace(/[\x00-\x08\x0b-\x1f]/g,'').replace(/[ \t]+/g,' ').replace(/\n{3,}/g,'\n\n').trim();
}
function seconds(time) {
  const parts=time.replace(',','.').split(':');
  if(parts.length<2||parts.length>3)throw new Error('Invalid subtitle time');
  const sec=Number(parts.pop()),min=Number(parts.pop()),hour=parts.length?Number(parts.pop()):0;
  if(![sec,min,hour].every(Number.isFinite)||sec<0||sec>=60||min<0||min>=60||hour<0)throw new Error('Invalid subtitle time');
  return hour*3600+min*60+sec;
}
export function normalizeCues(cues) {
  const result=[];
  for(const cue of cues.sort((a,b)=>a.start-b.start)) {
    const text=clean(cue.text);
    if(!text||!Number.isFinite(cue.start)||!Number.isFinite(cue.end)||cue.start<0||cue.end<=cue.start)continue;
    const previous=result.at(-1);
    if(previous&&previous.text===text&&cue.start<=previous.end+0.1){previous.end=Math.max(previous.end,cue.end);continue;}
    if(previous&&cue.start===previous.start){result.pop();}
    else if(previous&&previous.end>cue.start)previous.end=cue.start;
    result.push({start:cue.start,end:cue.end,text});
  }
  if(!result.length)throw new Error('ไม่พบคำบรรยายที่มีเวลาเริ่มและสิ้นสุด');
  if(result.length>20000)throw new Error('คำบรรยายยาวเกิน 20,000 ช่วง');
  return result;
}
export function parseSubtitles(text) {
  if(typeof text!=='string'||Buffer.byteLength(text,'utf8')>4*1024*1024)throw new Error('ไฟล์คำบรรยายต้องไม่เกิน 4 MB');
  const cues=[];
  for(const block of text.replace(/^\uFEFF/,'').replace(/\r/g,'').split(/\n\s*\n/)){
    const lines=block.split('\n'),index=lines.findIndex(line=>line.includes('-->'));
    if(index<0)continue;
    const match=lines[index].match(/((?:\d+:)?\d{2}:\d{2}[.,]\d{1,3})\s*-->\s*((?:\d+:)?\d{2}:\d{2}[.,]\d{1,3})/);
    if(!match)throw new Error('รูปแบบเวลาในคำบรรยายไม่ถูกต้อง');
    cues.push({start:seconds(match[1]),end:seconds(match[2]),text:lines.slice(index+1).join('\n')});
  }
  return normalizeCues(cues);
}
export function parseYouTubeCaptions(text) {
  const json=JSON.parse(text);
  if(!Array.isArray(json.events))throw new Error('อ่านคำบรรยาย YouTube ไม่สำเร็จ');
  return normalizeCues(json.events.filter(e=>Array.isArray(e.segs)).map(e=>({start:Number(e.tStartMs)/1000,end:(Number(e.tStartMs)+Number(e.dDurationMs||2000))/1000,text:e.segs.map(s=>s.utf8||'').join('')})));
}
function timestamp(value,separator) {
  const ms=Math.max(0,Math.round(value*1000)),hour=Math.floor(ms/3600000),min=Math.floor(ms/60000)%60,sec=Math.floor(ms/1000)%60;
  return `${String(hour).padStart(2,'0')}:${String(min).padStart(2,'0')}:${String(sec).padStart(2,'0')}${separator}${String(ms%1000).padStart(3,'0')}`;
}
export function toSrt(cues) {return cues.map((cue,i)=>`${i+1}\n${timestamp(cue.start,',')} --> ${timestamp(cue.end,',')}\n${clean(cue.text)}\n`).join('\n');}
export function toVtt(cues) {return 'WEBVTT\n\n'+cues.map((cue,i)=>`${i+1}\n${timestamp(cue.start,'.')} --> ${timestamp(cue.end,'.')}\n${clean(cue.text).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')}\n`).join('\n');}
export function subtitleBatches(cues,maxItems=12,maxChars=2500) {
  const batches=[];let batch=[],chars=0;
  for(const [index,cue]of cues.entries()){
    if(cue.text.length>6000)throw new Error('ข้อความคำบรรยายหนึ่งช่วงยาวเกินไป');
    if(batch.length&&(batch.length>=maxItems||chars+cue.text.length>maxChars)){batches.push(batch);batch=[];chars=0;}
    batch.push({id:index,text:cue.text});chars+=cue.text.length;
  }
  if(batch.length)batches.push(batch);return batches;
}
