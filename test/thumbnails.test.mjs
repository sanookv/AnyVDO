import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, writeFile, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { ThumbnailStore } from '../src/thumbnails.mjs';
import { runTool } from '../src/engine.mjs';

test('thumbnail cache deduplicates requests, handles old history and invalidates changed files', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'anyvdo-thumbs-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'video with spaces.mp4'); await writeFile(file, 'video');
  let calls = 0;
  const store = new ThumbnailStore({ executable: process.execPath, directory: path.join(directory, 'cache'), run: async (exe, args) => {
    calls++; await writeFile(args.at(-1), Buffer.from([0xff,0xd8,0xff,0xd9]));
  }});
  const job = { id: '12345678-1234-1234-1234-123456789abc', status: 'completed', file };
  const [a,b] = await Promise.all([store.get(job), store.get(job)]);
  assert.deepEqual(a,b); assert.equal(calls,1);
  await store.get(job); assert.equal(calls,1);
  await writeFile(file, 'changed video'); await store.get(job); assert.equal(calls,2);
  await assert.rejects(store.get({ ...job, status: 'queued' }));
  await assert.rejects(store.get({ ...job, file: file + '.missing' }));
});

test('failed extraction leaves no partial files and can retry', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'anyvdo-thumbs-fail-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'video.mp4'); await writeFile(file, 'video');
  const cache = path.join(directory, 'cache'); let fail = true;
  const store = new ThumbnailStore({ executable: process.execPath, directory: cache, run: async (exe,args) => {
    await writeFile(args.at(-1), fail ? 'bad image' : Buffer.from([0xff,0xd8,0xff,0xd9]));
  }});
  const job = { id: '12345678-1234-1234-1234-123456789abc', status: 'completed', file };
  await assert.rejects(store.get(job)); assert.deepEqual(await readdir(cache),[]);
  fail = false; assert.equal((await store.get(job))[0],0xff);
});

const ffmpeg = path.resolve('bin', 'ffmpeg.exe');
test('native FFmpeg produces a JPEG from a short local video', { skip: !existsSync(ffmpeg) }, async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'anyvdo-native-thumb-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'short.mp4');
  await runTool(ffmpeg, ['-hide_banner','-loglevel','error','-f','lavfi','-i','color=c=green:s=320x180:r=24:d=0.1','-c:v','libx264',file]);
  const store = new ThumbnailStore({ executable: ffmpeg, directory: path.join(directory, 'cache') });
  const bytes = await store.get({ id: '12345678-1234-1234-1234-123456789abc', status:'completed', file });
  assert.equal(bytes[0],0xff); assert.equal(bytes[1],0xd8); assert.ok(bytes.length>100);
});
