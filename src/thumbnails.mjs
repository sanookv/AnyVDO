import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { runTool } from './engine.mjs';

export class ThumbnailStore {
  constructor({ executable, directory, run = runTool }) {
    this.executable = executable; this.directory = directory; this.run = run;
    this.inflight = new Map(); this.tail = Promise.resolve();
  }
  async get(job) {
    if (!job || job.status !== 'completed' || !job.file || !/^[a-f0-9-]{36}$/.test(job.id)) throw new Error('Thumbnail unavailable');
    const source = await stat(job.file);
    if (!source.isFile()) throw new Error('Video unavailable');
    const key = createHash('sha256').update(JSON.stringify([job.id, job.file, source.size, source.mtimeMs])).digest('hex');
    const destination = path.join(this.directory, `${key}.jpg`);
    try { return await readFile(destination); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (!existsSync(this.executable)) throw new Error('FFmpeg unavailable');
    if (!this.inflight.has(key)) {
      // Serialize frame extraction so a long history cannot launch many encoders.
      const task = this.tail.catch(() => {}).then(async () => {
        await mkdir(this.directory, { recursive: true });
        const temporary = path.join(this.directory, `${key}-${randomUUID()}.jpg`);
        try {
          await this.run(this.executable, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-i', job.file,
            '-an', '-vf', 'thumbnail=30,scale=160:90:force_original_aspect_ratio=decrease,pad=160:90:(ow-iw)/2:(oh-ih)/2',
            '-frames:v', '1', '-q:v', '4', temporary], { timeout: 15000 });
          const bytes = await readFile(temporary);
          if (bytes.length < 3 || bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error('Invalid thumbnail');
          await rename(temporary, destination);
          return bytes;
        } finally { await unlink(temporary).catch(() => {}); }
      });
      this.tail = task;
      this.inflight.set(key, task);
      task.finally(() => this.inflight.delete(key)).catch(() => {});
    }
    return this.inflight.get(key);
  }
}
