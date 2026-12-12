import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { DirectoryBrowser } from '../src/folder-picker.mjs';

test('folder browser lists directories, navigates parents and keeps files out of the response',async t=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'anyvdo-directory-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  await mkdir(path.join(dir,'คลิป 2'));await mkdir(path.join(dir,'คลิป 10'));await mkdir(path.join(dir,'.hidden'));
  await writeFile(path.join(dir,'private-video.mp4'),'fixture');
  const browser=new DirectoryBrowser({initialDirectory:dir,roots:[dir]});
  const listing=await browser.list();assert.equal(listing.directory,dir);assert.deepEqual(listing.roots,[dir]);
  assert.deepEqual(listing.folders.map(f=>f.name),['คลิป 2','คลิป 10']);
  const child=await browser.list(listing.folders[0].path);assert.equal(child.parent,dir);assert.deepEqual(child.folders,[]);
});

test('missing export subfolder starts at its nearest existing parent',async t=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'anyvdo-directory-parent-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const browser=new DirectoryBrowser({initialDirectory:dir,roots:[dir]});
  const missing=path.join(dir,'not-created','edited');const result=await browser.list(missing);assert.equal(result.directory,dir);
});

test('folder browser rejects malformed paths and file paths without starting a native process',async t=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'anyvdo-directory-invalid-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const browser=new DirectoryBrowser({initialDirectory:dir,roots:[dir]});
  for(const invalid of ['relative/path','bad\0path',42])await assert.rejects(browser.list(invalid));
  const file=path.join(dir,'file.mp4');await writeFile(file,'fixture');await assert.rejects(browser.list(file));
});
