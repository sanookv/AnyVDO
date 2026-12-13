(() => {
  const el=id=>document.getElementById(id);
  const node=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;};
  let session,health=null,sources=null,lastJobs='',starting=false,polling=false;
  function error(message=''){el('translation-error').textContent=message;el('translation-error').hidden=!message;}
  async function api(route,data){const r=await fetch(route,data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json','X-AnyVDO-Token':session.token},body:JSON.stringify(data)});const j=await r.json();if(!r.ok)throw new Error(j.error||'ทำงานไม่สำเร็จ');return j;}
  function controls(){
    el('translation-caption-label').hidden=el('translation-mode').value!=='file';
    const ready=health?.models?.length&&el('translation-source').value&&el('translation-model').value;
    const needsSpeech=el('translation-mode').value==='speech',needsVoice=el('translation-output').value==='both';
    el('translation-start').disabled=starting||!ready||(needsSpeech&&!health?.speech)||(needsVoice&&!health?.dubbing);
  }
  async function refreshHealth(){
    const button=el('translation-refresh');button.disabled=true;
    try{
      health=await api('/api/translations/status');const previous=el('translation-model').value;el('translation-model').replaceChildren();
      for(const model of health.models){const option=node('option','',`${model.name} · ${(model.size/1024**3).toFixed(1)} GB`);option.value=model.name;el('translation-model').append(option);}
      if(health.models.some(m=>m.name===previous))el('translation-model').value=previous;
      const text=[health.error||'Ollama พร้อมแปลในเครื่อง',health.speech?'Whisper พร้อมถอดเสียง':'ยังไม่มี Whisper: เปิด Setup-Speech.cmd',health.dubbing?'JaiTTS พร้อมสร้างเสียงจากตัวอย่างที่บันทึกไว้':health.voice?.accessRequired?'ติดตั้งไลบรารีแล้ว — ต้องรับสิทธิ์ OpenJaiTTS บน Hugging Face และเข้าสู่ระบบด้วย Login-HuggingFace.cmd':health.voice?.installed?'JaiTTS ติดตั้งแล้ว — บันทึกเสียงตัวอย่างก่อน':'ยังไม่ติดตั้ง JaiTTS — รัน Setup-JaiTTS.cmd'];
      el('translation-health').textContent=text.join('\n');controls();
    }catch(e){el('translation-health').textContent=e.message;error(e.message);}
    finally{button.disabled=false;}
  }
  function link(job,kind,label){const a=node('a','small-button',label);a.href=`/api/translations/${job.id}/${kind}?token=${encodeURIComponent(session.token)}`;if(kind==='video'){a.target='_blank';a.rel='noopener';}return a;}
  function render(jobs){
    const value=JSON.stringify(jobs);if(value===lastJobs)return;lastJobs=value;const box=el('translation-jobs');box.replaceChildren();
    if(!jobs.length)box.append(node('p','helper','ยังไม่มีงานแปล เลือกวิดีโอด้านบนเพื่อเริ่ม'));
    for(const job of jobs){
      const card=node('article','job'),head=node('div','job-top');head.append(node('strong','job-info',job.title),node('span','job-status',job.phase));card.append(head);
      card.append(node('p','job-detail',`${job.model} · ${job.output==='both'?'ซับไทย + พากย์ไทย':'ซับไทย'}`));
      if(['queued','processing'].includes(job.status)){const bar=node('progress','editor-progress');bar.max=100;bar.value=job.percent||0;card.append(bar);}
      if(job.error)card.append(node('p','job-error',job.error));
      const actions=node('div','editor-actions');
      if(job.status==='completed'){
        actions.append(link(job,'srt','ดาวน์โหลดซับไทย SRT'),link(job,'english','ซับอังกฤษ'));
        if(job.voiceFile)actions.append(link(job,'audio','ดาวน์โหลดเสียงไทย WAV'));
        if(job.dubbedVideo)actions.append(link(job,'video','ดูวิดีโอพากย์ไทย'));
        const inspect=node('button','small-button','ดูคำแปล');inspect.addEventListener('click',async()=>{
          try{const result=await api(`/api/translations/${job.id}/result?token=${encodeURIComponent(session.token)}`);const table=node('div','translation-cues');for(let i=0;i<Math.min(100,result.english.length);i++){const row=node('div','translation-cue');row.append(node('span','job-detail',result.english[i].text),node('p','',result.thai[i].text));table.append(row);}if(result.english.length>100)table.append(node('p','helper','แสดง 100 ช่วงแรก ดาวน์โหลด SRT เพื่ออ่านทั้งหมด'));card.querySelector?.('.translation-cues')?.remove();card.append(table);inspect.disabled=true;}catch(e){error(e.message);}
        });actions.append(inspect);
        const open=node('button','small-button','แสดงไฟล์ซับ');open.addEventListener('click',()=>api(`/api/translations/${job.id}/open`,{}).catch(e=>error(e.message)));actions.append(open);
      }else if(['queued','processing'].includes(job.status)){
        const cancel=node('button','small-button','ยกเลิก');cancel.addEventListener('click',async()=>{try{await api(`/api/translations/${job.id}/cancel`,{});await poll();}catch(e){error(e.message);}});actions.append(cancel);
      }
      card.append(actions);
      if(job.dubbedVideo){const video=node('video','translation-video');video.controls=true;video.preload='none';video.src=`/api/translations/${job.id}/video?token=${encodeURIComponent(session.token)}`;const track=document.createElement('track');track.kind='subtitles';track.srclang='th';track.label='ภาษาไทย';track.default=true;track.src=`/api/translations/${job.id}/vtt?token=${encodeURIComponent(session.token)}`;video.append(track);card.append(video);}
      box.append(card);
    }
  }
  async function poll(){if(polling)return;polling=true;try{const state=await api('/api/translations');if(JSON.stringify(state.sources)!==JSON.stringify(sources)){const selected=el('translation-source').value;sources=state.sources;el('translation-source').replaceChildren();const first=node('option','',sources.length?'เลือกวิดีโอ YouTube…':'ยังไม่มีวิดีโอ YouTube ที่ดาวน์โหลดสำเร็จ');first.value='';el('translation-source').append(first);for(const source of sources){const option=node('option','',source.title);option.value=source.id;el('translation-source').append(option);}el('translation-source').value=selected;}render(state.jobs);controls();}finally{polling=false;}}
  for(const id of ['translation-source','translation-model','translation-mode','translation-output','translation-caption'])el(id).addEventListener('change',controls);
  el('translation-refresh').addEventListener('click',refreshHealth);
  el('jai-save').addEventListener('click',async()=>{
    const button=el('jai-save');button.disabled=true;error();
    try{await api('/api/translations/voice',{referencePath:el('jai-reference').value,text:el('jai-text').value,device:el('jai-device').value,nfe:Number(el('jai-nfe').value)});el('jai-status').textContent='บันทึกเสียงตัวอย่างแล้ว';await refreshHealth();}catch(e){error(e.message);el('jai-status').textContent=e.message;}finally{button.disabled=false;}
  });
  document.addEventListener('anyvdo-translate',async event=>{await poll();el('translation-source').value=event.detail;controls();el('translations').scrollIntoView({behavior:'smooth'});});
  el('translation-start').addEventListener('click',async()=>{
    if(starting)return;starting=true;controls();error();
    try{
      const mode=el('translation-mode').value;let captionText;
      if(mode==='file'){const file=el('translation-caption').files[0];if(!file||file.size>4*1024*1024)throw new Error('เลือกไฟล์ SRT / VTT ขนาดไม่เกิน 4 MB');captionText=await file.text();}
      await api('/api/translations',{sourceId:el('translation-source').value,model:el('translation-model').value,captionMode:mode,output:el('translation-output').value,captionText});await poll();
    }catch(e){error(e.message);}finally{starting=false;controls();}
  });
  (async()=>{try{session=await api('/api/session');if(!session.features?.localTranslations)throw new Error('กรุณาปิดหน้าต่างคำสั่ง AnyVDO แล้วเปิด Start-AnyVDO.cmd ใหม่ จากนั้นกด Ctrl+F5 เพื่อใช้ระบบแปล');await Promise.all([poll(),refreshHealth()]);setInterval(()=>poll().catch(()=>{}),1500);}catch(e){el('translation-health').textContent=e.message;error(e.message);}})();
})();
