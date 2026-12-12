import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { exportFileName, publishExport } from '../src/export-path.mjs';

test('export names support Thai and normalize MP4 extension while rejecting unsafe Windows names',()=>{
  assert.equal(exportFileName(' คลิปเที่ยว กรุงเทพ.MP4 '),'คลิปเที่ยว กรุงเทพ.mp4');
  assert.equal(exportFileName(),'AnyVDO-edit.mp4');
  for(const name of ['', '.mp4', '../escape', 'C:\\escape', 'a/b', 'a|b', 'name.', 'NUL', 'CON.mp4', 'COM1', 'LPT2.log', 'name\0bad', 'x'.repeat(121), 42])assert.throws(()=>exportFileName(name),String(name));
});

test('simultaneous exports with the same name preserve existing files and pick distinct suffixes',async t=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'anyvdo-names-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const partial=path.join(dir,'temporary.part.mp4');await writeFile(partial,'new video');
  const original=path.join(dir,'คลิป.mp4');await writeFile(original,'original');
  const files=await Promise.all([publishExport(partial,dir,'คลิป'),publishExport(partial,dir,'คลิป.mp4')]);
  assert.deepEqual(files.map(f=>path.basename(f)).sort(),['คลิป (1).mp4','คลิป (2).mp4']);
  assert.equal(await readFile(original,'utf8'),'original');for(const file of files)assert.equal(await readFile(file,'utf8'),'new video');
  const controller=new AbortController();controller.abort();await assert.rejects(publishExport(partial,dir,'cancelled',controller.signal));
});
