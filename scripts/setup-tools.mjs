import { mkdir, writeFile, rename, unlink } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const bin = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin');
const base = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/';
async function get(name) {
  const response = await fetch(base + name, { signal: AbortSignal.timeout(180000) });
  if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}
try {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('ตัวติดตั้งนี้รองรับ Windows x64');
  console.log('Downloading official yt-dlp and SHA-256 manifest from GitHub...');
  const [binary, manifest] = await Promise.all([get('yt-dlp.exe'), get('SHA2-256SUMS')]);
  const expected = manifest.toString('utf8').split(/\r?\n/).map(line => line.trim().split(/\s+/)).find(parts => parts[1]?.replace(/^\*/, '') === 'yt-dlp.exe')?.[0];
  const actual = createHash('sha256').update(binary).digest('hex');
  if (!expected || actual !== expected.toLowerCase()) throw new Error('SHA-256 verification failed. Nothing installed.');
  await mkdir(bin, { recursive: true });
  const temporary = path.join(bin, 'yt-dlp.exe.download');
  await writeFile(temporary, binary);
  await rename(temporary, path.join(bin, 'yt-dlp.exe'));
  console.log('yt-dlp installed and verified. Node.js is used as its JavaScript runtime.');
  console.log('For high-quality video/audio merging, also put ffmpeg.exe and ffprobe.exe in bin/.');
  console.log('FFmpeg official download links: https://ffmpeg.org/download.html#build-windows');
  console.log('Restart AnyVDO or reload its page.');
} catch (error) {
  await unlink(path.join(bin, 'yt-dlp.exe.download')).catch(() => {});
  console.error('Setup failed:', error.message, error.cause?.code || '');
  console.error('Nothing unverified was installed. Check connectivity or download the tools manually; see README.md.');
  process.exitCode = 1;
}
