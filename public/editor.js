(() => {
  const el=id=>document.getElementById(id), video=el('editor-video');
  let session, sources=[], clips=[], selected=null, generation=0, saveTimer, busy=false, polling=false, exportSnapshot='';
  const meta=new Map();
  let undoStack=[],redoStack=[];
  function checkpoint(){undoStack.push({clips:structuredClone(clips),selected});if(undoStack.length>50)undoStack.shift();redoStack=[];}
  function restore(from,to){if(!from.length)return;to.push({clips:structuredClone(clips),selected});const previous=from.pop();clips=previous.clips;select(previous.selected);save();}
  const node=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e;};
  const current=()=>clips.find(c=>c.key===selected);
  function error(text=''){el('editor-error').textContent=text;el('editor-error').hidden=!text;}
  function time(value){const n=Math.max(0,Number(value)||0);return `${String(Math.floor(n/60)).padStart(2,'0')}:${(n%60).toFixed(2).padStart(5,'0')}`;}
  async function api(route,data){
    const response=await fetch(route,data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json','X-AnyVDO-Token':session.token},body:JSON.stringify(data)});
    const result=await response.json();if(!response.ok)throw new Error(result.error||'ทำงานไม่สำเร็จ');return result;
  }
  function settings(){return {clips:clips.map(({sourceId,start,end,speed,volume,muted})=>({sourceId,start,end,speed,volume,muted})),ratio:el('editor-ratio').value,resolution:Number(el('editor-resolution').value),fit:el('editor-fit').value,directory:el('editor-directory').value.trim(),fileName:el('editor-name').value.trim()};}
  function save(){
    clearTimeout(saveTimer);el('editor-save-status').textContent='ยังไม่บันทึก';
    saveTimer=setTimeout(async()=>{try{await api('/api/editor/draft',settings());el('editor-save-status').textContent='บันทึกร่างแล้ว';}catch(e){el('editor-save-status').textContent='บันทึกร่างไม่ได้';error(e.message);}},500);
  }
  function timeline(){
    el('editor-undo').disabled=!undoStack.length;el('editor-redo').disabled=!redoStack.length;
    const track=el('editor-timeline');track.replaceChildren();
    if(!clips.length)track.append(node('p','editor-empty-track','เพิ่มคลิปจากประวัติหรือนำเข้าไฟล์เพื่อเริ่มตัดต่อ'));
    clips.forEach((clip,index)=>{
      const card=node('div',`editor-tile${clip.key===selected?' selected':''}`),pick=node('button','editor-tile-select');
      pick.append(node('span','editor-tile-number',String(index+1)),node('strong','',clip.title),node('span','',`${time(clip.start)} – ${time(clip.end)} · ${clip.speed}×${clip.muted?' · ปิดเสียง':''}`));
      pick.setAttribute('aria-pressed',String(clip.key===selected));pick.addEventListener('click',()=>select(clip.key));card.append(pick);
      const tools=node('div','editor-tile-tools');
      for(const [label,offset] of [['←',-1],['→',1]]){const button=node('button','small-button',label);button.title=offset<0?'เลื่อนไปก่อนหน้า':'เลื่อนไปถัดไป';button.disabled=index+offset<0||index+offset>=clips.length;button.addEventListener('click',()=>{checkpoint();[clips[index],clips[index+offset]]=[clips[index+offset],clips[index]];timeline();save();});tools.append(button);}
      card.append(tools);track.append(card);
    });
    const length=clips.reduce((s,c)=>s+(c.end-c.start)/c.speed,0);
    el('editor-total').textContent=`${clips.length} คลิป · ${time(length)}`;el('editor-export').disabled=!clips.length||busy;
  }
  function inspector(){
    const clip=current();el('editor-controls').disabled=!clip;el('editor-play').disabled=!clip;
    el('editor-clip-title').textContent=clip?.title||'เลือกคลิปในไทม์ไลน์';
    if(!clip)return;
    for(const [id,value] of [['editor-in',clip.start],['editor-out',clip.end],['editor-in-range',clip.start],['editor-out-range',clip.end],['editor-speed',clip.speed],['editor-volume',Math.round(clip.volume*100)]])el(id).value=value;
    el('editor-in-range').max=clip.duration;el('editor-out-range').max=clip.duration;el('editor-in').max=clip.duration;el('editor-out').max=clip.duration;
    el('editor-mute').checked=clip.muted;video.playbackRate=clip.speed;video.muted=clip.muted;video.volume=Math.min(1,clip.volume);
  }
  async function select(key){
    selected=key;const clip=current();const version=++generation;video.pause();video.removeAttribute('src');video.load();
    timeline();inspector();if(!clip){el('editor-video-empty').hidden=false;el('editor-video-empty').textContent='เลือกคลิปเพื่อเริ่มตัดต่อ';el('editor-preview-status').textContent='';return;}
    el('editor-preview-status').textContent='กำลังเตรียมพรีวิว…';el('editor-video-empty').hidden=false;el('editor-video-empty').textContent='กำลังเตรียมพรีวิว…';
    try{
      await api(`/api/editor/sources/${clip.sourceId}/preview`,{});
      while(version===generation){
        const result=await api(`/api/editor/sources/${clip.sourceId}/preview-status`,{});
        if(result.status==='ready'){
          video.src=`/api/editor/sources/${clip.sourceId}/media?token=${encodeURIComponent(session.token)}`;
          video.addEventListener('loadedmetadata',()=>{if(version===generation){video.currentTime=clip.start;inspector();}},{once:true});
          el('editor-video-empty').hidden=true;el('editor-preview-status').textContent='พรีวิวพร้อม · เลือกจุดเล่นแล้วกดแบ่งคลิปได้';return;
        }
        if(result.status==='failed')throw new Error(result.error||'เตรียมพรีวิวไม่สำเร็จ');
        await new Promise(resolve=>setTimeout(resolve,1000));
      }
    }catch(e){if(version===generation){error(e.message);el('editor-preview-status').textContent='พรีวิวไม่พร้อม';el('editor-video-empty').textContent='พรีวิวไม่พร้อม';}}
  }
  async function info(id){if(!meta.has(id))meta.set(id,await api(`/api/editor/sources/${id}/inspect`,{}));return meta.get(id);}
  async function add(id){
    if(!id||busy)return;if(clips.length>=30){error('เพิ่มได้สูงสุด 30 คลิป');return;}
    busy=true;el('editor-add').disabled=true;error();
    try{const source=await info(id);const clip={key:crypto.randomUUID(),sourceId:id,title:source.title,duration:source.duration,start:0,end:source.duration,speed:1,volume:1,muted:false};checkpoint();clips.push(clip);void select(clip.key);save();}
    catch(e){error(e.message);}finally{busy=false;el('editor-add').disabled=false;timeline();}
  }
  el('editor-add').addEventListener('click',()=>add(el('editor-source').value));
  document.addEventListener('anyvdo-edit',event=>add(event.detail));
  for(const id of ['editor-in','editor-out','editor-in-range','editor-out-range','editor-speed','editor-volume','editor-mute'])el(id).addEventListener('change',()=>{
    const clip=current();if(!clip)return;
    const start=Number(el(id==='editor-in-range'?'editor-in-range':'editor-in').value),end=Number(el(id==='editor-out-range'?'editor-out-range':'editor-out').value),speed=Number(el('editor-speed').value),volume=Number(el('editor-volume').value)/100;
    if(![start,end,speed,volume].every(Number.isFinite)||start<0||end>clip.duration||end-start<0.1||volume<0||volume>2){error('ช่วงตัดต้องยาวอย่างน้อย 0.1 วินาที และอยู่ภายในคลิป ระดับเสียง 0–200%');inspector();return;}
    checkpoint();Object.assign(clip,{start,end,speed,volume,muted:el('editor-mute').checked});error();inspector();timeline();save();
    if(id.includes('in'))video.currentTime=start;else if(id.includes('out'))video.currentTime=end;
  });
  video.addEventListener('timeupdate',()=>{el('editor-playhead').textContent=time(video.currentTime);const clip=current();if(clip&&!video.paused&&video.currentTime>=clip.end)video.pause();});
  video.addEventListener('play',()=>{const clip=current();if(clip&&(video.currentTime<clip.start||video.currentTime>=clip.end))video.currentTime=clip.start;});
  video.addEventListener('error',()=>{if(video.getAttribute('src'))error('เล่นพรีวิวไม่ได้ กรุณาเลือกคลิปอีกครั้ง');});
  el('editor-play').addEventListener('click',async()=>{const clip=current();if(!clip||!video.getAttribute('src'))return;video.currentTime=clip.start;try{await video.play();}catch(e){error(e.message);}});
  el('editor-split').addEventListener('click',()=>{
    const clip=current(),point=video.currentTime;if(!clip)return;
    if(clips.length>=30){error('เพิ่มได้สูงสุด 30 คลิป');return;}
    if(point-clip.start<0.1||clip.end-point<0.1){error('เลือกจุดแบ่งให้แต่ละส่วนยาวอย่างน้อย 0.1 วินาที');return;}
    checkpoint();const right={...clip,key:crypto.randomUUID(),start:point};clip.end=point;clips.splice(clips.indexOf(clip)+1,0,right);inspector();timeline();save();error();
  });
  el('editor-duplicate').addEventListener('click',()=>{const clip=current();if(!clip)return;if(clips.length>=30){error('เพิ่มได้สูงสุด 30 คลิป');return;}checkpoint();clips.splice(clips.indexOf(clip)+1,0,{...clip,key:crypto.randomUUID()});timeline();save();});
  el('editor-remove').addEventListener('click',()=>{const clip=current();if(!clip)return;checkpoint();const index=clips.indexOf(clip);clips.splice(index,1);select(clips[Math.min(index,clips.length-1)]?.key||null);save();});
  el('editor-undo').addEventListener('click',()=>restore(undoStack,redoStack));
  el('editor-redo').addEventListener('click',()=>restore(redoStack,undoStack));
  for(const id of ['editor-ratio','editor-resolution','editor-fit','editor-directory','editor-name'])el(id).addEventListener('change',save);
  const folderDialog=el('folder-browser');let folderLocation=null,folderGeneration=0,folderTarget='editor-directory',folderStatus='editor-folder-status';
  async function browseDirectory(directory){
    const version=++folderGeneration;folderLocation=null;
    el('folder-browser-select').disabled=true;el('folder-browser-up').disabled=true;
    el('folder-browser-message').textContent='กำลังอ่านโฟลเดอร์…';el('folder-browser-folders').replaceChildren();
    try{
      const result=await api('/api/editor/directories',{directory});
      if(version!==folderGeneration||!folderDialog.open)return;
      folderLocation=result;el('folder-browser-path').value=result.directory;
      el('folder-browser-up').disabled=!result.parent;el('folder-browser-select').disabled=false;
      el('folder-browser-roots').replaceChildren();
      for(const root of result.roots){const button=node('button','small-button',root);button.type='button';button.addEventListener('click',()=>browseDirectory(root));el('folder-browser-roots').append(button);}
      for(const folder of result.folders){const button=node('button','folder-browser-entry',`📁 ${folder.name}`);button.type='button';button.addEventListener('click',()=>browseDirectory(folder.path));el('folder-browser-folders').append(button);}
      el('folder-browser-message').textContent=result.folders.length?`${result.folders.length} โฟลเดอร์ย่อย · กดเลือกโฟลเดอร์นี้เพื่อยืนยัน`:'โฟลเดอร์นี้ไม่มีโฟลเดอร์ย่อย สามารถเลือกตำแหน่งนี้ได้';
    }catch(e){if(version===folderGeneration)el('folder-browser-message').textContent=`เปิดโฟลเดอร์ไม่ได้: ${e.message} หากเพิ่งอัปเดต ให้ปิดหน้าต่างคำสั่ง AnyVDO แล้วเปิดใหม่` ;}
  }
  function openFolderBrowser(target,status,title){
    folderTarget=target;folderStatus=status;
    el('folder-browser-title').textContent=title;
    el(folderStatus).textContent='';el('folder-browser-path').value=el(folderTarget).value.trim();
    folderDialog.returnValue='';
    if(!folderDialog.open)folderDialog.showModal();
    void browseDirectory(el(folderTarget).value.trim());
  }
  el('editor-choose-directory').addEventListener('click',()=>{error();openFolderBrowser('editor-directory','editor-folder-status','เลือกโฟลเดอร์ส่งออก');});
  el('choose-directory').addEventListener('click',()=>openFolderBrowser('directory','directory-status','เลือกโฟลเดอร์ปลายทางดาวน์โหลด'));
  el('folder-browser-form').addEventListener('submit',event=>{event.preventDefault();void browseDirectory(el('folder-browser-path').value.trim());});
  el('folder-browser-up').addEventListener('click',()=>{if(folderLocation?.parent)void browseDirectory(folderLocation.parent);});
  el('folder-browser-select').addEventListener('click',()=>{
    if(!folderLocation)return;
    el(folderTarget).value=folderLocation.directory;
    el(folderTarget).dispatchEvent(new Event('change',{bubbles:true}));
    folderDialog.close('selected');
    el(folderStatus).textContent='เลือกโฟลเดอร์แล้ว';
  });
  for(const id of ['folder-browser-close','folder-browser-cancel'])el(id).addEventListener('click',()=>folderDialog.close('cancelled'));
  folderDialog.addEventListener('close',()=>{folderGeneration++;if(folderDialog.returnValue!=='selected')el(folderStatus).textContent='ยกเลิกการเลือกโฟลเดอร์ ใช้ตำแหน่งเดิม';});
  el('editor-file').addEventListener('change',async()=>{
    const file=el('editor-file').files[0];if(!file)return;if(file.size>2*1024**3){error('นำเข้าได้ไม่เกิน 2 GB');return;}
    el('editor-preview-status').textContent='กำลังนำเข้าไฟล์…';el('editor-file').disabled=true;error();
    try{const response=await fetch(`/api/editor/import?name=${encodeURIComponent(file.name)}`,{method:'POST',headers:{'Content-Type':'application/octet-stream','X-AnyVDO-Token':session.token},body:file});const result=await response.json();if(!response.ok)throw new Error(result.error||'นำเข้าไม่สำเร็จ');await poll();await add(result.id);}
    catch(e){error(e.message);}finally{el('editor-file').disabled=false;el('editor-file').value='';}
  });
  el('editor-export').addEventListener('click',async()=>{
    if(busy||!clips.length)return;busy=true;timeline();error();
    try{clearTimeout(saveTimer);await api('/api/editor/draft',settings());await api('/api/editor/export',settings());await poll();}
    catch(e){error(e.message);}finally{busy=false;timeline();}
  });
  function exportsList(jobs){
    const serialized=JSON.stringify(jobs);if(serialized===exportSnapshot)return;exportSnapshot=serialized;
    const container=el('editor-exports');container.replaceChildren();
    jobs.forEach(job=>{
      const card=node('article','job'),head=node('div','job-top');head.append(node('strong','job-info',job.fileName||`ส่งออก ${job.clips?.length||0} คลิป · ${job.ratio}`),node('span','job-status',job.phase));card.append(head);
      if(['queued','exporting'].includes(job.status)){const bar=node('progress','editor-progress');bar.max=100;bar.value=job.percent||0;card.append(bar);}
      if(job.file)card.append(node('div','job-detail',job.file));if(job.error)card.append(node('p','job-error',job.error));
      const controls=node('div','editor-actions');
      if(job.status==='completed'){
        const watch=node('a','small-button','ดูวิดีโอที่ส่งออก');watch.href=`/api/editor/exports/${job.id}/media?token=${encodeURIComponent(session.token)}`;watch.target='_blank';watch.rel='noopener';controls.append(watch);
        const open=node('button','small-button','แสดงไฟล์');open.addEventListener('click',async()=>{try{await api(`/api/editor/exports/${job.id}/open`,{});}catch(e){error(e.message);}});controls.append(open);
      }else if(['queued','exporting'].includes(job.status)){
        const cancel=node('button','small-button','ยกเลิก');cancel.addEventListener('click',async()=>{try{await api(`/api/editor/exports/${job.id}/cancel`,{});await poll();}catch(e){error(e.message);}});controls.append(cancel);
      }
      card.append(controls);container.append(card);
    });
  }
  async function poll(){
    if(polling)return;polling=true;
    try{const state=await api('/api/editor');if(JSON.stringify(state.sources)!==JSON.stringify(sources)){sources=state.sources;const value=el('editor-source').value;el('editor-source').replaceChildren();const empty=node('option','','เลือกคลิปจากประวัติ…');empty.value='';el('editor-source').append(empty);for(const source of sources){const option=node('option','',source.title);option.value=source.id;el('editor-source').append(option);}el('editor-source').value=value;}exportsList(state.exports);return state;}
    finally{polling=false;}
  }
  async function start(){
    try{
      session=await api('/api/session');el('editor-directory').value=session.defaultDirectory+'\\edited';el('editor-name').value='AnyVDO-edit';
      if(session.version&&!session.features?.directoryBrowser)error('เซิร์ฟเวอร์ยังเป็นรุ่นเก่า กรุณาปิดหน้าต่างคำสั่ง AnyVDO แล้วเปิด Start-AnyVDO.cmd ใหม่ ก่อนกด Ctrl+F5');
      const state=await poll();
      if(state.draft){for(const [id,key]of [['editor-ratio','ratio'],['editor-resolution','resolution'],['editor-fit','fit'],['editor-directory','directory']])el(id).value=state.draft[key];
        el('editor-name').value=state.draft.fileName||'AnyVDO-edit';
        for(const saved of state.draft.clips){try{const source=await info(saved.sourceId);clips.push({...saved,key:crypto.randomUUID(),title:source.title,duration:source.duration});}catch{error('บางคลิปในร่างหาไฟล์ต้นฉบับไม่พบ กรุณาเพิ่มใหม่');}}
      }
      timeline();if(clips.length)select(clips[0].key);
      if(!session.capabilities.ffmpeg)error('ต้องติดตั้ง FFmpeg และ FFprobe ก่อนตัดต่อ');
      setInterval(()=>poll().catch(()=>{}),1500);
    }catch(e){error(e.message);}
  }
  start();
})();
