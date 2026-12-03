(function adventEditor(){
'use strict';
const OWNER='interzone83',PUBLIC=`${OWNER}/musical-advent-2026`,PRIVATE=`${OWNER}/musical-advent-2026-admin`;
const DEF_THEME={preset:'midnight',accent:'#e9c88a',snow:true,useBackgroundImage:false,backgroundImageId:'',shape:'soft',layout:'grid',doorPositions:null,titleScale:100,doorScale:100,imageScale:125,title:'Musical Advent Calendar',subtitle:'25 days of music & memories'};
const PRESETS={midnight:['#10182a','#243859','#24344f'],forest:['#092a26','#244d41','#1b4c3d'],berry:['#301a2b','#642e43','#532a40']};
const $=id=>document.getElementById(id);
let draft={version:1,year:2026,theme:{...DEF_THEME},doors:[]},library={version:1,assets:[]};
let token=sessionStorage.getItem('advent_2026_github_token')||'',selected=1,dirty=false,connected=false,busy=false;
let pendingImport=[];
let currentPublished=null;
 let mediaFilter='photo';
const shas={draft:null,library:null,public:null};
const media=()=>Array.isArray(library.assets)?library.assets:[];
const asset=id=>media().find(a=>a.id===id)||null;
function photoSrc(a){return a?`https://raw.githubusercontent.com/${PUBLIC}/main/${a.path.split('/').map(encodeURIComponent).join('/')}`:'';}
function status(msg,kind=''){let el=$('editor-status');el.textContent=msg;el.className='status '+kind;}
function setDirty(yes=true){dirty=yes;$('dirty-indicator').textContent=dirty?'● Unsaved draft changes':'✓ All draft changes saved';$('dirty-indicator').style.color=dirty?'var(--accent)':'';}
function setBusy(val){busy=val;for(let id of ['connect-button','save-button','quick-save','publish-button','upload-button','scan-button'])$(id).disabled=val;}
function setTab(id){document.querySelectorAll('.tab').forEach(b=>b.classList.toggle('active',b.dataset.tab===id));document.querySelectorAll('.tab-content').forEach(x=>x.classList.toggle('hidden',x.id!=='tab-'+id));if(id==='order')renderOrder();}
function randomId(){let b=crypto.getRandomValues(new Uint8Array(16));return Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');}
function safeBase64(bytes){let parts=[];for(let i=0;i<bytes.length;i+=8192)parts.push(String.fromCharCode(...bytes.subarray(i,i+8192)));return btoa(parts.join(''));}
function encodeText(s){return safeBase64(new TextEncoder().encode(s));}
function decodeText(b64){let b=atob(b64.replace(/\s/g,'')),v=new Uint8Array(b.length);for(let i=0;i<b.length;i++)v[i]=b.charCodeAt(i);return new TextDecoder().decode(v);}
async function api(url,options={}){if(!token)throw Error('Enter your GitHub token on the Publish tab first.');let r=await fetch('https://api.github.com'+url,{...options,headers:{Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28',Authorization:'Bearer '+token,...(options.headers||{})},cache:'no-store'});if(!r.ok){let m='';try{let x=await r.json();m=x.message||''}catch{}let err=new Error(`GitHub ${r.status}: ${m||r.statusText}`);err.status=r.status;throw err}return r.json();}
function pathUrl(repo,path){return `/repos/${repo}/contents/${path}`;}
async function getJson(repo,path){try{let v=await api(pathUrl(repo,path));if(!v.content)throw Error('GitHub returned no content for '+path);return{value:JSON.parse(decodeText(v.content)),sha:v.sha}}catch(err){if(err.status===404)return{value:null,sha:null};throw err}}
async function writeJson(repo,path,data,sha){let body={message:`Advent Studio: update ${path}`,content:encodeText(JSON.stringify(data,null,2)+'\n')};if(sha)body.sha=sha;let r=await api(pathUrl(repo,path),{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});return r.content?.sha||null;}
function ensureDoor(day){let d=draft.doors.find(x=>Number(x.day)===day);if(!d){d={day,photoId:'',songId:'',title:'',message:'',chosenBy:'',songTitle:'',artist:''};draft.doors.push(d);}return d;}
function selectedDoor(){return ensureDoor(selected);}
function boundedPercent(value,min,max,fallback){
  const v=Number(value);
  return Number.isFinite(v)?Math.max(min,Math.min(max,v)):fallback;
}
function photoFraming(d){
  const zoom=boundedPercent(d.photoZoom,100,250,100),x=boundedPercent(d.photoX,0,100,50),y=boundedPercent(d.photoY,0,100,50);
  return {zoom,x,y,custom:zoom!==100||x!==50||y!==50};
}
function selectedCrop(d){
  const c=d.photoCrop;
  if(!c||typeof c!=='object'||!['x','y','w','h'].every(k=>Number.isFinite(c[k])))return null;
  if(c.w<=0||c.h<=0||c.x<0||c.y<0||c.x+c.w>1.0001||c.y+c.h>1.0001)return null;
  return c;
}
function defaultSelection(nw,nh){
  const ar=nw/nh,desired=4/3,w=Math.min(1,desired/ar),h=Math.min(1,ar/desired);
  return {x:(1-w)/2,y:(1-h)/2,w,h};
}
function styleCropImage(img,d){
  const chosen=selectedCrop(d);
  img.style.position=chosen?'absolute':'relative';
  img.style.objectFit=chosen?'fill':'contain';
  if(chosen){
    img.style.width=(100/chosen.w)+'%';img.style.height=(100/chosen.h)+'%';
    img.style.left=(-100*chosen.x/chosen.w)+'%';img.style.top=(-100*chosen.y/chosen.h)+'%';
    img.style.transform='';img.style.transformOrigin='center';img.style.objectPosition='center';
  }else{
    const crop=photoFraming(d);
    img.style.width='100%';img.style.height='100%';img.style.left='0';img.style.top='0';
    img.style.objectPosition=crop.x+'% '+crop.y+'%';
    img.style.transformOrigin=crop.x+'% '+crop.y+'%';
    img.style.transform='scale('+(crop.zoom/100)+')';
  }
}
function framedPhoto(a,d){
  // A fixed-size frame prevents mobile reflow on the first crop adjustment.
  const frame=document.createElement('div');frame.className='photo-crop-stage';
  const img=new Image();img.src=photoSrc(a);img.alt=a.name;
  img.dataset.assetId=a.id;img.className='cropped-photo';
  styleCropImage(img,d);frame.append(img);return frame;
}
function updatePhotoFraming(){
  const img=$('photo-preview').querySelector('.photo-crop-stage img');
  const a=asset(selectedDoor().photoId);
  if(img&&a&&img.dataset.assetId===a.id)styleCropImage(img,selectedDoor());
  else renderPhoto();
}
function renderCropSelector(){
  const host=$('crop-selector');host.replaceChildren();
  const a=asset(selectedDoor().photoId),day=selected;
  $('crop-apply').disabled=!a;
  if(!a){$('crop-mode-status').textContent='Choose a photograph to crop.';return;}
  const stage=document.createElement('div');stage.className='crop-source-stage';
  const img=new Image();img.src=photoSrc(a);img.alt='Original photo';img.draggable=false;
  const rect=document.createElement('div');rect.className='crop-selection-box';
  rect.setAttribute('role','img');rect.setAttribute('aria-label','Selected crop area; drag to move it');
  const handle=document.createElement('span');handle.className='crop-resize-handle';handle.setAttribute('aria-hidden','true');rect.append(handle);
  stage.append(img,rect);host.append(stage);
  let box=null,drag=null;
  const place=()=>{if(!box)return;rect.style.left=box.x*100+'%';rect.style.top=box.y*100+'%';rect.style.width=box.w*100+'%';rect.style.height=box.h*100+'%';};
  const save=()=>{
    const d=ensureDoor(day);
    d.photoCrop=Object.fromEntries(['x','y','w','h'].map(k=>[k,Number(box[k].toFixed(6))]));
    setDirty();updatePhotoFraming();
    $('crop-mode-status').textContent='Selection crop active. Save Draft and Publish to update the public calendar.';
  };
  img.onload=()=>{
    if(selected!==day)return;
    box=selectedCrop(ensureDoor(day))||defaultSelection(img.naturalWidth,img.naturalHeight);
    place();
    $('crop-mode-status').textContent=selectedCrop(ensureDoor(day))?'Drag or resize the selected area.':'Drag or resize the box, or tap Use this selection.';
  };
  img.onerror=()=>{$('crop-mode-status').textContent='Could not load the original photograph.';};
  rect.addEventListener('pointerdown',e=>{
    if(!box||!e.isPrimary||(e.pointerType==='mouse'&&e.button!==0))return;
    e.preventDefault();const bounds=img.getBoundingClientRect();
    drag={pointerId:e.pointerId,startX:e.clientX,startY:e.clientY,box:{...box},width:bounds.width,height:bounds.height,resize:e.target===handle};
    rect.setPointerCapture(e.pointerId);
  });
  rect.addEventListener('pointermove',e=>{
    if(!drag||e.pointerId!==drag.pointerId)return;
    e.preventDefault();
    const dx=(e.clientX-drag.startX)/drag.width,dy=(e.clientY-drag.startY)/drag.height,orig=drag.box;
    if(drag.resize){
      const ratio=(img.naturalWidth/img.naturalHeight)*3/4;
      const maxW=Math.min(1-orig.x,(1-orig.y)/ratio);
      const diff=Math.abs(dx)>Math.abs(dy/ratio)?dx:dy/ratio;
      const w=Math.min(maxW,Math.max(Math.min(.12,maxW),orig.w+diff));
      box={x:orig.x,y:orig.y,w,h:w*ratio};
    }else{
      box={...orig,x:Math.max(0,Math.min(1-orig.w,orig.x+dx)),y:Math.max(0,Math.min(1-orig.h,orig.y+dy))};
    }
    place();save();
  });
  const finish=e=>{if(!drag||e.pointerId!==drag.pointerId)return;drag=null;try{rect.releasePointerCapture(e.pointerId);}catch{}};
  rect.addEventListener('pointerup',finish);rect.addEventListener('pointercancel',finish);rect.addEventListener('lostpointercapture',finish);
  $('crop-apply').onclick=()=>{if(box){save();place();}};
}

function refreshScaleLabels(){
  for(const [field,label,min,max,fallback] of [
    ['titleScale','title-size-value',70,160,100],
    ['doorScale','door-size-value',65,125,100],
    ['imageScale','image-size-value',80,180,125]
  ])$(label).textContent=boundedPercent(draft.theme[field],min,max,fallback)+'%';
}
function refreshCropLabels(){
  const c=photoFraming(selectedDoor());
  $('crop-zoom-value').textContent=c.zoom+'%';
  $('crop-x-value').textContent=c.x+'%';
  $('crop-y-value').textContent=c.y+'%';
}



/* Presentation order is independent of door content and unlocking dates. */
const DEFAULT_POSITIONS=Array.from({length:25},(_,i)=>i+1);
let doorPositionHistory=[];
function isValidDoorPositions(positions){
  return Array.isArray(positions)&&positions.length===25
    &&positions.every(day=>Number.isInteger(day)&&day>=1&&day<=25)
    &&new Set(positions).size===25;
}
function displayedDoorPositions(){
  return isValidDoorPositions(draft.theme.doorPositions)?draft.theme.doorPositions.slice():DEFAULT_POSITIONS.slice();
}
function isNumericalPositionOrder(positions){return positions.every((day,index)=>day===index+1);}
function renderPositionControls(){
  const natural=isNumericalPositionOrder(displayedDoorPositions());
  $('reset-door-positions').disabled=natural;
  $('undo-door-positions').disabled=doorPositionHistory.length===0;
  $('door-position-status').textContent=natural?'Door numbers are displayed in order from 1 to 25.':
    'Door numbers are displayed in a custom order. Opening dates are unchanged.';
}
function setDoorPositions(positions,message){
  if(!isValidDoorPositions(positions))return;
  const previous=displayedDoorPositions();
  if(positions.every((n,i)=>n===previous[i]))return;
  doorPositionHistory.push(previous);
  if(doorPositionHistory.length>20)doorPositionHistory.shift();
  draft.theme.doorPositions=isNumericalPositionOrder(positions)?null:positions.slice();
  setDirty();renderGrid();
  status(message+' Save Draft to keep this arrangement, then Publish to update the public calendar.','good');
}
function randomizeDoorPositions(){
  const positions=displayedDoorPositions();
  for(let i=24;i>0;i--){
    const j=Math.floor(Math.random()*(i+1));
    [positions[i],positions[j]]=[positions[j],positions[i]];
  }
  if(positions.every((n,i)=>n===displayedDoorPositions()[i])){
    positions.push(positions.shift());
  }
  setDoorPositions(positions,'Randomized the positions of the numbered doors.');
}
function resetDoorPositions(){
  setDoorPositions(DEFAULT_POSITIONS,'Restored the numbered doors to 1–25.');
}
function undoDoorPositions(){
  if(!doorPositionHistory.length)return;
  const previous=doorPositionHistory.pop();
  draft.theme.doorPositions=isNumericalPositionOrder(previous)?null:previous.slice();
  setDirty();renderGrid();
  status('Undid the last door-position change. Save Draft to keep it.','good');
}

let orderHistory=[],orderDrag=null;
function orderedDoorRows(fill=false){return Array.from({length:25},(_,i)=>fill?ensureDoor(i+1):(draft.doors.find(d=>Number(d.day)===i+1)||{day:i+1}));}
function applyDoorRows(rows){draft.doors=rows.map((d,i)=>{d.day=i+1;return d;});}
function orderChanged(message){setDirty();renderAll();status(message+' Save Draft to keep this order; Publish to update the public calendar.','good');}
function moveDoorContents(from,to){
  if(!Number.isInteger(from)||!Number.isInteger(to)||from<1||to<1||from>25||to>25||from===to)return false;
  const rows=orderedDoorRows(true);
  orderHistory.push(rows.slice());if(orderHistory.length>15)orderHistory.shift();
  const moved=rows.splice(from-1,1)[0];rows.splice(to-1,0,moved);
  applyDoorRows(rows);
  orderChanged('Moved the contribution from December '+from+' to December '+to+'.');
  return true;
}
function shuffleDoorContents(){
  const rows=orderedDoorRows(true);
  orderHistory.push(rows.slice());if(orderHistory.length>15)orderHistory.shift();
  for(let i=rows.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[rows[i],rows[j]]=[rows[j],rows[i]];}
  applyDoorRows(rows);orderChanged('Shuffled all 25 contributions, including unassigned doors.');
}
function undoDoorOrder(){
  if(!orderHistory.length)return;
  applyDoorRows(orderHistory.pop());
  orderChanged('Restored the previous contribution order.');
}
function endOrderDrag(e,cancel=false){
  if(!orderDrag||e.pointerId!==orderDrag.pointerId)return;
  const drag=orderDrag;orderDrag=null;
  try{drag.handle.releasePointerCapture(drag.pointerId);}catch{}
  document.querySelectorAll('.order-row').forEach(row=>row.classList.remove('is-dragging','drop-before','drop-after'));
  if(!cancel&&drag.active&&drag.insertIndex!==null){
    const sourceIndex=drag.from-1;
    const finalIndex=drag.insertIndex>sourceIndex?drag.insertIndex-1:drag.insertIndex;
    if(finalIndex!==sourceIndex)moveDoorContents(drag.from,finalIndex+1);
  }
}
function moveOrderDrag(e){
  if(!orderDrag||e.pointerId!==orderDrag.pointerId)return;
  const d=orderDrag;
  if(!d.active&&Math.abs(e.clientY-d.startY)<7)return;
  d.active=true;e.preventDefault();
  const hovered=document.elementFromPoint(e.clientX,e.clientY)?.closest('.order-row');
  if(hovered&&$('order-list').contains(hovered)){
    const rect=hovered.getBoundingClientRect();
    d.targetDay=Number(hovered.dataset.day);
    d.before=e.clientY<rect.top+rect.height/2;
    d.insertIndex=d.before?d.targetDay-1:d.targetDay;
  }else{d.targetDay=null;d.insertIndex=null;}
  document.querySelectorAll('.order-row').forEach(row=>{
    const day=Number(row.dataset.day),target=day===d.targetDay;
    row.classList.toggle('is-dragging',day===d.from);
    row.classList.toggle('drop-before',target&&d.before);
    row.classList.toggle('drop-after',target&&!d.before);
  });
  if(e.clientY<90)window.scrollBy(0,-16);
  else if(e.clientY>window.innerHeight-90)window.scrollBy(0,16);
}
function startOrderDrag(e,day,handle){
  if(orderDrag||(e.pointerType==='mouse'&&e.button!==0))return;
  e.preventDefault();
  orderDrag={from:day,targetDay:null,insertIndex:null,before:true,pointerId:e.pointerId,handle,startY:e.clientY,active:false};
  handle.setPointerCapture(e.pointerId);
}
function renderOrder(){
  const list=$('order-list');list.replaceChildren();
  $('order-undo').disabled=!orderHistory.length;
  for(let day=1;day<=25;day++){
    const d=draft.doors.find(x=>Number(x.day)===day)||{},row=document.createElement('div');
    row.className='order-row';row.dataset.day=String(day);row.setAttribute('role','listitem');
    const grip=document.createElement('button');grip.type='button';grip.className='order-handle';grip.textContent='⠿';
    grip.setAttribute('aria-label','Drag the December '+day+' contribution, or use the arrow buttons');
    grip.addEventListener('pointerdown',e=>startOrderDrag(e,day,grip));
    grip.addEventListener('pointermove',moveOrderDrag);
    grip.addEventListener('pointerup',e=>endOrderDrag(e));
    grip.addEventListener('pointercancel',e=>endOrderDrag(e,true));
    grip.addEventListener('lostpointercapture',e=>endOrderDrag(e,true));
    grip.addEventListener('keydown',e=>{
      if(e.key==='ArrowUp'||e.key==='ArrowDown'){
        e.preventDefault();const next=day+(e.key==='ArrowUp'?-1:1);
        if(moveDoorContents(day,next))$('order-list').querySelector('[data-day="'+next+'"] .order-handle')?.focus({preventScroll:true});
      }
    });
    const date=document.createElement('span');date.className='order-date';date.textContent='Dec '+day;
    const details=document.createElement('span');details.className='order-details';
    const person=document.createElement('strong');person.textContent=d.chosenBy||'Unassigned';
    const song=document.createElement('small');song.textContent=(d.songTitle||'No song title')+' · '+(d.artist||'No artist');
    const media=document.createElement('small');media.textContent='Photo '+(asset(d.photoId)?'✓':'—')+'  ·  Audio '+(asset(d.songId)?'✓':'—');
    details.append(person,song,media);
    const controls=document.createElement('span');controls.className='order-controls';
    for(const [step,symbol,label] of [[-1,'↑','Move up'],[1,'↓','Move down']]){
      const b=document.createElement('button');b.type='button';b.className='order-step';b.textContent=symbol;
      b.disabled=day+step<1||day+step>25;
      b.setAttribute('aria-label',label+' December '+day+' contribution');
      b.onclick=()=>{const next=day+step;if(moveDoorContents(day,next))$('order-list').querySelector('[data-day="'+next+'"] .order-step')?.focus({preventScroll:true});};
      controls.append(b);
    }
    row.append(grip,date,details,controls);list.append(row);
  }
}
function backgroundAsset(){const a=asset(draft.theme.backgroundImageId);return a&&a.kind==='background'&&typeof a.path==='string'&&a.path.startsWith('media/backgrounds/')?a:null;}
function renderBackgroundOptions(){
  const el=$('setting-background-image'),id=draft.theme.backgroundImageId||'';
  el.replaceChildren();
  const blank=document.createElement('option');blank.value='';blank.textContent='Choose an uploaded image';el.append(blank);
  for(const a of media().filter(a=>a.kind==='background').sort((a,b)=>a.name.localeCompare(b.name))){const o=document.createElement('option');o.value=a.id;o.textContent=a.name;el.append(o);}
  el.value=backgroundAsset()?id:'';
  const preview=$('background-image-preview');preview.replaceChildren();
  const a=backgroundAsset();
  if(a){const img=new Image();img.src=photoSrc(a);img.alt='';img.className='background-image-thumb';const label=document.createElement('span');label.textContent=a.name;preview.append(img,label);}
  else{const message=document.createElement('span');message.className='muted';message.textContent='Upload a Background Image in Media Library, then select it here.';preview.append(message);}
}
function themePreview(){
  const t=draft.theme,p=PRESETS[t.preset]||PRESETS.midnight,el=$('preview-surface');
  el.style.setProperty('--bg',p[0]);el.style.setProperty('--bg2',p[1]);el.style.setProperty('--door',p[2]+'d1');el.style.setProperty('--accent',/^#[0-9a-f]{6}$/i.test(t.accent)?t.accent:DEF_THEME.accent);
  el.style.background='radial-gradient(circle at 50% -10%,var(--bg2),var(--bg) 75%)';
  const bg=t.useBackgroundImage&&backgroundAsset();
  if(bg){el.style.backgroundImage='linear-gradient(rgba(16,24,42,.58),rgba(16,24,42,.72)),url("'+photoSrc(bg)+'")';el.style.backgroundSize='cover';el.style.backgroundPosition='center';el.style.backgroundRepeat='no-repeat';}
  el.classList.toggle('shape-square',t.shape==='square');el.classList.toggle('shape-pill',t.shape==='pill');el.classList.toggle('layout-staggered',t.layout==='staggered');
  el.style.setProperty('--title-scale',boundedPercent(t.titleScale,70,160,100)/100);
  el.style.setProperty('--door-scale',boundedPercent(t.doorScale,65,125,100)/100);
  $('preview-title').textContent=t.title||DEF_THEME.title;const subtitle=$('preview-subtitle');subtitle.textContent=typeof t.subtitle==='string'?t.subtitle:DEF_THEME.subtitle;subtitle.classList.toggle('hidden',!subtitle.textContent.trim());
}
function renderGrid(){
  const grid=$('preview-grid');grid.replaceChildren();
  for(const i of displayedDoorPositions()){
    const d=draft.doors.find(x=>Number(x.day)===i)||{},complete=Boolean(asset(d.photoId)&&asset(d.songId));
    const b=document.createElement('button');b.type='button';
    b.className='door'+(i===selected?' selected':'')+(complete?' opened':'');
    b.setAttribute('aria-label','Edit door '+i+(d.chosenBy?', chosen by '+d.chosenBy:'')+(complete?', complete':''));
    const number=document.createElement('span');number.className='door-number';number.textContent=i;
    const person=document.createElement('span');person.className='door-person';person.textContent=d.chosenBy||'Unassigned';person.title=d.chosenBy||'Not assigned';
    const state=document.createElement('span');state.className='door-word';
    state.textContent=complete?'Ready':(d.photoId||d.songId?'In progress':'Empty');
    b.append(number,person,state);
    b.onclick=()=>{selected=i;setTab('doors');renderDoor();renderGrid()};
    grid.append(b);
  }
  renderProgress();renderPositionControls();
}
function renderProgress(){let completed=0,partial=0;for(let n=1;n<=25;n++){let d=draft.doors.find(x=>Number(x.day)===n)||{};if(asset(d.photoId)&&asset(d.songId))completed++;else if(asset(d.photoId)||asset(d.songId))partial++;}$('progress-count').textContent=`${completed} of 25 doors ready (photo + music). ${partial} partially filled.`;}
function themeForm(){let t=draft.theme;for(let [key,id] of [['title','setting-title'],['subtitle','setting-subtitle'],['preset','setting-preset'],['accent','setting-accent'],['shape','setting-shape'],['layout','setting-layout']])$(id).value=t[key]??DEF_THEME[key];$('setting-snow').checked=Boolean(t.snow);$('setting-use-background').checked=Boolean(t.useBackgroundImage);for(const [key,id,min,max] of [['titleScale','setting-title-size',70,160],['doorScale','setting-door-size',65,125],['imageScale','setting-image-size',80,180]]){
  $(id).value=boundedPercent(t[key],min,max,key==='imageScale'?125:100);
}refreshScaleLabels();renderBackgroundOptions();themePreview();}
function selectList(elId,kind,value){let el=$(elId);el.replaceChildren();let empty=document.createElement('option');empty.value='';empty.textContent=kind==='photo'?'No photo selected':'No song selected';el.append(empty);for(let a of media().filter(x=>x.kind===kind).sort((a,b)=>a.name.localeCompare(b.name))){let o=document.createElement('option');o.value=a.id;o.textContent=a.name;el.append(o);}el.value=asset(value)?.kind===kind?value:'';}
function renderPhoto(){
  const area=$('photo-preview');area.replaceChildren();
  const d=selectedDoor(),a=asset(d.photoId);
  if(a)area.append(framedPhoto(a,d));
  else{const msg=document.createElement('span');msg.className='empty';msg.textContent='No photograph selected yet';area.append(msg);}
}
function renderDoor(){
  const d=selectedDoor();$('door-day').value=String(selected);
  selectList('door-photo','photo',d.photoId);selectList('door-song','song',d.songId);
  $('door-title').value=d.title||'';$('door-message').value=d.message||'';
  $('door-chosen-by').value=d.chosenBy||'';$('door-song-title').value=d.songTitle||'';$('door-artist').value=d.artist||'';
  const complete=Boolean(asset(d.photoId)&&asset(d.songId));
  $('door-status-dot').classList.toggle('ok',complete);
  $('door-status').textContent=complete?'Photo and song assigned — ready':(asset(d.photoId)||asset(d.songId)?'Partially complete':'Awaiting photo and music');
  const crop=photoFraming(d),hasPhoto=Boolean(asset(d.photoId));
  $('door-photo-zoom').value=crop.zoom;$('door-photo-x').value=crop.x;$('door-photo-y').value=crop.y;
  for(const id of ['door-photo-zoom','door-photo-x','door-photo-y','door-photo-crop-reset'])$(id).disabled=!hasPhoto;
  refreshCropLabels();renderPhoto();renderCropSelector();
}
function draftAssignment(a,source=draft){
  const doors=Array.isArray(source?.doors)?source.doors:[];
  const days=doors.filter(d=>(a.kind==='photo'&&d.photoId===a.id)||(a.kind==='song'&&d.songId===a.id))
    .sort((a,b)=>Number(a.day)-Number(b.day));
  return {days,background:a.kind==='background'&&source?.theme?.backgroundImageId===a.id};
}
function publishedAssignment(a,source=currentPublished){
  const doors=Array.isArray(source?.doors)?source.doors:[];
  const days=doors.filter(d=>(a.kind==='photo'&&d.photo===a.path)||(a.kind==='song'&&d.song===a.path))
    .sort((a,b)=>Number(a.day)-Number(b.day));
  return {days,background:a.kind==='background'&&Boolean(source?.theme?.useBackgroundImage)&&source.theme.backgroundImage===a.path};
}
function usageLabel(use){
  const info=use.days.map(d=>'Door '+d.day+(d.chosenBy?' — '+d.chosenBy:''));
  if(use.background)info.push('Calendar background');
  return info.length?info.join(', '):'Unassigned';
}
function assigned(use){return Boolean(use.background||use.days.length);}
async function removeAsset(a){
  if(busy)return;
  if(!connected){status('Connect to GitHub before removing media.','bad');return;}
  if(assigned(draftAssignment(a))||assigned(publishedAssignment(a))){
    alert('This file is assigned to a door or the calendar background. Unassign it, save the draft and publish before removing it.');return;
  }
  if(!/^media\/(photos|music|backgrounds)\/[^/]+$/.test(a.path)||a.path.includes('..')){
    status('Unsafe media path. Nothing was removed.','bad');return;
  }
  if(!confirm('Permanently delete “'+a.name+'” from the media library AND GitHub? This cannot be undone.'))return;
  setBusy(true);status('Checking that “'+a.name+'” is unused…');
  let deleted=false;
  try{
    // Verify remote draft, published configuration, and library at deletion time.
    const [savedDraft,savedLibrary,live]=await Promise.all([
      getJson(PRIVATE,'draft.json'),getJson(PRIVATE,'media-library.json'),getJson(PUBLIC,'calendar.json')
    ]);
    if(!live.value||!savedLibrary.value)throw Error('Could not verify the calendar and media library. Nothing removed.');
    if(savedLibrary.sha!==shas.library)throw Error('The library changed since you connected. Reconnect first.');
    if(assigned(draftAssignment(a))||assigned(draftAssignment(a,savedDraft.value))||assigned(publishedAssignment(a,live.value)))
      throw Error('File is still assigned to a door/background. Unassign, save and publish first.');
    if(savedLibrary.value.assets?.some(x=>x.id!==a.id&&x.path===a.path))
      throw Error('Another library entry uses the same file. Nothing removed.');
    let info=null;
    try{info=await api(pathUrl(PUBLIC,a.path));}catch(e){if(e.status!==404)throw e;}
    if(info){
      if(!info.sha)throw Error('Could not verify file SHA.');
      await api(pathUrl(PUBLIC,a.path),{method:'DELETE',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({message:'Remove unused Advent media',sha:info.sha})});
    }
    deleted=true;
    const updated={...library,assets:media().filter(x=>x.id!==a.id)};
    shas.library=await writeJson(PRIVATE,'media-library.json',updated,shas.library);
    library=updated;currentPublished=live.value;renderAll();
    status('Removed “'+a.name+'” from the media library and GitHub.','good');
  }catch(e){
    console.error(e);
    status(deleted?'The file was removed, but the private library update failed. Reconnect before doing more edits.':'Removal cancelled: '+(e.message||String(e)),'bad');
  }finally{setBusy(false);}
}
function renderLibrary(){
  const list=$('media-list');list.replaceChildren();
  const groups={
    photo:media().filter(a=>a.kind==='photo'),
    song:media().filter(a=>a.kind==='song'),
    background:media().filter(a=>a.kind==='background')
  };
  const selectors=[
    ['media-filter-images','photo','Door Images'],
    ['media-filter-audio','song','Music'],
    ['media-filter-background','background','Background Images']
  ];
  for(const [id,kind,label] of selectors){
    $(id).textContent=label+' ('+groups[kind].length+')';
    $(id).classList.toggle('active',mediaFilter===kind);
    $(id).setAttribute('aria-pressed',String(mediaFilter===kind));
  }
  const files=(groups[mediaFilter]||groups.photo).slice().sort((a,b)=>a.name.localeCompare(b.name));
  $('media-count').textContent=String(files.length);
  if(!files.length){
    const p=document.createElement('p');p.className='muted';
    p.textContent=mediaFilter==='photo'?'No door images yet. Upload one above or scan GitHub folders.':
      mediaFilter==='background'?'No background images yet. Choose Background Image as the upload type to add one.':
      'No music yet. Upload an MP3, M4A or WAV above.';
    list.append(p);return;
  }
  for(const a of files){
    const row=document.createElement('div');row.className='media-item';
    if(a.kind==='photo'||a.kind==='background'){
      const img=new Image();img.src=photoSrc(a);img.alt='';img.loading='lazy';row.append(img);
    }else{
      const ico=document.createElement('span');ico.textContent='♫';ico.style.fontSize='2rem';row.append(ico);
    }
    const detail=document.createElement('div');detail.className='label';
    const name=document.createElement('div');name.textContent=a.name;
    const local=draftAssignment(a),live=publishedAssignment(a);
    const line=document.createElement('small');line.className='media-assignment';
    line.textContent='Draft: '+usageLabel(local);
    detail.append(name,line);
    if(currentPublished){
      const publishedLine=document.createElement('small');
      publishedLine.className='media-assignment live';
      publishedLine.textContent='Published: '+usageLabel(live);
      detail.append(publishedLine);
    }
    row.append(detail);
    const btn=document.createElement('button');btn.type='button';btn.className='btn small ghost';
    if(a.kind==='background'){
      btn.textContent='Use as background';
      btn.onclick=()=>{
        draft.theme.backgroundImageId=a.id;
        draft.theme.useBackgroundImage=true;
        $('setting-use-background').checked=true;
        setDirty();renderAll();setTab('appearance');
        status('Background selected in your draft. Use Save Draft to keep it, then Publish to update the public calendar.','good');
      };
    }else{
      btn.textContent='Assign';
      btn.onclick=()=>{
        setTab('doors');
        if(a.kind==='photo')selectedDoor().photoId=a.id;else selectedDoor().songId=a.id;
        setDirty();renderAll();
      };
    }
    const actions=document.createElement('div');actions.className='media-actions';
    const remove=document.createElement('button');remove.type='button';
    remove.className='btn small ghost media-remove';remove.textContent='Remove';
    const used=assigned(local)||assigned(live);
    remove.disabled=!connected||busy||!currentPublished||used;
    remove.title=used?'Unassign it and publish before removal':!connected?'Connect to GitHub to remove media':'Permanently delete this unused file from GitHub';
    remove.setAttribute('aria-label','Remove '+a.name+' from GitHub');
    remove.onclick=()=>void removeAsset(a);
    actions.append(btn,remove);row.append(actions);list.append(row);
  }
}
function renderAll(){renderBackgroundOptions();themePreview();renderGrid();renderDoor();renderLibrary();renderOrder();}
function feedbackError(e){console.error(e);status(e?.message||String(e),'bad')}
async function connect(){const v=$('github-token').value.trim()||token;if(!v){status('Enter your GitHub token first.','bad');setTab('publish');return}token=v;setBusy(true);status('Checking GitHub access…');try{await api(`/repos/${PRIVATE}`);await api(`/repos/${PUBLIC}`);let [a,b,c]=await Promise.all([getJson(PRIVATE,'draft.json'),getJson(PRIVATE,'media-library.json'),getJson(PUBLIC,'calendar.json')]);if(a.value){draft={...a.value,theme:{...DEF_THEME,...a.value.theme},doors:Array.isArray(a.value.doors)?a.value.doors:[]};shas.draft=a.sha;orderHistory=[];doorPositionHistory=[]}if(b.value){library={...b.value,assets:Array.isArray(b.value.assets)?b.value.assets:[]};shas.library=b.sha}shas.public=c.sha;currentPublished=c.value||null;connected=true;sessionStorage.setItem('advent_2026_github_token',token);$('connection-state').textContent='Connected to GitHub';$('github-token').value='';themeForm();renderAll();setDirty(false);status('Connected. Private draft and media library loaded.','good');}catch(e){connected=false;$('connection-state').textContent='Connection failed';if(e.status===404)status('Cannot access a repository. Grant the GitHub token access to BOTH repositories and check their names.','bad');else feedbackError(e)}finally{setBusy(false)}}
async function disconnect(){connected=false;currentPublished=null;token='';sessionStorage.removeItem('advent_2026_github_token');$('github-token').value='';$('connection-state').textContent='Not connected';status('Disconnected. Unsaved changes remain in this browser tab.');}
async function saveDraft(silent=false){if(!connected)throw Error('Connect to both GitHub repositories on the Publish tab first.');shas.draft=await writeJson(PRIVATE,'draft.json',draft,shas.draft);shas.library=await writeJson(PRIVATE,'media-library.json',library,shas.library);setDirty(false);$('saved-time').textContent='Draft saved to private GitHub repository: '+new Date().toLocaleString();if(!silent)status('Draft saved privately. Public calendar unchanged.','good');}
async function doSave(){if(busy)return;setBusy(true);status('Saving private draft…');try{await saveDraft()}catch(e){feedbackError(e)}finally{setBusy(false)}}
async function publish(){if(busy)return;if(!connected){setTab('publish');status('Connect to GitHub first.','bad');return}let filled=draft.doors.filter(d=>asset(d.photoId)&&asset(d.songId)).length;let msg=`Publish your calendar with ${filled} fully assigned doors? This updates the PUBLIC website. Continue?`;if(!confirm(msg))return;setBusy(true);status('Saving private draft, then publishing…');try{await saveDraft(true);if(draft.theme.useBackgroundImage&&!backgroundAsset()){setTab('appearance');status('Choose a background image in Appearance before publishing.','bad');return;}
let {backgroundImageId,...publicTheme}=draft.theme;
publicTheme.backgroundImage=draft.theme.useBackgroundImage?backgroundAsset()?.path||'':'';
let result={version:1,year:2026,theme:publicTheme,doors:[]};for(let day=1;day<=25;day++){let d=draft.doors.find(x=>Number(x.day)===day)||{},p=asset(d.photoId),s=asset(d.songId);result.doors.push({day,photo:p?.path||'',song:s?.path||'',photoZoom:photoFraming(d).zoom,photoX:photoFraming(d).x,photoY:photoFraming(d).y,photoCrop:selectedCrop(d),title:String(d.title||''),message:String(d.message||''),chosenBy:String(d.chosenBy||''),songTitle:String(d.songTitle||''),artist:String(d.artist||'')});}shas.public=await writeJson(PUBLIC,'calendar.json',result,shas.public);currentPublished=result;renderLibrary();status('Published! Your public website will update once GitHub Pages finishes deploying.','good');}catch(e){feedbackError(e)}finally{setBusy(false)}}
function fileToB64(f){return new Promise((resolve,reject)=>{let r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]);r.onerror=()=>reject(Error('Could not read selected file.'));r.readAsDataURL(f);})}
async function upload(){
  if(!connected){setTab('publish');status('Connect to GitHub before uploading.','bad');return}
  const kind=$('upload-kind').value,file=$('upload-file').files[0];
  if(!file){status('Choose a file first.','bad');return}
  const folders={photo:'media/photos',song:'media/music',background:'media/backgrounds'};
  if(!folders[kind]){status('Select a valid upload type.','bad');return}
  const ext=(file.name.split('.').pop()||'').toLowerCase();
  const allow=kind==='song'?['mp3','m4a','wav']:['jpg','jpeg','png','webp'];
  if(!allow.includes(ext)){status('Unsupported file type for '+kind+'.','bad');return}
  if(file.size>20*1024*1024){status('This file exceeds the 20 MB editor limit. Compress it first.','bad');return}
  const path=folders[kind]+'/'+randomId()+'.'+ext;
  setBusy(true);status('Uploading '+file.name+'…');
  try{
    const encoded=await fileToB64(file);
    await api(pathUrl(PUBLIC,path),{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({message:'Add anonymous Advent '+kind,content:encoded})});
    library.assets.push({id:randomId(),kind,name:file.name,path,size:file.size});
    shas.library=await writeJson(PRIVATE,'media-library.json',library,shas.library);
    $('upload-file').value='';mediaFilter=kind;setDirty();renderAll();
    const next=kind==='background'?'Choose it under Appearance to use it as the calendar background.':'Assign it on the Doors tab.';
    status('Uploaded “'+file.name+'” as '+(kind==='photo'?'Door Image':kind==='background'?'Background Image':'Music')+'. '+next,'good');
  }catch(e){
    feedbackError(e);
    status('Upload issue: '+(e.message||e)+'. If the public upload succeeded before the private save failed, use Scan GitHub folders to recover it.','bad');
  }finally{setBusy(false)}
}
async function scan(){if(!connected){setTab('publish');status('Connect to GitHub first.','bad');return}setBusy(true);status('Scanning media folders…');try{let count=0;for(let [path,kind] of [['media/photos','photo'],['media/music','song'],['media/backgrounds','background']]){let items=[];try{items=await api(pathUrl(PUBLIC,path))}catch(e){if(e.status===404)continue;throw e}if(!Array.isArray(items))continue;for(let x of items){if(x.type!=='file'||media().some(a=>a.path===x.path))continue;library.assets.push({id:randomId(),kind,name:x.name,path:x.path,size:x.size||0});count++;}}if(count){shas.library=await writeJson(PRIVATE,'media-library.json',library,shas.library);setDirty();renderAll()}status(count?`Imported ${count} new file(s). These use their GitHub filenames as labels.`:'No new media files found.','good')}catch(e){feedbackError(e)}finally{setBusy(false)}}

function excelLibrary(){if(!window.XLSX)throw Error('The Excel reader could not load. Check your internet connection and reload the editor.');return window.XLSX;}
function downloadImportTemplate(){
  try {
    const XLSX=excelLibrary();
    const rows=[['Day','Chosen by','Song title','Artist']];
    for(let n=1;n<=25;n++)rows.push([n,'','','']);
    const wb=XLSX.utils.book_new(),ws=XLSX.utils.aoa_to_sheet(rows);
    ws['!cols']=[{wch:10},{wch:26},{wch:40},{wch:32}];
    XLSX.utils.book_append_sheet(wb,ws,'Songs');
    XLSX.writeFile(wb,'musical_advent_song_template.xlsx',{compression:true});
    status('Downloaded blank Excel song template.','good');
  }catch(e){feedbackError(e)}
}
function normalHeader(v){return String(v==null?'':v).trim().toLowerCase().replace(/[^a-z0-9]/g,'');}
function parseSongRows(rows){
  const data=rows.filter(r=>Array.isArray(r)),first=data.findIndex(r=>r.some(x=>String(x==null?'':x).trim()!=='')); 
  if(first<0)throw Error('The spreadsheet is empty.');
  const firstRow=data[first].map(normalHeader);
  const aliases={day:['day','date','daynumber'],chosenBy:['chosenby','name','person','personname','chosen'],songTitle:['songtitle','song','track','tracktitle','title'],artist:['artist','performer','band']};
  const findCol=key=>firstRow.findIndex(v=>aliases[key].includes(v));
  const found=Object.fromEntries(Object.keys(aliases).map(k=>[k,findCol(k)]));
  const hasHeader=Object.values(found).filter(v=>v>=0).length>=2;
  const start=hasHeader?first+1:first;
  const cols=hasHeader?found:(data[first].length>=4?{day:0,chosenBy:1,songTitle:2,artist:3}:{day:-1,chosenBy:0,songTitle:1,artist:2});
  for(let key of ['chosenBy','songTitle','artist'])if(cols[key]<0)throw Error('Missing column: '+({chosenBy:'Chosen by',songTitle:'Song title',artist:'Artist'}[key]));
  const dayCol=cols.day>=0;
  const used=new Set(),out=[];
  for(let j=start;j<data.length;j++){
    const r=data[j],val=k=>String(r[cols[k]]==null?'':r[cols[k]]).trim();
    const hasDetail=['chosenBy','songTitle','artist'].some(k=>val(k));
    const rawDay=dayCol?val('day'):String(j-start+1);
    if(!rawDay&&!hasDetail)continue;
    if(!/^\d+$/.test(rawDay))throw Error('Invalid day "'+rawDay+'" on spreadsheet row '+(j+1)+'. Use whole day numbers 1–25.');
    const day=Number(rawDay);
    if(day<1||day>25)throw Error('Day '+day+' is outside the 1–25 range.');
    if(used.has(day))throw Error('Day '+day+' appears more than once.');
    used.add(day);
    out.push({day,chosenBy:val('chosenBy').slice(0,120),songTitle:val('songTitle').slice(0,200),artist:val('artist').slice(0,200)});
  }
  if(!out.length)throw Error('No valid song rows were found.');
  return out.sort((a,b)=>a.day-b.day);
}
function importDifference(row){
  const existing=draft.doors.find(x=>Number(x.day)===row.day)||{};
  const fields=['chosenBy','songTitle','artist'];
  return {
    changed:fields.some(k=>String(existing[k]||'')!==String(row[k]||'')),
    overwrite:fields.some(k=>String(existing[k]||'')&&String(existing[k]||'')!==String(row[k]||''))
  };
}
function clearImportPreview(){
  pendingImport=[];
  $('import-preview').replaceChildren();
  $('import-summary').textContent='Choose a source above to see which days will change.';
  $('import-apply').disabled=true;$('import-cancel').disabled=true;
}
function showImportPreview(rows,source){
  pendingImport=parseSongRows(rows);
  const changed=pendingImport.filter(r=>importDifference(r).changed);
  const overwritten=changed.filter(r=>importDifference(r).overwrite);
  $('import-summary').textContent=source+': '+pendingImport.length+' days found, '+changed.length+' days with changes, '+overwritten.length+' with existing values to overwrite.';
  const container=$('import-preview');container.replaceChildren();
  const table=document.createElement('table');table.style.width='100%';table.style.fontSize='.85rem';table.style.borderCollapse='collapse';
  const head=document.createElement('tr');
  for(let h of ['Day','Chosen by','Song title','Artist','Status']){const th=document.createElement('th');th.textContent=h;th.style.textAlign='left';th.style.padding='6px';head.append(th)}
  table.append(head);
  for(let row of pendingImport){
    const tr=document.createElement('tr'),info=importDifference(row);
    const values=[row.day,row.chosenBy,row.songTitle,row.artist,info.overwrite?'Overwrite':info.changed?'New / updated':'No change'];
    for(let v of values){const td=document.createElement('td');td.textContent=String(v);td.style.padding='6px';td.style.borderTop='1px solid #7775';td.style.verticalAlign='top';tr.append(td)}
    table.append(tr);
  }
  container.append(table);
  $('import-apply').disabled=changed.length===0;
  $('import-cancel').disabled=false;
  status('Spreadsheet loaded for review. No changes applied yet.','good');
}
async function previewImportFile(){
  try{
    const file=$('import-file').files[0];
    if(!file)throw Error('Choose an Excel or CSV file first.');
    if(!/\.(xlsx|xls|csv|tsv)$/i.test(file.name))throw Error('Choose an Excel (.xlsx/.xls) or CSV file.');
    if(file.size>10*1024*1024)throw Error('Spreadsheet exceeds the 10 MB import limit.');
    const XLSX=excelLibrary();
    const workbook=XLSX.read(await file.arrayBuffer(),{type:'array',cellDates:false});
    const sheet=workbook.Sheets[workbook.SheetNames[0]];
    if(!sheet)throw Error('The spreadsheet contains no worksheets.');
    const rows=XLSX.utils.sheet_to_json(sheet,{header:1,raw:false,defval:'',blankrows:false});
    showImportPreview(rows,file.name);
  }catch(e){clearImportPreview();feedbackError(e)}
}
async function previewImportGoogle(){
  try{
    const link=$('import-sheet-url').value.trim();
    const parsed=new URL(link);
    if(parsed.hostname!=='docs.google.com')throw Error('Paste a Google Sheets link from docs.google.com.');
    const match=parsed.pathname.match(/^\/spreadsheets\/d\/([A-Za-z0-9_-]+)/);
    if(!match)throw Error('This is not a Google Sheets document link.');
    const gid=(parsed.searchParams.get('gid')||parsed.hash.match(/gid=(\d+)/)?.[1]||'0');
    if(!/^\d+$/.test(gid))throw Error('Invalid worksheet ID in the link.');
    const url=new URL('https://docs.google.com/spreadsheets/d/'+match[1]+'/gviz/tq');
    url.searchParams.set('tqx','out:json');url.searchParams.set('headers','0');url.searchParams.set('gid',gid);
    const response=await fetch(url.toString(),{mode:'cors',credentials:'omit',cache:'no-store'});
    if(!response.ok)throw Error('Google Sheets responded with '+response.status+'. Check the sheet sharing settings.');
    const body=await response.text();
    const first=body.indexOf('{'),last=body.lastIndexOf('}');
    if(first<0||last<first)throw Error('Google Sheets did not return song data. Check sharing permissions.');
    const result=JSON.parse(body.slice(first,last+1));
    if(result.status!=='ok'||!result.table)throw Error('Google Sheets could not read this tab. Check that Anyone with the link can view.');
    const rows=(result.table.rows||[]).map(r=>[0,1,2,3].map(i=>{
      const cell=(r.c||[])[i];
      return cell==null?'':String(cell.f==null?cell.v==null?'':cell.v:cell.f);
    }));
    showImportPreview(rows,'Google Sheets');
  }catch(e){clearImportPreview();feedbackError(e)}
}
function applyImport(){
  if(!pendingImport.length)return;
  const changed=pendingImport.filter(r=>importDifference(r).changed);
  const overwritten=changed.filter(r=>importDifference(r).overwrite);
  if(!changed.length){clearImportPreview();return}
  if(overwritten.length){
    const days=overwritten.map(r=>r.day).join(', ');
    if(!confirm('Overwrite existing song details for '+overwritten.length+' door(s): '+days+'? Photos, music files and messages will be preserved.'))return;
  }
  for(let row of changed){let d=ensureDoor(row.day);for(let key of ['chosenBy','songTitle','artist'])d[key]=row[key]}
  setDirty();renderAll();
  const count=changed.length;
  clearImportPreview();
  status('Applied song details to '+count+' door(s) in your local draft. Use Save Draft to store them privately; publishing is separate.','good');
}

function showTest(){let d=selectedDoor(),a=asset(d.photoId),s=asset(d.songId);$('test-day').textContent=`December ${selected}, 2026`;$('test-title').textContent=d.title||('December '+selected+(selected%100>=11&&selected%100<=13?'th':selected%10===1?'st':selected%10===2?'nd':selected%10===3?'rd':'th'));$('test-message').textContent=(d.chosenBy?'Chosen by '+d.chosenBy:'')+(d.message?'\n'+d.message:'')+(d.songTitle?'\n'+d.songTitle+(d.artist?' — '+d.artist:''):'');let zone=$('test-image');zone.replaceChildren();if(a){zone.append(framedPhoto(a,d))}else{let m=document.createElement('div');m.className='empty';m.textContent='No photo assigned';zone.append(m)}let audio=$('test-audio');audio.pause();audio.removeAttribute('src');audio.load();audio.classList.toggle('hidden',!s);if(s){audio.src=photoSrc(s);audio.load()}$('test-dialog').style.setProperty('--image-scale',boundedPercent(draft.theme.imageScale,80,180,125)/100);$('test-dialog').showModal();}
function listeners(){
for(const [key,id,min,max] of [['titleScale','setting-title-size',70,160],['doorScale','setting-door-size',65,125],['imageScale','setting-image-size',80,180]]){
  $(id).addEventListener('input',()=>{
    draft.theme[key]=boundedPercent($(id).value,min,max,key==='imageScale'?125:100);
    setDirty();refreshScaleLabels();themePreview();
  });
}
for(const [key,id,min,max] of [['photoZoom','door-photo-zoom',100,250],['photoX','door-photo-x',0,100],['photoY','door-photo-y',0,100]]){
  $(id).addEventListener('input',()=>{
    const d=selectedDoor();d[key]=boundedPercent($(id).value,min,max,key==='photoZoom'?100:50);
    delete d.photoCrop; // Slider controls take precedence until the selection is moved again.
    setDirty();refreshCropLabels();updatePhotoFraming();
    $('crop-mode-status').textContent='Slider mode active. Drag the crop box to switch to selection mode.';
  });
}
$('door-photo-crop-reset').onclick=()=>{
  Object.assign(selectedDoor(),{photoZoom:100,photoX:50,photoY:50});
  delete selectedDoor().photoCrop;
  setDirty();renderDoor();
};
document.querySelectorAll('.tab').forEach(el=>el.onclick=()=>setTab(el.dataset.tab));$('shuffle-door-positions').onclick=randomizeDoorPositions;$('reset-door-positions').onclick=resetDoorPositions;$('undo-door-positions').onclick=undoDoorPositions;$('order-shuffle').onclick=shuffleDoorContents;$('order-undo').onclick=undoDoorOrder;for(let [key,id] of [['title','setting-title'],['subtitle','setting-subtitle'],['preset','setting-preset'],['accent','setting-accent'],['shape','setting-shape'],['layout','setting-layout']]){$(id).addEventListener(key==='accent'?'input':'change',()=>{draft.theme[key]=$(id).value;setDirty();themePreview()});if(key==='title'||key==='subtitle')$(id).addEventListener('input',()=>{draft.theme[key]=$(id).value;setDirty();themePreview()});}$('setting-snow').onchange=()=>{draft.theme.snow=$('setting-snow').checked;setDirty()};
$('setting-use-background').onchange=()=>{draft.theme.useBackgroundImage=$('setting-use-background').checked;setDirty();themePreview()};
$('setting-background-image').onchange=()=>{draft.theme.backgroundImageId=$('setting-background-image').value;setDirty();renderBackgroundOptions();themePreview()};
$('go-background-media').onclick=()=>{mediaFilter='photo';setTab('media');renderLibrary()};
$('media-filter-images').onclick=()=>{mediaFilter='photo';renderLibrary()};
$('media-filter-audio').onclick=()=>{mediaFilter='song';renderLibrary()};$('media-filter-background').onclick=()=>{mediaFilter='background';renderLibrary()};$('door-day').onchange=()=>{selected=Number($('door-day').value);renderDoor();renderGrid()};for(let [key,id] of [['photoId','door-photo'],['songId','door-song'],['title','door-title'],['message','door-message'],['chosenBy','door-chosen-by'],['songTitle','door-song-title'],['artist','door-artist']])$(id).addEventListener(['title','message','chosenBy','songTitle','artist'].includes(key)?'input':'change',()=>{selectedDoor()[key]=$(id).value;setDirty();if(key==='photoId'||key==='songId')renderAll();else if(key==='chosenBy')renderGrid();else renderProgress()});$('door-test').onclick=showTest;$('go-media').onclick=()=>setTab('media');$('test-close').onclick=()=>$('test-dialog').close();$('test-dialog').addEventListener('close',()=>{$('test-audio').pause()});$('upload-kind').onchange=()=>{$('upload-file').accept=$('upload-kind').value==='song'?'.mp3,.m4a,.wav,audio/mpeg,audio/mp4,audio/wav':'image/jpeg,image/png,image/webp';$('upload-file').value='';mediaFilter=$('upload-kind').value;renderLibrary()};$('connect-button').onclick=connect;$('disconnect-button').onclick=disconnect;$('save-button').onclick=doSave;$('quick-save').onclick=doSave;$('publish-button').onclick=publish;$('upload-button').onclick=upload;$('scan-button').onclick=scan;$('import-download').onclick=downloadImportTemplate;$('import-file-button').onclick=previewImportFile;$('import-sheet-button').onclick=previewImportGoogle;$('import-apply').onclick=applyImport;$('import-cancel').onclick=clearImportPreview;window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue=''}});}
function init(){for(let n=1;n<=25;n++){let option=document.createElement('option');option.value=n;option.textContent='Door '+n;$('door-day').append(option)}listeners();themeForm();renderAll();setDirty(false);if(token){$('connection-state').textContent='Reconnecting…';status('Restoring GitHub connection from this browser tab…');void connect();}else status('Start designing now. Connect to GitHub to save or upload.');}
init();
})();
