import { createRequire } from 'node:module';
import { getCACertificates } from 'node:tls';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),destination=path.join(root,'bin','tts');
const stage=path.join(root,'bin',`.tts-stage-${randomUUID()}`);
async function get(url){
  let response;
  if(process.env.HTTPS_PROXY){const require=createRequire(import.meta.url);const request=require(path.join(path.dirname(process.execPath),'node_modules/npm/node_modules/make-fetch-happen'));response=await request(url,{proxy:process.env.HTTPS_PROXY,ca:[...getCACertificates('default'),...getCACertificates('system')],timeout:300000,retry:0});}
  else response=await fetch(url,{signal:AbortSignal.timeout(300000)});
  if(!response.ok)throw new Error('HTTP '+response.status+' downloading '+new URL(url).pathname);
  return Buffer.from(await response.arrayBuffer());
}
async function verified(url,file,sha,git=false){
  const hash=bytes=>createHash(git?'sha1':'sha256').update(git?Buffer.concat([Buffer.from(`blob ${bytes.length}\0`),bytes]):bytes).digest('hex');
  const previous=await readFile(file).catch(()=>null);if(previous&&hash(previous)===sha)return;
  console.log('Downloading '+path.basename(file)+'...');const bytes=await get(url);if(hash(bytes)!==sha)throw new Error('Integrity check failed: '+path.basename(file));await writeFile(file,bytes);console.log('Verified '+path.basename(file));
}
async function run(executable,args){await new Promise((resolve,reject)=>{const child=spawn(executable,args,{windowsHide:true,shell:false,stdio:['ignore','inherit','inherit']});child.once('error',reject);child.once('close',code=>code===0?resolve():reject(new Error(path.basename(executable)+' failed: '+code)));});}
try{
  if(process.platform!=='win32'||process.arch!=='x64')throw new Error('Setup supports Windows x64 only');
  await mkdir(stage,{recursive:true});await mkdir(destination,{recursive:true});
  const python=path.join(destination,'python','python.exe');
  if(!existsSync(python)){
    const archive=path.join(stage,'python.tar.gz');
    await verified('https://github.com/astral-sh/python-build-standalone/releases/download/20261211/cpython-3.12.16%2B20261211-x86_64-pc-windows-msvc-install_only.tar.gz',archive,'f9dad5bbd14035202bf9598e2032ac15d3036b6ab3e1acaaa13d3f9986168b82');
    await run(path.join(process.env.SystemRoot||'C:\\Windows','System32','tar.exe'),['-xf',archive,'-C',destination]);
  }
  await run(python,['-m','pip','install','--disable-pip-version-check','--no-input','--index-url','https://pypi.org/simple','--cache-dir',path.join(destination,'.pip-cache'),'piper-tts[th]==1.9.1']);
  const base='https://huggingface.co/rhasspy/piper-voices/resolve/main/th/th_TH/tsync2/medium/';
  await verified(base+'th_TH-tsync2-medium.onnx',path.join(destination,'th_TH-tsync2-medium.onnx'),'9ffac13ddf0996c0016e0447c40017562221fd8ecd6f2a7682100d7b43d5aede');
  await verified(base+'th_TH-tsync2-medium.onnx.json',path.join(destination,'th_TH-tsync2-medium.onnx.json'),'c5fe9b5a7d7fbafe85a0ae0ca74bb0aead71bb0b',true);
  await verified(base+'MODEL_CARD',path.join(destination,'MODEL_CARD.txt'),'1efc099b859580dde608407e6bd3cce0da6e26bf',true);
  await run(python,['-c','import onnxruntime; onnxruntime.disable_telemetry_events(); import piper_tts, tltk; print("Thai voice dependencies imported")']);
  await writeFile(path.join(destination,'ready.json'),JSON.stringify({engine:'piper-tts',version:'1.9.1',voice:'th_TH-tsync2-medium'}));
  console.log('Thai voice installed locally. Runtime synthesis does not require network access.');
}catch(error){console.error('Thai voice setup failed:',error.message);process.exitCode=1;}
finally{if(path.dirname(path.resolve(stage))===path.join(root,'bin')&&path.basename(stage).startsWith('.tts-stage-'))await rm(stage,{recursive:true,force:true}).catch(()=>{});}
