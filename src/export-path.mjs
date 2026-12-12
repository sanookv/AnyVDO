import { copyFile, unlink } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';

export function exportFileName(value = 'AnyVDO-edit') {
  if (typeof value !== 'string') throw new Error('ชื่อวิดีโอไม่ถูกต้อง');
  const name = value.trim().replace(/\.mp4$/i, '').normalize('NFC');
  if (!name || name.length > 120 || /[<>:"/\\|?*\x00-\x1f\x7f]/.test(name) || /[. ]$/.test(name) || /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(name)) {
    throw new Error('กรุณาใช้ชื่อ 1–120 ตัวอักษร โดยไม่มี <>:"/\\|?* และไม่ใช้ชื่อสงวนของ Windows');
  }
  return name + '.mp4';
}

export async function publishExport(partial, directory, name, signal) {
  const filename = exportFileName(name), base = filename.slice(0,-4);
  for (let index=0; index<10000; index++) {
    if (signal?.aborted) throw new Error('ยกเลิกแล้ว');
    const file = path.join(directory, index ? `${base} (${index}).mp4` : filename);
    try { await copyFile(partial, file, constants.COPYFILE_EXCL); }
    catch (error) { if (error.code === 'EEXIST') continue; throw error; }
    if (signal?.aborted) { await unlink(file).catch(()=>{}); throw new Error('ยกเลิกแล้ว'); }
    return file;
  }
  throw new Error('มีไฟล์ชื่อซ้ำมากเกินไป กรุณาเปลี่ยนชื่อวิดีโอ');
}
