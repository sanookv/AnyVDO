import test from 'node:test';
import assert from 'node:assert/strict';
import {LocalTranslator} from '../src/local-translator.mjs';

test('only local models are offered and structured Thai results preserve cue ids',async()=>{
  const calls=[];
  const translator=new LocalTranslator({fetcher:async(url,options)=>{
    calls.push({url,options});
    if(url.endsWith('/api/tags'))return {ok:true,json:async()=>({models:[{name:'local',size:100000000},{name:'remote:120b-cloud',size:100000000},{name:'remote-proxy',size:300},{name:'remote-hidden',size:100000000,remote_host:'example.com'}]})};
    if(url.endsWith('/api/show'))return {ok:true,json:async()=>({details:{format:'gguf'}})};
    return {ok:true,json:async()=>({message:{content:JSON.stringify({translations:[{id:1,text:'ขอบคุณ'},{id:0,text:'สวัสดี'}]})}})};
  }});
  assert.deepEqual((await translator.models()).map(m=>m.name),['local']);
  const result=await translator.translate([{id:0,text:'Hello'},{id:1,text:'Thank you'}],'local',new AbortController().signal);
  assert.deepEqual(result.map(x=>x.text),['สวัสดี','ขอบคุณ']);assert.ok(calls.every(c=>new URL(c.url).hostname==='127.0.0.1'));
  assert.equal(JSON.parse(calls.at(-1).options.body).stream,false);assert.ok(calls[1].url.endsWith('/api/show'));
});

test('cloud configuration and incomplete model responses are rejected before publishing captions',async()=>{
  const blocked=new LocalTranslator({fetcher:async()=>({ok:true,json:async()=>({remote_host:'https://cloud.example.com'})})});
  await assert.rejects(blocked.translate([{id:0,text:'Hello'}],'model',new AbortController().signal),/คลาวด์/);
  const incomplete=new LocalTranslator({fetcher:async url=>({ok:true,json:async()=>url.endsWith('/api/show')?{}:{message:{content:'{"translations":[]}'}}})});
  await assert.rejects(incomplete.translate([{id:0,text:'Hello'}],'local',new AbortController().signal),/ไม่ครบ/);
});
