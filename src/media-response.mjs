import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';

export async function sendVideo(req, res, file, {contentType='video/mp4',downloadName}={}) {
  const info = await stat(file);
  if (!info.isFile()) throw new Error('ไม่พบไฟล์');
  let start = 0, end = info.size-1, status = 200;
  if (req.headers.range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    if (!match || (!match[1] && !match[2])) { res.writeHead(416,{'Content-Range':`bytes */${info.size}`}); return res.end(); }
    if (!match[1]) start = Math.max(0, info.size-Number(match[2]));
    else { start=Number(match[1]); if(match[2]) end=Math.min(end,Number(match[2])); }
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start<0 || start>end || start>=info.size) { res.writeHead(416,{'Content-Range':`bytes */${info.size}`}); return res.end(); }
    status=206;
  }
  const headers = {'Content-Type':contentType,'Accept-Ranges':'bytes','Content-Length':end-start+1};
  if(downloadName)headers['Content-Disposition']=`attachment; filename*=UTF-8''${encodeURIComponent(downloadName)}`;
  if(status===206) headers['Content-Range']=`bytes ${start}-${end}/${info.size}`;
  res.writeHead(status,headers);
  if(req.method==='HEAD') return res.end();
  const stream=createReadStream(file,{start,end});
  stream.on('error',()=>res.destroy()); res.on('close',()=>stream.destroy()); stream.pipe(res);
}
