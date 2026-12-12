import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { VideoEngine, validateUrl, formatSelector, runTool } from '../src/engine.mjs';

test('URL validation rejects executable schemes, credentials, malformed input', () => {
  for (const url of ['file:///C:/secret', 'javascript:alert(1)', 'https://user:secret@example.com/v.mp4', '--exec calc', null]) assert.throws(() => validateUrl(url));
  assert.equal(validateUrl(' https://example.com/v.mp4?a=1&b=2 '), 'https://example.com/v.mp4?a=1&b=2');
  assert.equal(formatSelector('720', true), 'bv*[height<=720]+ba/b[height<=720]');
  assert.equal(formatSelector('best', false), 'b');
  assert.throws(() => formatSelector('--exec', true));
});

test('direct download writes exact bytes, rejects HTML, cleans cancelled partial file', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'anyvdo-engine-'));
  const payload = Buffer.concat([Buffer.from([0,0,0,24]), Buffer.from('ftypmp42'), Buffer.alloc(8192, 17)]);
  const web = http.createServer((req, res) => {
    if (req.url === '/bad.mp4') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<html>login</html>'); }
    if (req.url === '/slow.mp4') {
      res.writeHead(200, { 'Content-Type': 'video/mp4' });
      const timer = setInterval(() => res.write(Buffer.alloc(2048)), 20);
      res.on('close', () => clearInterval(timer)); return;
    }
    res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': payload.length }); res.end(payload);
  });
  await new Promise(resolve => web.listen(0, '127.0.0.1', resolve));
  t.after(async () => { web.closeAllConnections(); await new Promise(resolve => web.close(resolve)); await rm(directory, { recursive: true, force: true }); });
  const engine = new VideoEngine(directory), base = `http://127.0.0.1:${web.address().port}`;
  const job = { id: 'test', url: base + '/sample.mp4', mode: 'direct', quality: 'best', title: '../../unsafe:video.mp4', directory };
  const info = await engine.inspect(job.url, 'direct'); assert.equal(info.direct, true);
  const file = await engine.download(job, { signal: new AbortController().signal, onProgress() {} });
  assert.equal(path.dirname(file), directory); assert.deepEqual(await readFile(file), payload);
  await assert.rejects(engine.download({ ...job, id: 'bad', url: base + '/bad.mp4' }, { signal: new AbortController().signal, onProgress() {} }), /หน้าเว็บ/);
  const controller = new AbortController();
  const slow = engine.download({ ...job, id: 'slow', url: base + '/slow.mp4' }, { signal: controller.signal, onProgress() { controller.abort(); } });
  await assert.rejects(slow);
  assert.ok(!(await readdir(directory)).some(name => name.endsWith('.part')));
});

test('process timeout and abort terminate child without shell execution', async () => {
  await assert.rejects(runTool(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { timeout: 150 }), /นานเกินไป/);
  const controller = new AbortController();
  const promise = runTool(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { signal: controller.signal });
  setTimeout(() => controller.abort(), 100);
  await assert.rejects(promise, /ยกเลิก/);
});
