import { createRequire } from 'node:module';
import { getCACertificates } from 'node:tls';
import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream, createReadStream, existsSync } from 'node:fs';
import { mkdir, writeFile, unlink, rename, rm } from 'node:fs/promises';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import path from 'node:path';

const project=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const root=path.join(project,'bin','jaitts');
const revision='c95d6594580d981470ddd278b4e887508cb13a87';
const uvVersion='0.13.15';
const uvSha='acd56d3aa1f34368c52f7f5d3230abdf3e17f43247c396c0096821f5219b5c6c';
export async function download(url,target,expected){
  if(expected&&existsSync(target)){
    const hash=createHash('sha256');for await(const bytes of createReadStream(target))hash.update(bytes);
    if(hash.digest('hex')===expected)return;
  }
  let response;
  if(process.env.HTTPS_PROXY){
    const require=createRequire(import.meta.url);
    const request=require(path.join(path.dirname(process.execPath),'node_modules/npm/node_modules/make-fetch-happen'));
    response=await request(url,{proxy:process.env.HTTPS_PROXY,ca:[...getCACertificates('default'),...getCACertificates('system')],timeout:300000,retry:0,headers:{'User-Agent':'AnyVDO'}});
  }else response=await fetch(url,{signal:AbortSignal.timeout(300000)});
  if(!response.ok)throw new Error(`Download failed: HTTP ${response.status}`);
  const hash=createHash('sha256'),temporary=target+'.partial';
  try{
    await pipeline(response.body?.getReader?Readable.fromWeb(response.body):response.body,new Transform({transform(chunk,encoding,done){hash.update(chunk);done(null,chunk);}}),createWriteStream(temporary,{flags:'w'}));
    const actual=hash.digest('hex');if(expected&&actual!==expected)throw new Error('SHA-256 mismatch');
    await rename(temporary,target);console.log(path.basename(target)+' SHA-256 '+actual);
  }finally{await unlink(temporary).catch(()=>{});}
}
async function extract(zip,destination){
  const script="$ErrorActionPreference='Stop';$d=[Console]::In.ReadToEnd()|ConvertFrom-Json;Add-Type -AssemblyName System.IO.Compression.FileSystem;[IO.Compression.ZipFile]::ExtractToDirectory($d.zip,$d.destination)";
  await new Promise((resolve,reject)=>{
    const child=spawn(path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe'),['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{windowsHide:true,shell:false,stdio:['pipe','inherit','inherit'],env:{...process.env,DOTNET_CLI_TELEMETRY_OPTOUT:'1',POWERSHELL_TELEMETRY_OPTOUT:'1',VSCMD_SKIP_SENDTELEMETRY:'1'}});
    child.on('error',reject);child.on('close',code=>code===0?resolve():reject(new Error('Archive extraction failed')));child.stdin.end(JSON.stringify({zip,destination}));
  });
}
export async function bootstrap(){
await mkdir(root,{recursive:true});
await writeFile(path.join(root,'certs.pem'),[...new Set([...getCACertificates('default'),...getCACertificates('system')])].join('\n'));
const uvZip=path.join(root,`uv-${uvVersion}.zip`);
await download(`https://github.com/astral-sh/uv/releases/download/${uvVersion}/uv-x86_64-pc-windows-msvc.zip`,uvZip,uvSha);
if(!existsSync(path.join(root,'tools','uv.exe')))await extract(uvZip,path.join(root,'tools'));
const repo=path.join(root,'repo'),marker=path.join(root,'source-revision.txt');
if(!existsSync(repo)){
  const zip=path.join(root,'source.zip'),stage=path.join(root,'.source-'+randomUUID());
  await download(`https://api.github.com/repos/aiunlocked1412/JaiTTS-Easy/zipball/${revision}`,zip,'9e80ad183a5e78e8c49fa9ff1b71b458d38d3b0b90aa4934eee1864641c3904f');
  try{
    await extract(zip,stage);
    const {readdir}=await import('node:fs/promises');const entries=await readdir(stage);
    if(entries.length!==1)throw new Error('Unexpected source archive');
    await rename(path.join(stage,entries[0]),repo);await writeFile(marker,revision);
  }finally{if(path.dirname(stage)===root)await rm(stage,{recursive:true,force:true});}
}
console.log('Portable uv and pinned JaiTTS source prepared. No model inference was run.');

}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))await bootstrap();
