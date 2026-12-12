import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { revealCommand, revealFile } from '../src/reveal-file.mjs';

test('Explorer receives a quoted operand, new-window switch, and no hidden window', () => {
  const file = 'C:\\Videos\\ไฟล์ ทดสอบ [clip], $test & 01.mkv';
  const command = revealCommand(file, 'C:\\Windows');
  assert.deepEqual(command.args, [`/n,/select,"${file}"`]);
  assert.equal(command.options.windowsVerbatimArguments, true);
  assert.equal(command.options.windowsHide, false);
  assert.equal(command.options.shell, false);
  assert.throws(() => revealCommand('C:\\bad"file.mp4'));
});

function fakeChild(fail = false) {
  const child = new EventEmitter();
  queueMicrotask(() => fail ? child.emit('error', new Error('access denied')) : child.emit('spawn'));
  return child;
}

test('missing file and failed Explorer launch return an error', { skip: process.platform !== 'win32' }, async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'anyvdo-reveal-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'test video.mkv');
  await assert.rejects(revealFile(file), /ไม่พบไฟล์/);
  await writeFile(file, 'fixture');
  await assert.rejects(revealFile(file, { launch: () => fakeChild(true) }), /access denied/);
  const location = await revealFile(file, { launch: () => fakeChild() });
  assert.equal(location.file, file);
  assert.equal(location.directory, directory);
});
