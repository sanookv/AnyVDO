import { createRequire } from 'node:module';
import { getCACertificates } from 'node:tls';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),destination=path.join(root,'bin','whisper');
const stage=path.join(root,'bin',`.whisper-stage-${randomUUID()}`);
const packages=[
  {file:'whisper.zip',url:'https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip',sha:'ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b'},
  {file:'ggml-base.en.bin',url:'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin',sha:'a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002'}
];
async function download(url){
  if(process.env.HTTPS_PROXY){
    const require=createRequire(import.meta.url);
    const request=require(path.join(path.dirname(process.execPath),'node_modules/npm/node_modules/make-fetch-happen'));
    return request(url,{proxy:process.env.HTTPS_PROXY,ca:[...getCACertificates('default'),...getCACertificates('system')],timeout:300000,retry:0});
  }
  return fetch(url,{signal:AbortSignal.timeout(300000)});
}
try{
  if(process.platform!=='win32'||process.arch!=='x64')throw new Error('Setup supports Windows x64 only');
  await mkdir(stage,{recursive:true});await mkdir(destination,{recursive:true});
  for(const item of packages){
    const target=item.file.endsWith('.bin')?path.join(destination,item.file):path.join(stage,item.file);
    const previous=await readFile(target).catch(()=>null);
    if(previous&&createHash('sha256').update(previous).digest('hex')===item.sha){console.log(item.file+': already verified');continue;}
    console.log('Downloading '+item.file+' from its official source...');
    const response=await download(item.url);if(!response.ok)throw new Error('HTTP '+response.status+' for '+item.file);
    const bytes=Buffer.from(await response.arrayBuffer());
    if(createHash('sha256').update(bytes).digest('hex')!==item.sha)throw new Error('SHA-256 mismatch: '+item.file);
    await writeFile(target,bytes);console.log(item.file+': SHA-256 verified ('+bytes.length+' bytes)');
  }
  const script=`$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; $d=[Console]::In.ReadToEnd()|ConvertFrom-Json; Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::ExtractToDirectory($d.zip,$d.unpack); $files=[IO.Directory]::GetFiles($d.unpack,'whisper-cli.exe',[IO.SearchOption]::AllDirectories); if($files.Count -eq 0){throw 'whisper-cli.exe missing'}; $cliDir=[IO.Path]::GetDirectoryName($files[0]); foreach($file in [IO.Directory]::GetFiles($cliDir)){if([IO.Path]::GetExtension($file) -in '.exe','.dll'){[IO.File]::Copy($file,[IO.Path]::Combine($d.destination,[IO.Path]::GetFileName($file)),$true)}}; Write-Output 'Whisper tools installed'`;
  await new Promise((resolve,reject)=>{
    const child=spawn(path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe'),['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{windowsHide:true,shell:false,stdio:['pipe','inherit','inherit']});
    child.on('error',reject);child.on('close',code=>code===0?resolve():reject(new Error('Unpack failed: '+code)));
    child.stdin.end(JSON.stringify({zip:path.join(stage,'whisper.zip'),unpack:path.join(stage,'unpacked'),destination}));
  });
  console.log('Offline English speech recognition is ready. No audio is uploaded.');
}catch(error){console.error('Speech setup failed:',error.message);process.exitCode=1;}
finally{
  if(path.dirname(path.resolve(stage))===path.join(root,'bin')&&path.basename(stage).startsWith('.whisper-stage-'))await rm(stage,{recursive:true,force:true}).catch(()=>{});
}
