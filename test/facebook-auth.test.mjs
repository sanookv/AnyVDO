import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,rm,writeFile,mkdir} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {FacebookSessions} from '../src/facebook-sessions.mjs';
import {facebookTarget,sanitizeFacebookCookies} from '../public/facebook-cookies.js';
import {VideoEngine} from '../src/engine.mjs';
import {DownloadQueue} from '../src/queue.mjs';
import {createApp} from '../server.mjs';
import http from 'node:http';
import {existsSync} from 'node:fs';
import {runTool} from '../src/engine.mjs';

const url='https://www.facebook.com/reel/123456789';
const secret='FAKE_FACEBOOK_SESSION_VALUE';
const cookies=`# Netscape HTTP Cookie File\n#HttpOnly_.facebook.com\tTRUE\t/\tFALSE\t0\txs\t${secret}\n.facebook.com\tTRUE\t/\tTRUE\t0\tc_user\t123456789\n.example.com\tTRUE\t/\tTRUE\t0\tother\tOTHER_SITE_SECRET\n`;

test('cookie filter keeps only Facebook, enforces HTTPS transport and rejects unrelated destinations',()=>{
  const filtered=sanitizeFacebookCookies(cookies);assert.ok(filtered.includes(secret));assert.ok(!filtered.includes('OTHER_SITE_SECRET'));assert.ok(filtered.includes('/\tTRUE\t0\txs'));
  for(const target of ['http://facebook.com/reel/1','https://facebook.com.evil.test/1','https://youtube.com/1','https://user:pass@facebook.com/1'])assert.throws(()=>facebookTarget(target));
  assert.throws(()=>sanitizeFacebookCookies('not a cookie file'));assert.throws(()=>sanitizeFacebookCookies('# Netscape HTTP Cookie File\n.example.com\tTRUE\t/\tTRUE\t0\tx\ty'));
  assert.throws(()=>sanitizeFacebookCookies('# Netscape HTTP Cookie File\n.facebook.com\tTRUE\t/\tTRUE\t1\txs\texpired'));
});

test('sessions are URL-bound, expire and remove temporary jars even on failure without exposing values',async t=>{
  const directory=await mkdtemp(path.join(os.tmpdir(),'anyvdo-fb-'));let now=Date.now();const sessions=new FacebookSessions(directory,{now:()=>now,ttl:60000});
  t.after(async()=>{sessions.clear();await rm(directory,{recursive:true,force:true});});
  const entry=sessions.add(cookies,url);assert.ok(!JSON.stringify(entry).includes(secret));
  await assert.rejects(sessions.withFile(entry.id,'https://www.facebook.com/reel/999',()=>{}));
  let temporary;
  await assert.rejects(sessions.withFile(entry.id,url,async file=>{temporary=file;assert.ok((await readFile(file,'utf8')).includes(secret));throw new Error('Rejected '+secret);}),error=>error.message.includes('[redacted]')&&!error.message.includes(secret));
  await assert.rejects(readFile(temporary));assert.equal((await readdir(directory)).length,0);
  now+=60001;assert.throws(()=>sessions.get(entry.id,url),/หมดอายุ/);
});

test('inspect and download use separate temporary jars; history never contains the credential handle or cookies',async t=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'anyvdo-fb-engine-')),directory=path.join(root,'downloads');await mkdir(directory);
  let jar,observed=0;const engine=new VideoEngine(path.join(root,'bin'),{run:async(executable,args,options)=>{
    assert.equal(args.at(-2),'--');assert.equal(args.at(-1),url);jar=args[args.indexOf('--cookies')+1];
    const text=await readFile(jar,'utf8');assert.ok(text.includes(secret));assert.ok(!text.includes('OTHER_SITE_SECRET'));assert.ok(!args.join(' ').includes(secret));observed++;
    if(args.includes('--dump-single-json'))return JSON.stringify({title:'Fixture',formats:[]});
    const file=path.join(directory,'fixture.mp4');await writeFile(file,'fixture');options.onLine('__FILE__'+JSON.stringify(file));return '';
  }});
  const queue=new DownloadQueue(engine,path.join(root,'history.json'));t.after(async()=>{await queue.close();await rm(root,{recursive:true,force:true});});
  const session=engine.importFacebookCookies(cookies,url);await engine.inspect(url,'website',{facebookSessionId:session.id});await assert.rejects(readFile(jar));
  const job=queue.add({url,title:'Fixture',mode:'website',quality:'best',directory},{facebookSessionId:session.id});
  while(queue.active)await new Promise(resolve=>setTimeout(resolve,5));await queue.save();assert.equal(job.status,'completed',job.error);assert.equal(observed,2);await assert.rejects(readFile(jar));
  const stored=await readFile(path.join(root,'history.json'),'utf8');assert.ok(!stored.includes(session.id));assert.ok(!stored.includes(secret));assert.equal(job.facebookSessionId,undefined);assert.equal(job.authenticated,true);
});

test('Facebook import requires the app token and returns no cookie data',async t=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'anyvdo-fb-api-')),engine=new VideoEngine(path.join(root,'bin'));
  const {server,queue,editor,translations}=await createApp({appRoot:root,engine});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{await queue.close();await translations.close();await editor.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await rm(root,{recursive:true,force:true});});
  const base=`http://127.0.0.1:${server.address().port}`,session=await(await fetch(base+'/api/session')).json();
  const post=token=>fetch(base+'/api/auth/facebook',{method:'POST',headers:{'Content-Type':'application/json','X-AnyVDO-Token':token},body:JSON.stringify({url,cookies})});
  assert.equal((await post('bad')).status,403);const response=await post(session.token);assert.equal(response.status,201);const text=await response.text();assert.ok(!text.includes(secret));assert.ok(!text.includes('cookies'));assert.ok(JSON.parse(text).id);
});

test('closing an authenticated queue waits until its temporary cookie file is removed',async t=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'anyvdo-fb-close-'));let file;
  const engine=new VideoEngine(path.join(root,'bin'),{run:async(executable,args,{signal})=>{
    file=args[args.indexOf('--cookies')+1];await new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(new Error('cancelled')),{once:true}));
  }});
  const queue=new DownloadQueue(engine,path.join(root,'history.json'));t.after(async()=>{await queue.close();await rm(root,{recursive:true,force:true});});
  const session=engine.importFacebookCookies(cookies,url);queue.add({url,title:'fixture',mode:'website',quality:'best',directory:path.join(root,'downloads')},{facebookSessionId:session.id});
  while(!file)await new Promise(resolve=>setTimeout(resolve,5));await queue.close();await assert.rejects(readFile(file));assert.equal(queue.active,null);assert.equal(engine.facebookSessions.sessions.size,0);
});

test('native yt-dlp accepts the filtered Netscape file and never sends Facebook cookies to a local fixture',{skip:!existsSync(path.resolve('bin/yt-dlp.exe'))},async t=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'anyvdo-fb-native-')),file=path.join(root,'fake.cookies.txt');await writeFile(file,sanitizeFacebookCookies(cookies));
  const requests=[];const fixture=Buffer.concat([Buffer.from([0,0,0,24]),Buffer.from('ftypmp42'),Buffer.alloc(8192)]);
  const server=http.createServer((req,res)=>{requests.push(req.headers.cookie);res.writeHead(200,{'Content-Type':'video/mp4','Content-Length':fixture.length});res.end(req.method==='HEAD'?undefined:fixture);});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await rm(root,{recursive:true,force:true});});
  const info=JSON.parse(await runTool(path.resolve('bin/yt-dlp.exe'),['--ignore-config','--no-plugin-dirs','--cookies',file,'--skip-download','--dump-single-json','--',`http://127.0.0.1:${server.address().port}/fixture.mp4`]));
  assert.ok(info.url);assert.ok(requests.length);assert.ok(requests.every(cookie=>cookie===undefined));
});
