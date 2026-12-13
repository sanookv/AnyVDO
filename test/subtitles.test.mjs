import test from 'node:test';
import assert from 'node:assert/strict';
import {parseSubtitles,parseYouTubeCaptions,toSrt,toVtt,subtitleBatches} from '../src/subtitles.mjs';
import {youtubeUrl} from '../src/translations.mjs';

test('subtitle import handles SRT, VTT, entities, timing and rolling caption duplicates',()=>{
  const cues=parseSubtitles('\ufeff1\r\n00:00:01,250 --> 00:00:02,500\r\n<b>Hello</b> &amp; welcome\r\n\r\n2\r\n00:00:03,000 --> 00:00:04,000\r\nGoodbye\r\n');
  assert.equal(cues[0].start,1.25);assert.equal(cues[0].text,'Hello & welcome');assert.ok(toSrt(cues).includes('00:00:01,250'));
  const vtt=toVtt(cues);assert.ok(vtt.startsWith('WEBVTT'));assert.equal(parseSubtitles(vtt)[0].text,'Hello & welcome');
  const youtube=parseYouTubeCaptions(JSON.stringify({events:[{tStartMs:0,dDurationMs:1500,segs:[{utf8:'Hello'}]},{tStartMs:500,dDurationMs:1500,segs:[{utf8:'Hello'}]},{tStartMs:1800,dDurationMs:1000,segs:[{utf8:'World'}]}]}));
  assert.equal(youtube.length,2);assert.equal(youtube[0].end,1.8);
  assert.equal(subtitleBatches(Array.from({length:25},(_,i)=>({text:'Cue '+i}))).length,3);
  assert.throws(()=>parseSubtitles('not captions'));assert.throws(()=>parseSubtitles('1\n00:99:01,000 --> 00:99:02,000\nInvalid'));
});

test('YouTube sources are canonicalized and other hosts or malformed ids are rejected',()=>{
  assert.equal(youtubeUrl('https://youtu.be/abcdefghijk?t=4'),'https://www.youtube.com/watch?v=abcdefghijk');
  assert.equal(youtubeUrl('https://www.youtube.com/shorts/abcdefghijk'),'https://www.youtube.com/watch?v=abcdefghijk');
  for(const url of ['https://youtube.com.attacker.test/watch?v=abcdefghijk','https://example.com/abcdefghijk','file:///video','https://youtube.com/watch?v=short'])assert.throws(()=>youtubeUrl(url));
});
