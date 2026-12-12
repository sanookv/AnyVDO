import { spawn } from 'node:child_process';
import { stat } from 'node:fs/promises';
import path from 'node:path';

export function revealCommand(file, windowsRoot = process.env.SystemRoot || 'C:\\Windows') {
  if (typeof file !== 'string' || !path.win32.isAbsolute(file) || /["\x00-\x1f]/.test(file)) throw new Error('Invalid file path');
  return {
    executable: path.win32.join(windowsRoot, 'explorer.exe'),
    // Quote only the operand; let Explorer parse its switches. /n requests a
    // new window rather than reusing an existing minimized Explorer window.
    args: [`/n,/select,"${path.win32.resolve(file)}"`],
    options: { windowsVerbatimArguments: true, windowsHide: false, shell: false, stdio: 'ignore' },
  };
}

export async function revealFile(file, { launch = spawn, platform = process.platform } = {}) {
  if (platform !== 'win32') throw new Error('เปิดโฟลเดอร์ได้เฉพาะ Windows');
  if (typeof file !== 'string' || !path.win32.isAbsolute(file)) throw new Error('ตำแหน่งไฟล์ไม่ถูกต้อง');
  try {
    if (!(await stat(file)).isFile()) throw new Error('Not a file');
  } catch { throw new Error('ไม่พบไฟล์ วิดีโออาจถูกย้ายหรือลบไปแล้ว'); }
  const command = revealCommand(file);
  await new Promise((resolve, reject) => {
    const child = launch(command.executable, command.args, command.options);
    child.once('error', error => reject(new Error(`เปิด File Explorer ไม่สำเร็จ: ${error.message}`)));
    child.once('spawn', resolve);
  });
  return { file, directory: path.win32.dirname(file) };
}
