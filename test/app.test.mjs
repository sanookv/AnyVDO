import test from 'node:test';
import http from 'node:http';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server.mjs';
import { DownloadQueue } from '../src/queue.mjs';

async function waitFor(predicate) {
  for (let n=0;n<100;n++) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 10)); }
  throw new Error('Timed out');
}

test('server enforces origin and token; valid request reaches queue', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'anyvdo-app-'));
  const engine = { capabilities: () => ({ ytdlp: false, ffmpeg: false, direct: true }), inspect: async () => ({ title: 'fixture' }), download: async () => path.join(directory, 'test.mp4') };
  const { server, queue } = await createApp({ appRoot: directory, engine });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await queue.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await rm(directory, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(base)).status, 200);
  const hostileHostStatus = await new Promise((resolve, reject) => {
    const request = http.get(base + '/api/session', { headers: { Host: 'attacker.example' } }, response => { response.resume(); resolve(response.statusCode); });
    request.on('error', reject);
  });
  assert.equal(hostileHostStatus, 403);
  assert.equal((await fetch(base + '/api/session', { headers: { Origin: 'https://attacker.example' } })).status, 403);
  const session = await (await fetch(base + '/api/session')).json();
  const post = (route, data, token = session.token) => fetch(base + route, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-AnyVDO-Token': token }, body: JSON.stringify(data) });
  assert.equal((await post('/api/inspect', {}, 'bad')).status, 403);
  assert.equal((await post('/api/jobs', { url: 'file:///secret', quality: 'best', mode: 'direct', directory })).status, 400);
  assert.equal((await post('/api/jobs', { url: 'https://example.com/a.mp4', quality: 'best', mode: 'direct', directory: '../relative' })).status, 400);
  assert.equal((await post('/api/jobs', { url: 'https://example.com/a.mp4', title: '<script>alert(1)</script>', quality: 'best', mode: 'direct', directory })).status, 201);
  await waitFor(() => queue.jobs[0].status === 'completed');
  const jobs = await (await fetch(base + '/api/jobs')).json();
  assert.equal(jobs[0].title, '<script>alert(1)</script>');
  assert.equal(jobs[0].status, 'completed');
  assert.equal((await post(`/api/jobs/${jobs[0].id}/retry`, {})).status, 400);
});

test('queue is sequential, supports cancellation/retry, persists interrupted work', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'anyvdo-queue-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let active = 0, maxActive = 0;
  const engine = { download: async (job, { signal }) => {
    active++; maxActive = Math.max(active,maxActive);
    try { await new Promise((resolve,reject) => { const timer = setTimeout(resolve, 50); signal.addEventListener('abort', () => { clearTimeout(timer); reject(new Error('cancel')); }, { once: true }); }); return 'fixture.mp4'; }
    finally { active--; }
  }};
  const state = path.join(dir, 'history.json'), queue = new DownloadQueue(engine, state);
  const input = { url: 'https://example.com/a.mp4', title: 'sample', mode: 'direct', quality: 'best', directory: dir };
  const first = queue.add(input), second = queue.add(input);
  queue.cancel(second.id); queue.cancel(first.id);
  const retried = queue.retry(second.id);
  await waitFor(() => retried.status === 'completed'); assert.equal(maxActive,1);
  assert.equal(first.status, 'cancelled'); assert.equal(second.status, 'cancelled');
  await queue.close();
  const stored = JSON.parse(await readFile(state, 'utf8')); assert.equal(stored[0].status, 'completed');
  stored[0].status = 'downloading'; await writeFile(state, JSON.stringify(stored));
  const recovered = new DownloadQueue(engine, state); await recovered.load();
  assert.equal(recovered.jobs[0].status, 'interrupted');
});

test('open-file API awaits the launcher and reports failure to the UI', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'anyvdo-open-api-'));
  let fail = false, opened;
  const engine = { capabilities: () => ({}), download: async () => '' };
  const { server, queue } = await createApp({ appRoot: directory, engine, directoryBrowser:{list:async selected=>({directory:selected,parent:null,roots:[selected],folders:[]})}, reveal: async file => {
    await new Promise(resolve => setTimeout(resolve, 10));
    if (fail) throw new Error('Explorer could not open the file');
    opened = file; return { file, directory };
  }});
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await queue.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await rm(directory, { recursive: true, force: true }); });
  const id = '12345678-1234-1234-1234-123456789abc', file = path.join(directory, 'test video.mkv');
  queue.jobs.push({ id, status: 'completed', file });
  const base = `http://127.0.0.1:${server.address().port}`;
  const { token } = await (await fetch(base + '/api/session')).json();
  const open = () => fetch(`${base}/api/jobs/${id}/open`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-AnyVDO-Token': token }, body: '{}' });
  const success = await open(); assert.equal(success.status, 200);
  assert.equal((await success.json()).file, file); assert.equal(opened, file);
  fail = true;
  const failure = await open(); assert.equal(failure.status, 400);
  assert.match((await failure.json()).error, /Explorer could not/);
  // Thumbnail requests cannot read arbitrary file paths or unfinished jobs.
  assert.equal((await fetch(`${base}/api/jobs/${id}/thumbnail`)).status, 403);
  queue.jobs[0].status = 'queued';
  assert.equal((await fetch(`${base}/api/jobs/${id}/thumbnail?token=${token}`)).status, 404);
  assert.equal((await fetch(`${base}/api/jobs/not-a-job/thumbnail?token=${token}`)).status, 404);
  const editorPost=(route,data)=>fetch(base+route,{method:'POST',headers:{'Content-Type':'application/json','X-AnyVDO-Token':token},body:JSON.stringify(data)});
  const draft={clips:[],ratio:'16:9',resolution:720,fit:'contain',directory,fileName:'My video.mp4'};
  assert.equal((await editorPost('/api/editor/draft',draft)).status,200);
  const editorState=await(await fetch(base+'/api/editor')).json();assert.deepEqual(editorState.draft,draft);
  const picked=await editorPost('/api/editor/directories',{directory});assert.equal(picked.status,200);assert.equal((await picked.json()).directory,directory);
  assert.equal((await fetch(base+'/api/editor/directories',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,403);
  assert.equal((await editorPost('/api/editor/export',draft)).status,400);
  assert.equal((await fetch(base+'/api/editor/export',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(draft)})).status,403);
  assert.equal((await fetch(`${base}/api/editor/sources/${id}/media`)).status,403);
  assert.equal((await fetch(base+'/api/editor/import?name=file.exe',{method:'POST',headers:{'Content-Type':'application/octet-stream','X-AnyVDO-Token':token},body:'not video'})).status,400);
});
