(()=>{'use strict';const S=window.SiteD,{$,$$,esc,norm,api,toast,chars,DEFAULT_COLORS,cleanColor,cardImage,uuid}=S;
// Read at most one upcoming file; all upload requests remain strictly serial.
function prepareCardFile(read,file){
 return Promise.resolve().then(()=>read(file)).then(data=>({ok:true,data}),error=>({ok:false,error}));
}
function readCardBase64(file){
 return new Promise((resolve,reject)=>{
  const reader=new FileReader();
  reader.onerror=()=>reject(Error('画像を読み込めませんでした'));
  reader.onload=()=>resolve(String(reader.result).split(',')[1]||'');
  reader.readAsDataURL(file);
 });
}
async function runCardUploadQueue(rows,upload,progress){
 let ahead=null;
 for(const [index,row] of rows.entries()){
  progress(index+1,rows.length);
  const current=ahead||prepareCardFile(readCardBase64,row.file);
  const ready=await current;
  if(!ready.ok)throw ready.error;
  ahead=index+1<rows.length?prepareCardFile(readCardBase64,rows[index+1].file):null;
  await upload(row,ready.data);
 }
}
let db=S.base(),token='',mode='cards',memoTab='owned',filter='',q='',mikukoOnly=false,unnamedOnly=false,editing=null,imgBuffer='',busy=false;
let savedSnapshot=S.base(),saveTail=Promise.resolve(),writeSeq=0,discardThrough=0,pendingWrites=0;
let cardSubmissionInProgress=false;
// The current Site A GAS schema stores no separate visibility field.
// Keep independent flags in invisible suffixes on the code column.
const MIKUKO_CODE_MARK='\u2064\u2064\u2064';
const NONPUBLIC_CODE_MARK='\u2062\u2062\u2062';
function siteACodeMeta(rawCode){
 let code=String(rawCode??''),mikuko=false,hidden=false;
 for(;;){
  if(code.endsWith(MIKUKO_CODE_MARK)){
   code=code.slice(0,-MIKUKO_CODE_MARK.length);mikuko=true;
  }else if(code.endsWith(NONPUBLIC_CODE_MARK)){
   code=code.slice(0,-NONPUBLIC_CODE_MARK.length);hidden=true;
  }else break;
 }
 return {code,mikuko,hidden};
}
const siteAMikukoCode=code=>siteACodeMeta(code).code;
const siteAMikukoFlag=code=>siteACodeMeta(code).mikuko;
const siteAHiddenFlag=code=>siteACodeMeta(code).hidden;
const siteAMikukoEncode=(code,mikuko,hidden=false)=>siteACodeMeta(code).code+
 (mikuko?MIKUKO_CODE_MARK:'')+(hidden?NONPUBLIC_CODE_MARK:'');

function siteACardProgress(message){
 let element=document.getElementById('site-a-card-progress');
 if(!element){
  element=document.createElement('div');
  element.id='site-a-card-progress';
  element.setAttribute('role','status');
  element.setAttribute('aria-live','polite');
  document.body.appendChild(element);
 }
 element.textContent=message;
}
function hideSiteACardProgress(){document.getElementById('site-a-card-progress')?.remove();}
function siteACardBusy(){if(!cardSubmissionInProgress)return false;toast('フレカを保存中です。完了後に操作してください');return true;}
window.addEventListener('beforeunload',e=>{if(pendingWrites||cardSubmissionInProgress){e.preventDefault();e.returnValue='';}});
const authKey='site_a_demo_auth_verifier';
const adminTabTokenKey='freca_site_a_admin_tab_token';
function localVerifier(password){return 'demo-'+password;} // Only a UI gate, NEVER a security boundary.
// Original images for local demo are stored as File/Blob in IndexedDB.
// The ownership metadata keeps only a short reference (idb:...), not a compressed JPEG.
const ownedBlobUrls=new Map();
let ownedImageDBPromise;
function openOwnedImageDB(){
 if(!ownedImageDBPromise)ownedImageDBPromise=new Promise((resolve,reject)=>{
  if(!('indexedDB' in window)){reject(Error('このブラウザでは画像の保存機能を利用できません'));return;}
  const request=indexedDB.open('site_a_owned_originals_v1',1);
  request.onupgradeneeded=()=>{const db=request.result;if(!db.objectStoreNames.contains('images'))db.createObjectStore('images');};
  request.onsuccess=()=>resolve(request.result);
  request.onerror=()=>reject(Error('画像保存領域を開けません'));
 });
 return ownedImageDBPromise;
}
async function ownedBlobStore(key,blob){
 const db=await openOwnedImageDB();
 await new Promise((resolve,reject)=>{const tx=db.transaction('images','readwrite');tx.objectStore('images').put(blob,key);tx.oncomplete=resolve;tx.onerror=()=>reject(Error('画像を保存できません'));});
 ownedBlobUrls.delete(key);
}
async function ownedBlobRead(key){
 const db=await openOwnedImageDB();
 return await new Promise((resolve,reject)=>{const request=db.transaction('images','readonly').objectStore('images').get(key);request.onsuccess=()=>resolve(request.result||null);request.onerror=()=>reject(Error('画像を読み込めません'));});
}
async function ownedBlobDelete(key){
 if(!key||!key.startsWith('idb:'))return;
 const real=key.slice(4),db=await openOwnedImageDB();
 await new Promise((resolve,reject)=>{const tx=db.transaction('images','readwrite');tx.objectStore('images').delete(real);tx.oncomplete=resolve;tx.onerror=reject;});
 const url=ownedBlobUrls.get(real);if(url)URL.revokeObjectURL(url);ownedBlobUrls.delete(real);
}
async function ownedImageURL(src){
 if(!src||!src.startsWith('idb:'))return src||'';
 const key=src.slice(4);
 if(ownedBlobUrls.has(key))return ownedBlobUrls.get(key);
 const blob=await ownedBlobRead(key);
 if(!blob)return '';
 const url=URL.createObjectURL(blob);
 ownedBlobUrls.set(key,url);
 return url;
}
function hydrateOwnedImages(root=document){
 $$('img[data-owned-original]',root).forEach(async img=>{
  const key=img.dataset.ownedOriginal;
  try{const url=await ownedImageURL(key);if(img.isConnected&&img.dataset.ownedOriginal===key)img.src=url;}catch(e){console.warn('所持コーデ画像を読み込めません',e);}
 });
}
const adminTabPasswordKey='freca_site_a_admin_tab_password';
let tokenIssuedAt=0,refreshPromise=null;
function clearAdminSession(){
 token='';
 tokenIssuedAt=0;
 sessionStorage.removeItem(adminTabTokenKey);
 sessionStorage.removeItem(adminTabPasswordKey);
}
async function loginForSession(password,includeAdmin=false){
 const result=await api('login',{password,includeAdmin});
 if(!result?.token)throw Error('認証情報を取得できません');
 token=result.token;
 tokenIssuedAt=Date.now();
 sessionStorage.setItem(adminTabTokenKey,token);
 return result;
}
async function refreshAdminToken(force=false){
 if(S.isDemo())return;
 const password=sessionStorage.getItem(adminTabPasswordKey);
 if(!password)return;
 if(!force&&token&&tokenIssuedAt&&Date.now()-tokenIssuedAt<45*60*1000)return;
 if(!refreshPromise){
  refreshPromise=(async()=>{
   try{await loginForSession(password);}
   catch(error){
    clearAdminSession();
    throw Error('管理パスワードの再認証に失敗しました：'+error.message);
   }
  })().finally(()=>{refreshPromise=null;});
 }
 await refreshPromise;
}
async function adminApi(action,payload={}){
 await refreshAdminToken();
 try{return await api(action,payload,token);}
 catch(error){
  // Retry once with a newly issued token if GAS rejected the current one.
  if(!S.isDemo()&&sessionStorage.getItem(adminTabPasswordKey)&&
     /認証|期限|ログイン|token|session|unauthori|expired/i.test(error.message)){
   await refreshAdminToken(true);
   return api(action,payload,token);
  }
  throw error;
 }
}
async function restoreAdminTab(){
 const password=sessionStorage.getItem(adminTabPasswordKey);
 const savedToken=sessionStorage.getItem(adminTabTokenKey);
 if(!password&&!savedToken){loginScreen();return;}
 try{
  let adminData=null;
  if(password&&!S.isDemo()){
   // A reload issues a fresh GAS token from the existing tab-scoped password.
   const result=await loginForSession(password,true);
   if(result.admin&&typeof result.admin==='object'&&Array.isArray(result.admin.cards)&&
      Array.isArray(result.admin.owned)&&Array.isArray(result.admin.plans)&&
      result.admin.colors&&typeof result.admin.colors==='object')adminData=result.admin;
  }else{
   token=savedToken||'demo';
   tokenIssuedAt=0;
  }
  if(!adminData)adminData=await adminApi('admin');
  if(!adminData||typeof adminData!=='object'||!Array.isArray(adminData.cards)||
     !Array.isArray(adminData.owned)||!Array.isArray(adminData.plans))throw Error('管理データを取得できません');
  db=S.sanitize(adminData);
  savedSnapshot=S.sanitize(db);
  dashboard();
 }catch(error){
  clearAdminSession();
  loginScreen();
 }
}
function loginScreen(){const demo=S.isDemo();$('#app').innerHTML=`<div class="auth-screen"><div class="login-panel"><h1>ログイン</h1><p class="note">${demo?'ローカル試作モード：最初のログイン時にデモ用パスワードを設定します。公開用の安全な認証ではありません。':'管理パスワードを入力'}</p><form id="login-form"><label class="field">パスワード<span class="password-control"><input type="password" required minlength="4" autocomplete="current-password" id="password"><button id="password-peek" class="password-peek" type="button" aria-label="押している間パスワードを表示" title="押している間パスワードを表示"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/></svg></button></span></label><button class="btn primary" type="submit">${demo?'デモ管理画面を開く':'ログイン'}</button><p class="note" id="login-error"></p></form><p class="note"><a href="index.html">戻る</a></p></div></div>`;
const secretInput=$('#password'),peekButton=$('#password-peek');
const revealPassword=visible=>{
  if(!secretInput.isConnected)return;
  secretInput.type=visible?'text':'password';
  peekButton.setAttribute('aria-pressed',String(visible));
};
peekButton.addEventListener('pointerdown',e=>{if(e.button!==0 && e.pointerType==='mouse')return;e.preventDefault();revealPassword(true);});
peekButton.addEventListener('pointerup',()=>revealPassword(false));
peekButton.addEventListener('pointercancel',()=>revealPassword(false));
peekButton.addEventListener('pointerleave',()=>revealPassword(false));
window.addEventListener('pointerup',()=>revealPassword(false),{signal:undefined});
peekButton.addEventListener('keydown',e=>{if(e.key===' '||e.key==='Enter'){e.preventDefault();revealPassword(true);}});
peekButton.addEventListener('keyup',e=>{if(e.key===' '||e.key==='Enter'){e.preventDefault();revealPassword(false);}});
peekButton.addEventListener('blur',()=>revealPassword(false));
window.addEventListener('blur',()=>revealPassword(false));
$('#login-form').onsubmit=async e=>{e.preventDefault();const pwd=$('#password').value;if(busy)return;
 busy=true;
 const submit=$('#login-form button[type="submit"]'),errorLabel=$('#login-error');
 const originalLabel=submit.textContent;
 submit.disabled=true;submit.textContent='ログイン中…';errorLabel.textContent='';
 try{
  let adminData=null;
  if(demo){
   const saved=localStorage.getItem(authKey);
   if(saved&&saved!==localVerifier(pwd))throw Error('パスワードが違います');
   if(!saved)localStorage.setItem(authKey,localVerifier(pwd));
   token='demo';
  }else{
   // New GAS returns both token and admin data in a single response.
   // Old GAS ignores includeAdmin; retain the existing two-request fallback.
   const result=await api('login',{password:pwd,includeAdmin:true});
   if(!result?.token)throw Error('認証情報を取得できません');
   token=result.token;
   if(result.admin && typeof result.admin==='object' && Array.isArray(result.admin.cards) &&
       Array.isArray(result.admin.owned) && Array.isArray(result.admin.plans) &&
       result.admin.colors && typeof result.admin.colors==='object')adminData=result.admin;
  }
  if(!adminData){
   submit.textContent='データを読み込み中…';
   adminData=await api('admin',{},token);
  }
  db=S.sanitize(adminData);
  savedSnapshot=S.sanitize(db);
  tokenIssuedAt=Date.now();
  sessionStorage.setItem(adminTabPasswordKey,pwd);
  sessionStorage.setItem(adminTabTokenKey,token);
  dashboard();
 }catch(err){
  clearAdminSession();
  errorLabel.textContent=err.message;
 }
 finally{busy=false;if(submit.isConnected){submit.disabled=false;submit.textContent=originalLabel;}}
};
 if(!demo){
  const form=$('#login-form'),input=$('#password');
  let timer,lastAttempt='',observed=input.value;
  const schedule=()=>{
   clearTimeout(timer);
   if(busy||!input.value||input.value===lastAttempt||!input.checkValidity())return;
   timer=setTimeout(()=>{
    if(!input.isConnected||busy||!input.value||input.value===lastAttempt||!input.checkValidity())return;
    lastAttempt=input.value;form.requestSubmit();
   },800);
  };
  form.addEventListener('submit',()=>{clearTimeout(timer);lastAttempt=input.value;});
  input.addEventListener('input',e=>{observed=input.value;if(!e.isComposing)schedule();});
  input.addEventListener('change',()=>{observed=input.value;schedule();});
  input.addEventListener('compositionend',schedule);
  const watcher=setInterval(()=>{
   if(!input.isConnected){clearInterval(watcher);clearTimeout(timer);return;}
   if(input.value!==observed){observed=input.value;schedule();}
  },250);
  if(input.value)schedule();
 }
}
function dashboard(){
 S.theme('',db.colors);
 $('#app').innerHTML=`<header class="app-header"><div class="title-bar"><div class="header-inner"><strong class="app-title" id="admin-title">フレカ管理</strong><div class="header-actions"><button type="button" class="btn primary site-a-header-add" id="site-a-header-add">＋ フレカを追加</button><button class="hamburger" id="menu-toggle" type="button" aria-label="メニューを開く" aria-expanded="false"><svg class="hamburger-lines" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="2" y="5" width="20" height="2"/><rect x="2" y="11" width="20" height="2"/><rect x="2" y="17" width="20" height="2"/></svg></button></div></div></div></header><div class="menu-scrim" id="menu-scrim"></div><nav class="hamburger-panel" id="hamburger-panel" aria-label="管理メニュー"><a href="index.html">公開画面へ切替</a><button data-menu-screen="cards">フレカ管理</button><button data-menu-screen="colors">カラー設定</button><button id="logout">ログアウト</button></nav><button class="drawer-close" id="drawer-close" type="button" aria-label="メニューを閉じる" aria-hidden="true">×</button><div class="admin-shell"><div id="admin-content" class="animated-content"></div></div><div id="dialog-host"></div>`;
 const menuBtn=$('#menu-toggle'),drawerClose=$('#drawer-close');
 updateLastSaved();
 const positionClose=()=>{const r=menuBtn.getBoundingClientRect();Object.assign(drawerClose.style,{left:r.left+'px',top:r.top+'px',width:r.width+'px',height:r.height+'px'});};
 const toggle=open=>{
  if(open)positionClose();
  menuBtn.setAttribute('aria-expanded',String(open));
  $('#hamburger-panel').classList.toggle('is-open',open);$('#menu-scrim').classList.toggle('is-open',open);
  drawerClose.classList.toggle('is-open',open);drawerClose.setAttribute('aria-hidden',String(!open));
  if(open)drawerClose.focus({preventScroll:true});else menuBtn.focus({preventScroll:true});
 };
 window.addEventListener('resize',()=>{if($('#hamburger-panel').classList.contains('is-open'))positionClose();});
 $('#menu-toggle').onclick=()=>toggle(!$('#hamburger-panel').classList.contains('is-open'));
 $('#menu-scrim').onclick=()=>toggle(false);
 $('#drawer-close').onclick=()=>toggle(false);
 $$('[data-menu-screen]').forEach(b=>b.onclick=()=>{if(siteACardBusy())return;const screen=b.dataset.menuScreen;mode=screen==='cards'?'cards':'memo';memoTab='colors';filter='';q='';toggle(false);draw();});
 $('#site-a-header-add').onclick=()=>{if(mode==='cards')openCardForm();};
 $('#logout').onclick=()=>{if(siteACardBusy()||pendingWrites){toast('保存処理が完了してからログアウトしてください');return;}clearAdminSession();loginScreen();};
 document.addEventListener('keydown',ev=>{if(ev.key==='Escape')toggle(false);});
 draw();
}
function updateLastSaved(){
 const el=$('#last-saved');if(!el)return;
 if(pendingWrites){el.textContent='保存中…';return;}
 const d=db.lastSavedAt?new Date(db.lastSavedAt):null;
 if(!d||!Number.isFinite(d.getTime())){el.textContent='保存:未記録';el.removeAttribute('title');return;}
 const parts=new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).formatToParts(d);
 const val=k=>parts.find(p=>p.type===k)?.value||'';
 const full=`${val('year')}/${val('month')}/${val('day')} ${val('hour')}:${val('minute')}`;
 el.textContent=`保存:${val('month')}/${val('day')} ${val('hour')}:${val('minute')}`;
 el.title=`最終保存: ${full}`;
}
// Writes are sent in the order the user made them. The UI is updated before awaiting GAS.
// On failure, cancel pending writes and restore the last confirmed state.
function save(action='save',payload={}){
 const snapshot=S.sanitize(db),sequence=++writeSeq;
 pendingWrites++;updateLastSaved();
 const task=saveTail.then(async()=>{
  if(sequence<=discardThrough)return false;
  try{
   let result;
   if(action!=='save'&&!S.isDemo()){
    try{result=await adminApi(action,payload);}
    catch(error){
     // Keep compatibility with the original GAS until the new backend is deployed.
     if(!/invalid action/i.test(error.message))throw error;
     result=await adminApi('save',{data:snapshot});
    }
   }else result=await adminApi('save',{data:snapshot});
   savedSnapshot=S.sanitize({...snapshot,lastSavedAt:result?.savedAt||savedSnapshot.lastSavedAt});
   db.lastSavedAt=savedSnapshot.lastSavedAt;
   updateLastSaved();
   return true;
  }catch(error){
   discardThrough=writeSeq;
   db=S.sanitize(savedSnapshot);
   draw();
   toast('保存失敗: '+error.message+'（変更を取り消しました）');
   if(!S.isDemo()&&/認証|期限|ログイン|token/i.test(error.message)){
    clearAdminSession();
    loginScreen();
   }
   return false;
  }finally{pendingWrites--;updateLastSaved();}
 });
 saveTail=task.then(()=>undefined);
 return task;
}
function filterbar(placeholder){return `<label class="search"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m16.5 16.5 5 5"/></svg><input id="search" type="search" placeholder="" aria-label="${esc(placeholder)}" autocomplete="off" value="${esc(q)}"></label>`;}
function charOptions(){return `<div class="character-filter" id="filter-row" aria-label="キャラクターを絞り込み"><button class="filter-pill filter-all ${!filter?'active':''}" data-filter="" style="${S.characterStyle('すべて',db.colors)}">すべて</button><div class="filter-scroll" tabindex="0" aria-label="左右にスクロールしてキャラクターを選択">${chars.map(c=>`<button class="filter-pill ${filter===c?'active':''}" data-filter="${esc(c)}" style="${S.characterStyle(c,db.colors)}">${esc(c)}</button>`).join('')}</div></div>`;}
function renderCards(){const rows=S.newestCards(db.cards.filter(x=>(!filter||x.chara===filter)&&(!mikukoOnly||siteAMikukoFlag(x.code))&&(!unnamedOnly||!siteAMikukoCode(x.code).trim()||siteAMikukoCode(x.code).trim()==='コーデ名未設定')&&norm(siteAMikukoCode(x.code)).includes(norm(q))));return `<div class="section-head"><h2>フレカ一覧 <small class="note">${rows.length}件</small></h2></div><div class="site-a-mikuko-search-row">${filterbar('コーデ名で検索')}<label class="site-a-mikuko-check site-a-mikuko-search-check"><input type="checkbox" id="site-a-mikuko-only" ${mikukoOnly?'checked':''} >ミクコ</label></div><div style="display:flex;justify-content:flex-end;margin:6px 0 9px"><label class="site-a-mikuko-check"><input type="checkbox" id="site-a-unnamed-only" ${unnamedOnly?'checked':''}>コーデ名未設定</label></div>${charOptions()}<div class="admin-card-grid">${rows.length?rows.map(x=>`<article class="admin-card ${siteAHiddenFlag(x.code)?'site-a-unlisted':''}"><div class="admin-image" data-view-image="${esc(x.id)}">${cardImage(x.image_url,siteAMikukoCode(x.code))}</div><div class="admin-card-body"><div class="admin-title">${esc(x.chara)}</div><div class="admin-sub">${esc(siteAMikukoCode(x.code))}${siteAHiddenFlag(x.code)?' ・ 非公開':''}</div><div class="row"><button class="tiny-btn" data-edit="cards:${esc(x.id)}">編集</button><button type="button" class="tiny-btn" data-visibility="${esc(x.id)}">${siteAHiddenFlag(x.code)?'公開':'非公開'}</button><button class="tiny-btn danger" data-remove="cards:${esc(x.id)}">削除</button></div></div></article>`).join(''):'<div class="placeholder-panel">フレカがありません</div>'}</div>`;}
function ownershipRows(){const rows=[...db.owned.map(x=>({...x,source:'owned'})),...db.plans.filter(x=>x.done).map(x=>({...x,source:'plans'}))];const map=new Map();for(const x of rows){const k=norm(x.code)+'|'+x.chara;if(!map.has(k))map.set(k,x);else if(x.source==='owned')map.set(k,x);}return [...map.values()];}
function renderOwned(){
 const rows=ownershipRows().filter(x=>(!filter||x.chara===filter)&&norm(x.code).includes(norm(q)));
 const map=new Map();for(const x of rows){const key=norm(x.code);if(!map.has(key))map.set(key,{code:x.code,entries:[]});map.get(key).entries.push(x);}
 return `<div class="section-head"><h2>所持コーデ <small class="note">${map.size}コーデ</small></h2><button class="btn primary" data-new="owned-group">追加</button></div>${filterbar('所持コーデ名で検索')}${charOptions()}<div class="owned-grid">${map.size?[...map.values()].map(x=>`<article class="owned-card"><div class="owned-card-layout"><button type="button" class="owned-thumb" data-edit-group="${esc(x.code)}" aria-label="${esc(x.code)}の画像を編集">${db.ownedImages?.[norm(x.code)]?`<img ${db.ownedImages[norm(x.code)].startsWith('idb:')?`data-owned-original="${esc(db.ownedImages[norm(x.code)])}"`:`src="${esc(db.ownedImages[norm(x.code)])}"`} alt="${esc(x.code)}の画像" loading="lazy">`:'<span>画像なし</span>'}</button><div class="owned-info"><strong>${esc(x.code)}</strong><div class="note">作成済：${x.entries.length}人</div><div class="chip-row">${x.entries.sort((a,b)=>chars.indexOf(a.chara)-chars.indexOf(b.chara)).map(e=>`<span class="chip" style="${S.characterStyle(e.chara,db.colors)}">${esc(e.chara)}</span>`).join('')}</div><div class="row" style="margin-top:12px"><button class="tiny-btn" data-edit-group="${esc(x.code)}">編集</button><button class="tiny-btn danger" data-remove-group="${esc(x.code)}">削除</button></div></div></div></article>`).join(''):'<div class="placeholder-panel">所持コーデがありません</div>'}</div>`;}
function renderPlans(){const filteredChars=filter?[filter]:chars;let content='';for(const c of filteredChars){const rows=db.plans.filter(x=>x.chara===c);if(!rows.length)continue;let blocks='';for(let i=0;i<rows.length;i+=4){const slice=rows.slice(i,i+4).filter(x=>norm(x.code+' '+x.chara).includes(norm(q)));if(!slice.length)continue;blocks+=`<div class="plan-set"><div class="plan-set-head"><span>${Math.floor(i/4)+1}セット目</span></div>${slice.map(x=>`<div class="plan-item"><input type="checkbox" data-check="${esc(x.id)}" ${x.done?'checked':''} aria-label="${esc(x.code)}の印刷完了"><div class="plan-content"><div class="name">${esc(x.code)}</div>${x.note?`<div class="plan-note">${esc(x.note)}</div>`:''}</div><div class="plan-actions"><button class="tiny-btn" data-edit="plans:${esc(x.id)}">編集</button><button class="tiny-btn danger" data-remove="plans:${esc(x.id)}">削除</button></div></div>`).join('')}</div>`;}if(blocks)content+=`<div class="plan-heading">${esc(c)}の印刷予定</div>${blocks}`;}
return `<div class="section-head"><h2>印刷予定</h2><button class="btn primary" data-new="plans">追加</button></div>${filterbar('キャラ名かコーデ名を検索')}${charOptions()}${content||'<div class="placeholder-panel">印刷予定がありません</div>'}`;}
function renderColors(){
 const get=c=>S.colorSpec(db.colors[c],DEFAULT_COLORS[c]);
 return `<div class="section-head"><h2>キャラ別カラー設定</h2><button class="btn primary" id="save-colors">カラーを保存</button></div>
 <div class="color-grid">${['すべて',...chars].map(c=>{const t=get(c),color=S.colorInfo(t.first),mixed=S.themeBackground(t);return `<div class="color-card" data-color-name="${esc(c)}">
 <strong>${esc(c)}</strong><div class="color-mode"><label><input type="radio" name="color-mode-${esc(c)}" data-mode-color="${esc(c)}" value="solid" ${t.mode==='solid'?'checked':''}>単色</label><label><input type="radio" name="color-mode-${esc(c)}" data-mode-color="${esc(c)}" value="gradient" ${t.mode==='gradient'?'checked':''}>グラデーション</label></div>
 <div class="color-control"><input type="color" data-picker="${esc(c)}" data-stop="first" value="${esc(t.first)}"><input type="text" data-hex="${esc(c)}" data-stop="first" value="${esc(t.first)}" maxlength="7" aria-label="${esc(c)}のカラー1"></div>
 <div class="color-control second-color ${t.mode==='solid'?'hidden':''}"><input type="color" data-picker="${esc(c)}" data-stop="second" value="${esc(t.second)}"><input type="text" data-hex="${esc(c)}" data-stop="second" value="${esc(t.second)}" maxlength="7" aria-label="${esc(c)}のカラー2"></div>
 <div class="color-sample" style="--sample:${esc(mixed)};--sample-on:${S.colorInfo(t.mode==='gradient'?S.themeMain(t):t.first).on}">サンプル文字 Aa</div></div>`}).join('')}</div>`;
}
// Leave the horizontal filter element mounted during character selection.
// Recreating it resets the user's scroll position even if scrollLeft is later restored.
function setAdminContent(html,preserveFilter){
 const host=$('#admin-content');
 const current=preserveFilter?$('#filter-row',host):null;
 if(!current){host.innerHTML=html;return;}
 const template=document.createElement('template');
 template.innerHTML=html;
 const nextRow=template.content.querySelector('#filter-row');
 const newNodes=[...template.content.childNodes];
 const index=newNodes.indexOf(nextRow);
 if(index<0){host.innerHTML=html;return;}
 // Do not remove the current filter row from the document at any point.
 for(const node of [...host.childNodes])if(node!==current)node.remove();
 current.before(...newNodes.slice(0,index));
 current.after(...newNodes.slice(index+1));
 $$('[data-filter]',current).forEach(button=>{
  button.classList.toggle('active',button.dataset.filter===filter);
  button.style.cssText=S.characterStyle(button.dataset.filter||'すべて',db.colors);
 });
}
function bindAdminCardActions(root){
 $('[data-edit]',root).forEach(b=>b.onclick=()=>{const [type,id]=b.dataset.edit.split(':');if(type==='cards')openCardForm(id);});
 $('[data-remove]',root).forEach(b=>b.onclick=()=>{const [type,id]=b.dataset.remove.split(':');if(type==='cards')remove(type,id);});
 $('[data-visibility]',root).forEach(b=>b.onclick=()=>toggleCardVisibility(b.dataset.visibility));
 $('[data-view-image]',root).forEach(b=>b.onclick=()=>{const x=db.cards.find(x=>x.id===b.dataset.viewImage);if(x?.image_url)showImage(x.image_url);});
}
function draw(preserveFilter=false){
 if(!token)return;
 S.theme(filter,db.colors);
 $('#admin-title').textContent=mode==='cards'?'フレカ管理':'カラー設定';
 $('#site-a-header-add')?.classList.toggle('hidden',mode!=='cards');
 $$('[data-menu-screen]').forEach(button=>button.classList.toggle('selected',button.dataset.menuScreen===(mode==='cards'?'cards':'colors')));
 setAdminContent(mode==='cards'?renderCards():renderColors(),preserveFilter);
 const mikukoCheckbox=$('#site-a-mikuko-only');if(mikukoCheckbox)mikukoCheckbox.onchange=e=>{mikukoOnly=e.target.checked;draw(true);};
 const unnamedCheckbox=$('#site-a-unnamed-only');if(unnamedCheckbox)unnamedCheckbox.onchange=e=>{unnamedOnly=e.target.checked;draw(true);};
 const input=$('#search');if(input){
   let composing=false;
   const commit=()=>{
    if(!input.isConnected)return;
    const val=input.value;if(q===val)return;q=val;
    if(mode==='cards'){
     const host=$('#admin-content'),grid=host.querySelector('.admin-card-grid');
     const template=document.createElement('template');template.innerHTML=renderCards();
     const next=template.content.querySelector('.admin-card-grid');
     const note=template.content.querySelector('.section-head .note');
     if(grid&&next){
      grid.replaceChildren(...next.childNodes);
      const count=host.querySelector('.section-head .note');if(count&&note)count.textContent=note.textContent;
      bindAdminCardActions(grid);return;
     }
    }
    const caret=input.selectionStart??val.length;draw();const fresh=$('#search');
    if(fresh){fresh.focus({preventScroll:true});try{fresh.setSelectionRange(caret,caret)}catch(_){}}
   };
   input.addEventListener('compositionstart',()=>{composing=true;});
   input.addEventListener('compositionend',()=>{composing=false;requestAnimationFrame(commit);});
   input.addEventListener('input',e=>{if(composing||e.isComposing)return;commit();});
  }
 $$('[data-filter]').forEach(b=>b.onclick=()=>{filter=b.dataset.filter;draw(true);});
 $$('[data-new]').forEach(b=>b.onclick=()=>openCardForm());
 $$('[data-edit-group]').forEach(b=>b.onclick=()=>openOwnershipForm(b.dataset.editGroup));
 $$('[data-remove-group]').forEach(b=>b.onclick=()=>removeOwnershipGroup(b.dataset.removeGroup));
 $$('[data-edit]').forEach(b=>b.onclick=()=>{const [type,id]=b.dataset.edit.split(':');if(type==='cards')openCardForm(id);});
 $$('[data-remove]').forEach(b=>b.onclick=()=>{const [type,id]=b.dataset.remove.split(':');if(type==='cards')remove(type,id);});
 $$('[data-visibility]').forEach(b=>b.onclick=()=>toggleCardVisibility(b.dataset.visibility));
 $$('[data-check]').forEach(b=>b.onchange=()=>{
  const x=db.plans.find(x=>x.id===b.dataset.check);if(!x)return;
  x.done=b.checked;
  b.closest('.plan-item')?.classList.add('just-checked');
  save('setPlanDone',{id:x.id,done:x.done});
 });
 $$('[data-view-image]').forEach(b=>b.onclick=()=>{const x=db.cards.find(x=>x.id===b.dataset.viewImage);if(x?.image_url)showImage(x.image_url);});
 hydrateOwnedImages($('#admin-content'));
 if(mode==='memo')initColors();}
function showImage(url){$('#dialog-host').innerHTML=`<div class="overlay" id="picture-modal"><img src="${esc(url)}" alt="拡大画像"><button class="overlay-close" id="picture-close">×</button></div>`;$('#picture-close').onclick=()=>$('#dialog-host').innerHTML='';$('#picture-modal').onclick=e=>{if(e.target.id==='picture-modal')$('#dialog-host').innerHTML='';};}
function closeForm(){$('#dialog-host').innerHTML='';}
function openOwnershipForm(code=''){
 const existing=ownershipRows().filter(x=>norm(x.code)===norm(code));
 const checked=new Set(existing.map(x=>x.chara));
 let pendingImage=db.ownedImages?.[norm(code)]||'';
 let pendingFile=null,localPreviewURL='';
 const renderButton=c=>`<label class="ownership-option ${checked.has(c)?'chosen':''}" style="${S.characterStyle(c,db.colors)}"><input type="checkbox" value="${esc(c)}" ${checked.has(c)?'checked':''}><span>${esc(c)}</span></label>`;
 $('#dialog-host').innerHTML=`<div class="dialog-shade" id="dialog-shade"><section class="dialog ownership-dialog" role="dialog" aria-modal="true" aria-label="${code?'所持コーデ編集':'所持コーデ登録'}"><button class="dialog-x" id="dialog-close" type="button" aria-label="閉じる">×</button><form id="owned-entry-form"><label class="field">コーデ名<input id="owned-code" maxlength="120" placeholder="コーデ名を入力" required value="${esc(code)}"></label><div class="ownership-image-picker"><div id="owned-image-preview" class="ownership-image-preview"></div><div class="ownership-image-actions"><label class="tiny-btn ownership-file-label">画像を選択<input id="owned-image-file" type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden></label><button type="button" id="owned-image-remove" class="tiny-btn">画像を削除</button></div></div><div class="ownership-options" role="group" aria-label="刷ったキャラクターを選択">${chars.map(renderButton).join('')}</div><div class="note ownership-count" id="ownership-count">作成済：${checked.size}人</div><div class="dialog-actions"><button class="btn primary" type="submit">保存する</button></div></form></section></div>`;
 const renderImage=async()=>{
  const area=$('#owned-image-preview');if(!area)return;
  const expected=pendingImage;
  const url=pendingFile?localPreviewURL:await ownedImageURL(expected);
  if(!area.isConnected||expected!==pendingImage)return;
  area.innerHTML=url?`<img src="${esc(url)}" alt="登録画像">`:'<span>画像なし</span>';
  $('#owned-image-remove').disabled=!pendingImage;
 };
 renderImage();
 $('#owned-image-file').onchange=async event=>{
  const file=event.target.files?.[0];if(!file)return;
  try{
   if(S.isDemo()){
    if(!file.type.startsWith('image/'))throw Error('画像ファイルを選択してください');
    if(file.size>30*1024*1024)throw Error('画像は30MB以下にしてください');
    if(localPreviewURL)URL.revokeObjectURL(localPreviewURL);
    localPreviewURL=URL.createObjectURL(file);
    pendingFile=file;
    pendingImage='idb:'+S.uuid();
   }else{
    pendingImage=await resizeOwnedImage(file);
    pendingFile=null;
   }
   renderImage();
  }catch(err){toast(err.message);}finally{event.target.value='';}
 };
 $('#owned-image-remove').onclick=()=>{pendingImage='';pendingFile=null;renderImage();};
 $('#dialog-close').onclick=closeForm;$('#dialog-shade').onclick=e=>{if(e.target.id==='dialog-shade')closeForm();};
 $$('.ownership-option input').forEach(input=>input.addEventListener('change',()=>{
   input.parentElement.classList.toggle('chosen',input.checked);$('#ownership-count').textContent='作成済：'+$$('.ownership-option input:checked').length+'人';
 }));
 $('#owned-code').focus();
 $('#owned-entry-form').onsubmit=async e=>{
   e.preventDefault();if(busy)return;
   const newCode=$('#owned-code').value.trim();const selected=new Set($$('.ownership-option input:checked').map(x=>x.value));
   if(!newCode||!selected.size){toast('キャラクターを1人以上選択してください');return;}
   const matched=norm(code), nextNorm=norm(newCode);
   // Avoid accidentally replacing another registered outfit with a rename.
   if(code&&nextNorm!==matched&&ownershipRows().some(x=>norm(x.code)===nextNorm)){toast('変更先のコーデ名は既に登録されています');return;}
   const backup=JSON.stringify(db);
   if(code){db.owned=db.owned.filter(x=>norm(x.code)!==matched);for(const plan of db.plans){if(norm(plan.code)===matched){plan.done=selected.has(plan.chara);if(plan.done)plan.code=newCode;}}}
   // For new outfit, an already completed plan already counts towards ownership.
   for(const c of selected){
     const alreadyPlan=db.plans.some(x=>norm(x.code)===nextNorm&&x.chara===c&&x.done);
     if(!alreadyPlan)db.owned.push({id:S.uuid(),code:newCode,chara:c});
   }
   const previousImage=db.ownedImages[matched]||'';
   if(code&&matched!==nextNorm)delete db.ownedImages[matched];
   if(pendingImage)db.ownedImages[nextNorm]=pendingImage;else delete db.ownedImages[nextNorm];
   try{
    if(pendingFile)await ownedBlobStore(pendingImage.slice(4),pendingFile);
    const pendingSave=save();
    closeForm();draw();
    if(previousImage&&previousImage!==pendingImage)pendingSave.then(ok=>{
     if(ok)ownedBlobDelete(previousImage).catch(console.warn);
    });
   }catch(err){db=S.sanitize(JSON.parse(backup));toast('画像の保存に失敗しました: '+err.message);}
 };
}
async function removeOwnershipGroup(code){
 if(!confirm(`「${code}」の所持登録を削除しますか？（このコーデの印刷予定の完了チェックも解除します）`))return;
 const backup=JSON.stringify(db);
 db.owned=db.owned.filter(x=>norm(x.code)!==norm(code));
 db.plans.forEach(x=>{if(norm(x.code)===norm(code))x.done=false;});
 const previousImage=db.ownedImages[norm(code)]||'';
 delete db.ownedImages[norm(code)];
 const pendingSave=save();draw();if(previousImage)pendingSave.then(ok=>{if(ok)ownedBlobDelete(previousImage).catch(console.warn);});
}
function openForm(type,id=''){
 if(type==='cards'){openCardForm(id);return;}
 editing={type,id};const source=db[type],row=source.find(x=>x.id===id),isPlan=type==='plans';
 $('#dialog-host').innerHTML=`<div class="dialog-shade" id="dialog-shade"><section class="dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title"><div class="row between dialog-heading"><h2 id="dialog-title">${id?'編集':'追加'}</h2><button class="dialog-x" id="dialog-close" type="button" aria-label="閉じる">×</button></div><form id="entry-form"><label class="field">コーデ名<input id="entry-code" maxlength="120" placeholder="コーデ名" required value="${esc(row?.code||'')}"></label><label class="field">マイキャラ<select id="entry-chara">${chars.map(c=>`<option value="${esc(c)}" ${c===(row?.chara||filter||chars[0])?'selected':''}>${esc(c)}</option>`).join('')}</select></label>${isPlan?`<label class="field">メモ<textarea id="entry-note" maxlength="600" rows="3" placeholder="メモ">${esc(row?.note||'')}</textarea></label>`:''}<div class="dialog-actions"><button class="btn primary" type="submit">保存</button></div></form></section></div>`;
 $('#dialog-close').onclick=closeForm;$('#dialog-shade').onclick=e=>{if(e.target.id==='dialog-shade')closeForm();};$('#entry-code').focus();
 $('#entry-form').onsubmit=async e=>{e.preventDefault();if(busy)return;const code=$('#entry-code').value.trim(),chara=$('#entry-chara').value;if(!code||!chars.includes(chara))return;
 const item={id:row?.id||uuid(),code,chara};if(isPlan){item.note=$('#entry-note').value.trim();item.done=row?.done||false;}
 const backup=JSON.stringify(db);if(row)Object.assign(row,item);else source.push(item);
 save(isPlan?'upsertPlan':'save',isPlan?{plan:item}:{});closeForm();draw();};
}

/* Editable live suggestions for Site A card names (limited to Site A's four characters). */
function siteANameCandidates(kind,entries,currentKey){
 const values=kind==='chara'?[...chars]:[];
 const rows=[...db.cards,...entries.filter(x=>x.key!==currentKey)];
 for(const row of rows)values.push((kind==='code'?siteAMikukoCode(row?.code):String(row?.[kind]||'')).trim());
 const seen=new Set();
 return values.filter(value=>{
  const key=norm(value);
  if(!key||seen.has(key))return false;
  seen.add(key);
  return true;
 });
}
function setupSiteACardSuggestions(root,entries){
 root._siteACardSuggestionsAbort?.abort();
 const controller=new AbortController();
 root._siteACardSuggestionsAbort=controller;
 let popup=$('#site-a-card-name-popup',root);
 if(!popup){
  popup=document.createElement('div');
  popup.id='site-a-card-name-popup';
  popup.className='site-a-name-popup';
  popup.setAttribute('role','listbox');
  root.appendChild(popup);
 }
 popup.hidden=true;popup.innerHTML='';
 let field=null,matched=[],selected=-1,applyingSuggestion=false;
 const composingInputs=new WeakSet();
 const hide=()=>{
  popup.hidden=true;popup.innerHTML='';matched=[];selected=-1;
  if(field){field.setAttribute('aria-expanded','false');field.removeAttribute('aria-activedescendant');}
 };
 const place=()=>{
  if(popup.hidden||!field?.isConnected)return;
  const input=field;
  if(matchMedia('(max-width:699px)').matches&&input.closest('.mobile-upload-page')){
   const anchor=input.parentElement;
   if(popup.parentElement!==anchor)anchor.appendChild(popup);
   const rect=input.getBoundingClientRect(),base=anchor.getBoundingClientRect();
   popup.style.position='absolute';
   popup.style.left=(rect.left-base.left)+'px';
   popup.style.top=(rect.bottom-base.top+4)+'px';
   popup.style.width=rect.width+'px';
   popup.style.maxHeight='180px';
   return;
  }
  if(popup.parentElement!==root)root.appendChild(popup);
  popup.style.position='';
  const rect=input.getBoundingClientRect();
  const viewport=window.visualViewport;
  const bottom=viewport?viewport.offsetTop+viewport.height:innerHeight;
  popup.style.left=rect.left+'px';
  popup.style.top=(rect.bottom+4)+'px';
  popup.style.width=rect.width+'px';
  popup.style.maxHeight=Math.max(36,Math.min(214,bottom-rect.bottom-8))+'px';
  const actual=popup.getBoundingClientRect();
  popup.style.left=(rect.left+(rect.left-actual.left))+'px';
  popup.style.top=(rect.bottom+4+(rect.bottom+4-actual.top))+'px';
 };
 const pick=value=>{
  const input=field;
  if(!input?.isConnected)return hide();
  if(typeof value!=='string')return hide();
  applyingSuggestion=true;
  try{
   // End the old IME composition BEFORE assigning the full candidate.
   // Never let insertText merge the candidate with the composing prefix.
   const ios=/iPad|iPhone|iPod/.test(navigator.userAgent)||
    (navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
   if(composingInputs.has(input)||ios){
    if(document.activeElement===input)input.blur();
    composingInputs.delete(input);
   }
   input.value=value;
   if(document.activeElement!==input)input.focus({preventScroll:true});
   // Focus/IME commit can restore an older prefix, so assign once more.
   input.value=value;
   input.setSelectionRange(value.length,value.length);
   input.dispatchEvent(new Event('input',{bubbles:true}));
  }finally{applyingSuggestion=false;}
  hide();
 };
 const show=input=>{
  field=input;
  const query=norm(input.value);
  if(!query)return hide();
  const kind=input.dataset.code?'code':'chara';
  const key=input.dataset.code||input.dataset.chara;
  matched=siteANameCandidates(kind,entries,key)
   .filter(value=>norm(value).includes(query))
   .sort((a,b)=>Number(!norm(a).startsWith(query))-Number(!norm(b).startsWith(query)))
   .slice(0,10);
  if(!matched.length)return hide();
  selected=-1;
  popup.innerHTML=matched.map((value,i)=>`<button type="button" role="option" id="site-a-name-option-${i}" aria-selected="false" class="site-a-name-option" data-suggestion="${i}">${esc(value)}</button>`).join('');
  popup.hidden=false;
  input.setAttribute('aria-expanded','true');
  $$('[data-suggestion]',popup).forEach(button=>{
   button.tabIndex=-1;
   // Select on a touch tap before Safari transfers focus to the button.
   let touch=null;
   button.addEventListener('touchstart',e=>{
    if(e.touches.length!==1){touch=null;return;}
    const t=e.touches[0];touch={x:t.clientX,y:t.clientY,id:t.identifier};
   },{passive:true});
   button.addEventListener('touchmove',e=>{
    const t=e.touches[0];
    if(touch&&(!t||Math.abs(t.clientX-touch.x)>8||Math.abs(t.clientY-touch.y)>8))touch=null;
   },{passive:true});
   button.addEventListener('touchcancel',()=>{touch=null;});
   button.addEventListener('touchend',e=>{
    if(!touch||!Array.from(e.changedTouches).some(t=>t.identifier===touch.id)){touch=null;return;}
    touch=null;
    if(e.cancelable)e.preventDefault();
    pick(matched[Number(button.dataset.suggestion)]);
   },{passive:false});
   button.addEventListener('mousedown',e=>e.preventDefault());
   button.addEventListener('click',()=>pick(matched[Number(button.dataset.suggestion)]));
  });
  place();
 };
 const highlight=()=>{
  $$('[data-suggestion]',popup).forEach((button,i)=>{
   const on=i===selected;
   button.classList.toggle('is-active',on);
   button.setAttribute('aria-selected',String(on));
   if(on){field.setAttribute('aria-activedescendant',button.id);if(button.offsetTop<popup.scrollTop)popup.scrollTop=button.offsetTop;
    else if(button.offsetTop+button.offsetHeight>popup.scrollTop+popup.clientHeight)popup.scrollTop=button.offsetTop+button.offsetHeight-popup.clientHeight;}
  });
  if(selected<0)field.removeAttribute('aria-activedescendant');
 };
 $$('input[data-code],input[data-chara]',root).forEach(input=>{
  input.setAttribute('role','combobox');
  input.setAttribute('aria-autocomplete','list');
  input.setAttribute('aria-controls',popup.id);
  input.setAttribute('aria-expanded','false');
  input.autocomplete='off';
  input.addEventListener('compositionstart',()=>composingInputs.add(input));
  input.addEventListener('compositionend',()=>{composingInputs.delete(input);if(!applyingSuggestion)show(input);});
  input.addEventListener('input',()=>{if(!applyingSuggestion)show(input);});
  input.addEventListener('focus',()=>{if(!applyingSuggestion)show(input);});
  input.addEventListener('keydown',e=>{
   if(e.isComposing||e.keyCode===229||field!==input||popup.hidden)return;
   if(e.key==='ArrowDown'||e.key==='ArrowUp'){
    e.preventDefault();
    selected=e.key==='ArrowDown'?(selected+1)%matched.length:(selected-1+matched.length)%matched.length;
    highlight();
   }else if(e.key==='Enter'){
    e.preventDefault();e.stopPropagation();
    pick(matched[selected>=0?selected:0]);
   }else if(e.key==='Escape'){e.preventDefault();e.stopPropagation();hide();}
   else if(e.key==='Tab')hide();
  });
  input.addEventListener('blur',()=>setTimeout(()=>{if(field===input&&!popup.contains(document.activeElement))hide();},100));
 });
 const reposition=()=>{if(!popup.hidden){if(field?.isConnected)place();else hide();}};
 root.addEventListener('scroll',reposition,{passive:true,capture:true,signal:controller.signal});
 window.addEventListener('scroll',reposition,{passive:true,signal:controller.signal});
 window.addEventListener('resize',reposition,{passive:true,signal:controller.signal});
 // Native page scrolling on mobile; viewport changes only reposition suggestions.
 const vv=window.visualViewport;
 vv?.addEventListener('resize',reposition,{passive:true,signal:controller.signal});
 vv?.addEventListener('scroll',reposition,{passive:true,signal:controller.signal});
}

function openCardForm(id=''){
 if(siteACardBusy())return;
 const existing=db.cards.find(x=>x.id===id);
 const defaultChara=existing?.chara||filter||'';
 let entries=existing?[{key:uuid(),id:existing.id,code:siteAMikukoCode(existing.code),chara:defaultChara,mikuko:siteAMikukoFlag(existing.code),hidden:siteAHiddenFlag(existing.code),image:existing.image_url||''}]:[];
 const single=!!existing,demo=S.isDemo();
 let submitting=false,copyFirstChara=false;
 const previewUrls=new Set();
 const closeCard=()=>{root._siteACardSuggestionsAbort?.abort();for(const u of previewUrls)URL.revokeObjectURL(u);previewUrls.clear();closeForm();};
 const fileInput='<input id="card-files" type="file" accept="image/png,image/jpeg,image/webp,image/gif" '+(single?'':'multiple')+' hidden>'; 
 const urlMode='';
 $('#dialog-host').innerHTML=`<div class="dialog-shade" id="dialog-shade"><section class="dialog card-entry-dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title"><div class="row between dialog-heading site-a-card-heading"><h2 id="dialog-title">${single?'フレカを編集':'フレカを追加'}</h2><div class="site-a-card-heading-right">${single?`<label class="site-a-mikuko-check"><input type="checkbox" id="site-a-edit-mikuko" ${entries[0].mikuko?'checked':''}>ミクコ</label>`:''}<button class="dialog-x" id="dialog-close" type="button" aria-label="閉じる">×</button></div></div><form id="card-form"><div class="card-upload-zone" id="upload-zone" role="button" tabindex="0"><span class="upload-symbol">＋</span><strong>画像を選択</strong><span class="upload-hint">またはここにドロップ</span></div>${fileInput}${urlMode}<label id="site-a-chara-copy-row" class="card-chara-bulk hidden"><input type="checkbox" id="site-a-chara-copy">一番上のキャラ名を全てのキャラ名欄に反映する</label><div id="upload-entries" class="upload-entries"></div><div class="dialog-actions ${single?'':'hidden'}" id="card-submit-actions"><button class="btn primary" type="submit">保存</button></div></form></section></div>
 <div class="overlay hidden" id="site-a-duplicates-modal" role="dialog" aria-modal="true" aria-label="同一フレカ一覧">
  <section class="site-a-duplicates-panel">
   <div class="site-a-duplicates-heading"><strong id="site-a-duplicates-title">同一フレカ</strong><button type="button" class="site-a-duplicates-close" id="site-a-duplicates-close" aria-label="閉じる">×</button></div>
   <div class="site-a-duplicates-grid" id="site-a-duplicates-grid"></div>
  </section>
 </div>
 <div class="overlay hidden" id="site-a-duplicate-zoom" role="dialog" aria-modal="true" aria-label="同一フレカの拡大">
  <img id="site-a-duplicate-zoom-image" alt="同一フレカの拡大">
  <button type="button" class="overlay-close" id="site-a-duplicate-zoom-close" aria-label="閉じる">×</button>
 </div>`;
 const root=$('#dialog-host');
 const mobilePage=matchMedia('(max-width:699px)').matches&&!single;
 if(mobilePage){
  const shade=$('#dialog-shade');
  shade.classList.add('mobile-upload-page');
  shade.querySelector('section').setAttribute('aria-modal','false');
  shade.querySelector('section').setAttribute('role','main');
  const close=$('#dialog-close');
  const heading=close.closest('.dialog-heading');
  heading.classList.remove('row','between');
  heading.classList.add('mobile-upload-heading');
  heading.prepend(close);
  close.textContent='< 戻る';
  close.setAttribute('aria-label','フレカ一覧に戻る');
  window.scrollTo({top:0,behavior:'instant'});
 }

 const duplicatesModal=$('#site-a-duplicates-modal',root);
 const duplicatesGrid=$('#site-a-duplicates-grid',root);
 const zoom=$('#site-a-duplicate-zoom',root);
 const zoomImage=$('#site-a-duplicate-zoom-image',root);
 const closeDuplicateZoom=()=>{zoom.classList.add('hidden');zoomImage.removeAttribute('src');};
 const closeDuplicates=()=>{closeDuplicateZoom();duplicatesModal.classList.add('hidden');duplicatesGrid.innerHTML='';};
 $('#site-a-duplicates-close',root).onclick=closeDuplicates;
 $('#site-a-duplicate-zoom-close',root).onclick=closeDuplicateZoom;
 duplicatesModal.onclick=e=>{if(e.target===duplicatesModal)closeDuplicates();};
 zoom.onclick=e=>{if(e.target===zoom)closeDuplicateZoom();};
 root.addEventListener('keydown',e=>{
  if(e.key!=='Escape')return;
  if(!zoom.classList.contains('hidden')){e.stopPropagation();closeDuplicateZoom();}
  else if(!duplicatesModal.classList.contains('hidden')){e.stopPropagation();closeDuplicates();}
 });
 const duplicateMatches=row=>{
  const chara=norm(String(row.chara||'').trim());
  const code=norm(String(row.code||'').trim());
  if(!chara||!code)return [];
  return db.cards.filter(card=>norm(String(card.chara||'').trim())===chara
   && norm(siteAMikukoCode(card.code))===code
   && siteAMikukoFlag(card.code)===!!row.mikuko);
 };
 const duplicateKey=(chara,code,mikuko)=>JSON.stringify([chara,code,!!mikuko]);
 const refreshDuplicates=()=>{
  if(single)return;
  // Index once for multi-image uploads instead of scanning the full list per row.
  const counts=entries.length>1&&entries.some(x=>String(x.chara||'').trim()&&String(x.code||'').trim())?new Map():null;
  if(counts)for(const card of db.cards){
   const key=duplicateKey(norm(String(card.chara||'').trim()),norm(siteAMikukoCode(card.code)),siteAMikukoFlag(card.code));
   counts.set(key,(counts.get(key)||0)+1);
  }
  for(const row of entries){
   const button=$('[data-duplicate="'+row.key+'"]',root);
   if(!button)continue;
   const chara=norm(String(row.chara||'').trim()),code=norm(String(row.code||'').trim());
   const count=counts?(chara&&code?counts.get(duplicateKey(chara,code,row.mikuko))||0:0):duplicateMatches(row).length;
   button.textContent='同一:'+count+'件';
   button.disabled=count===0;
   button.setAttribute('aria-label',count?'一致する登録済みフレカ '+count+'件を表示':'一致する登録済みフレカはありません');
  }
 };
 const showDuplicates=key=>{
  const row=entries.find(x=>x.key===key);
  if(!row)return;
  const matches=duplicateMatches(row);
  if(!matches.length)return;
  $('#site-a-duplicates-title',root).textContent='同一フレカ '+matches.length+'件';
  duplicatesGrid.innerHTML=matches.map((card,i)=>`<button type="button" class="site-a-duplicate-image" data-duplicate-image="${i}" aria-label="${esc(card.chara+' '+siteAMikukoCode(card.code))}の画像を拡大">${card.image_url?`<img src="${esc(card.image_url)}" alt="${esc(siteAMikukoCode(card.code))}" loading="lazy">`:'<span>画像なし</span>'}</button>`).join('');
  $$('[data-duplicate-image]',duplicatesGrid).forEach(button=>button.onclick=()=>{
   const card=matches[Number(button.dataset.duplicateImage)];
   if(!card?.image_url)return;
   zoomImage.src=card.image_url;
   zoom.classList.remove('hidden');
  });
  duplicatesModal.classList.remove('hidden');
 };
 const syncFirstChara=()=>{
  if(!copyFirstChara||entries.length<2)return;
  const first=entries[0].chara;
  for(let i=1;i<entries.length;i++)entries[i].chara=first;
  $('#upload-entries')?.querySelectorAll('input[data-chara]').forEach((input,i)=>{if(i>0)input.value=first;});
  refreshDuplicates();
 };
 const paint=()=>{
  if(entries.length<2)copyFirstChara=false;
  $('#upload-entries').innerHTML=entries.map((row,i)=>`<div class="upload-entry" data-entry="${esc(row.key)}"><div class="upload-thumb">${row.image?`<img src="${esc(row.image)}" alt="画像プレビュー" loading="lazy" decoding="async">`:'<span>画像なし</span>'}</div><div class="upload-fields"><input type="text" data-chara="${esc(row.key)}" aria-label="${i+1}件目のキャラ名" placeholder="キャラ名" maxlength="120" value="${esc(row.chara)}" required><input data-code="${esc(row.key)}" maxlength="120" aria-label="${i+1}件目のコーデ名" placeholder="コーデ名" value="${esc(row.code)}" required></div>${!single?`<div class="site-a-upload-tags"><label class="site-a-mikuko-check site-a-upload-mikuko"><input type="checkbox" data-mikuko="${esc(row.key)}" ${row.mikuko?'checked':''}>ミクコ</label><button type="button" class="site-a-duplicate-count" data-duplicate="${esc(row.key)}" disabled>同一:0件</button></div>`:''}${!single&&entries.length>1?`<button type="button" data-remove-entry="${esc(row.key)}" class="upload-remove" aria-label="${i+1}件目を削除">×</button>`:''}</div>`).join('');
  const bulkRow=$('#site-a-chara-copy-row'),bulkCheck=$('#site-a-chara-copy');
  bulkRow.classList.toggle('hidden',single||entries.length<2);
  bulkCheck.checked=copyFirstChara;
  bulkCheck.onchange=()=>{copyFirstChara=bulkCheck.checked;syncFirstChara();refreshDuplicates();};
  syncFirstChara();
  refreshDuplicates();
  $('#card-submit-actions').classList.toggle('hidden',entries.length===0);
  $$('[data-duplicate]',root).forEach(el=>el.onclick=()=>showDuplicates(el.dataset.duplicate));
  $$('[data-code]',root).forEach(el=>el.addEventListener('input',()=>{const row=entries.find(x=>x.key===el.dataset.code);if(row)row.code=el.value;refreshDuplicates();}));
  $$('[data-chara]',root).forEach((el,i)=>el.addEventListener('input',()=>{
   const row=entries.find(x=>x.key===el.dataset.chara);if(row)row.chara=el.value;
   if(copyFirstChara){
    if(i===0)syncFirstChara();
    else{copyFirstChara=false;bulkCheck.checked=false;}
   }
   refreshDuplicates();
  }));
  $$('[data-mikuko]',root).forEach(el=>el.onchange=()=>{
   const row=entries.find(x=>x.key===el.dataset.mikuko);
   if(row)row.mikuko=el.checked;
   refreshDuplicates();
  });
  const editMikuko=$('#site-a-edit-mikuko');
  if(single&&editMikuko)editMikuko.onchange=()=>{entries[0].mikuko=editMikuko.checked;};
  $$('[data-remove-entry]',root).forEach(b=>b.onclick=()=>{entries=entries.filter(x=>x.key!==b.dataset.removeEntry);paint();});
  setupSiteACardSuggestions(root,entries);
 };
 const addFiles=async files=>{
  const list=[...files];if(!list.length)return;
  
  const zone=$('#upload-zone');zone.classList.add('upload-busy');
  for(const file of list){try{
   if(!['image/png','image/jpeg','image/webp','image/gif'].includes(file.type))throw Error('PNG・JPEG・WebP・GIFを選択してください');
   if(file.size>8*1024*1024)throw Error('画像は8MB以下にしてください');
   const img=demo?await resize(file):URL.createObjectURL(file);
   if(!demo)previewUrls.add(img);
   if(single){entries[0].image=img;entries[0].file=demo?null:file;}
   else entries.push({key:uuid(),id:'',code:'',chara:filter||'',mikuko:false,hidden:false,image:img,file:demo?null:file});
  }catch(err){toast(err.message);}}
  if(zone.isConnected)zone.classList.remove('upload-busy');
  paint();if(!mobilePage)$('#upload-entries [data-code]')?.focus();
 };
 $('#dialog-close').onclick=closeCard;
 $('#dialog-shade').onclick=e=>{if(e.target.id==='dialog-shade')closeCard();};
 {
  $('#upload-zone').onclick=()=>$('#card-files').click();
  $('#upload-zone').onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();$('#card-files').click();}};
  $('#card-files').onchange=e=>{addFiles(e.target.files);e.target.value='';};
  const zone=$('#upload-zone');
  zone.ondragover=e=>{e.preventDefault();zone.classList.add('dragging');};
  zone.ondragleave=()=>zone.classList.remove('dragging');
  zone.ondrop=e=>{e.preventDefault();zone.classList.remove('dragging');addFiles(e.dataTransfer.files);};
 }
 $('#card-form').onsubmit=async e=>{
 e.preventDefault();
 if(busy||submitting||cardSubmissionInProgress)return;
 const valid=entries.map(row=>({...row,code:String(row.code||'').trim(),chara:String(row.chara||'').trim()}));
 if(!valid.length){toast('画像を追加してください');return;}
 if(valid.some(row=>!row.code||!chars.includes(row.chara))){toast('コーデ名とサイトAのキャラ名を入力してください');return;}
 if(valid.some(row=>siteAMikukoEncode(row.code,!!row.mikuko,!!row.hidden).length>120)){
  toast('コーデ名と設定を合わせて120文字以内にしてください（ミクコ＋非公開の場合は114文字以内）');
  return;
 }
 submitting=true;
 cardSubmissionInProgress=true;
 const button=$('#card-submit-actions button[type="submit"]');
 if(button)button.disabled=true;
 closeCard();
 siteACardProgress('フレカを保存中… このページを閉じないでください');
 try{
  const fileRows=valid.filter(row=>row.file);
  if(!demo){
   await runCardUploadQueue(fileRows,async(row,raw)=>{
    const image=await adminApi('uploadImage',{filename:row.file.name,mimeType:row.file.type,base64:raw});
    if(!image?.url||!/^https:\/\//.test(image.url))throw Error('画像URLが取得できませんでした');
    row.image=image.url;
   },(done,total)=>siteACardProgress(`画像をアップロード中 ${done}/${total}件。このページを閉じないでください`));
  }
  const now=new Date().toISOString();
  for(const row of valid){
   const card={id:row.id||uuid(),code:siteAMikukoEncode(row.code,!!row.mikuko,!!row.hidden),chara:row.chara,image_url:row.image,updated_at:now};
   const old=db.cards.find(c=>c.id===row.id);
   if(old)Object.assign(old,card);
   else db.cards.push(card);
  }
  db.lastCardsUpdated=now;
  // Avoid rebuilding every image when only an existing card's labels changed.
  if(single&&fileRows.length===0&&!filter&&!q&&!mikukoOnly&&!unnamedOnly){
   const card=valid[0];
   const entry=$$('[data-edit]').find(b=>b.dataset.edit==='cards:'+card.id)?.closest('.admin-card');
   const displayedIds=$$('[data-edit]').map(b=>b.dataset.edit);
   const sortedIds=S.newestCards(db.cards).map(c=>'cards:'+c.id);
   const sameOrder=displayedIds.length===sortedIds.length&&displayedIds.every((key,i)=>key===sortedIds[i]);
   if(entry&&sameOrder){
    const title=$('.admin-title',entry),subtitle=$('.admin-sub',entry);
    if(title)title.textContent=card.chara;
    if(subtitle)subtitle.textContent=siteAMikukoCode(card.code)+(card.hidden?' ・ 非公開':'');
   }else draw();
  }else draw();
  siteACardProgress('フレカを保存中… このページを閉じないでください');
  const ok=await save();
  if(ok)toast('保存しました');
  else alert('フレカを保存できませんでした。変更は元に戻しました。');
 }catch(err){
  console.error(err);
  alert('フレカの保存に失敗しました：'+err.message);
 }finally{
  cardSubmissionInProgress=false;
  submitting=false;
  hideSiteACardProgress();
 }
};

 paint();
}
async function resizeOwnedImage(file){
 if(!file.type.startsWith('image/'))throw Error('画像ファイルを選択してください');
 if(file.size>16*1024*1024)throw Error('画像は16MB以下にしてください');
 return await new Promise((resolve,reject)=>{
  const reader=new FileReader();reader.onerror=()=>reject(Error('画像を読み込めません'));
  reader.onload=()=>{
   const image=new Image();image.onerror=()=>reject(Error('画像形式を確認してください'));
   image.onload=()=>{
    try{
     // GAS/Sheets stores only a thumbnail; keep PNG transparency, never fill white.
     const canvas=document.createElement('canvas');
     let longest=Math.min(320,Math.max(image.width,image.height));
     let result='';
     while(longest>=24){
      const ratio=Math.min(1,longest/Math.max(image.width,image.height));
      canvas.width=Math.max(1,Math.round(image.width*ratio));
      canvas.height=Math.max(1,Math.round(image.height*ratio));
      canvas.getContext('2d').clearRect(0,0,canvas.width,canvas.height);
      canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
      result=canvas.toDataURL('image/png');
      if(result.length<=36000){resolve(result);return;}
      longest=Math.floor(longest*.82);
     }
     reject(Error('画像が大きすぎます。GASでは透過PNGの小さいサムネイルのみ保存できます'));
    }catch(err){reject(err);}
   };image.src=reader.result;
  };reader.readAsDataURL(file);
 });
}
async function resize(file){if(!file.type.startsWith('image/'))throw Error('画像を指定してください');if(file.size>16*1024*1024)throw Error('画像は16MB以下にしてください');return new Promise((resolve,reject)=>{const r=new FileReader();r.onerror=()=>reject(Error('画像を読み込めません'));r.onload=()=>{const image=new Image();image.onerror=()=>reject(Error('画像形式が不正です'));image.onload=()=>{const canvas=document.createElement('canvas');const ratio=Math.min(1,900/Math.max(image.width,image.height));canvas.width=Math.max(1,Math.round(image.width*ratio));canvas.height=Math.max(1,Math.round(image.height*ratio));canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);resolve(canvas.toDataURL('image/jpeg',.76));};image.src=r.result;};r.readAsDataURL(file);});}
async function toggleCardVisibility(id){
 if(siteACardBusy())return;
 if(pendingWrites){toast('保存処理中です。完了後に操作してください');return;}
 const card=db.cards.find(x=>String(x.id)===String(id));
 if(!card)return;
 const meta=siteACodeMeta(card.code),hidden=!meta.hidden;
 const newCode=siteAMikukoEncode(meta.code,meta.mikuko,hidden);
 if(newCode.length>120){
  toast('非公開設定にはコーデ名を117文字以内（ミクコも設定する場合は114文字以内）にしてください');
  return;
 }
 cardSubmissionInProgress=true;
 card.code=newCode;
 db.lastCardsUpdated=new Date().toISOString();
 draw();
 siteACardProgress('公開状態を保存中… このページを閉じないでください');
 try{
  const ok=await save();
  if(ok)toast(hidden?'非公開にしました':'公開しました');
  else alert('公開状態を保存できませんでした。変更は元に戻しました。');
 }finally{
  cardSubmissionInProgress=false;
  hideSiteACardProgress();
 }
}
async function remove(type,id){if(siteACardBusy())return;const list=db[type],idx=list.findIndex(x=>x.id===id);if(idx<0||!confirm('「'+list[idx].code+'」を削除しますか？'))return;const backup=JSON.stringify(db);list.splice(idx,1);if(type==='cards')db.lastCardsUpdated=new Date().toISOString();save();draw();}
function initColors(){
 const pending=JSON.parse(JSON.stringify(db.colors));
 const get=c=>S.colorSpec(pending[c],DEFAULT_COLORS[c]);
 function preview(wrap,c){
  const t=get(c);pending[c]=t;
  $('.second-color',wrap).classList.toggle('hidden',t.mode!=='gradient');
  const sample=$('.color-sample',wrap);
  sample.style.setProperty('--sample',S.themeBackground(t));
  // Approximate average brightness for gradient text.
  const a=S.colorInfo(t.first),b=S.colorInfo(t.second);
  sample.style.setProperty('--sample-on',t.mode==='solid'?a.on:(a.on===b.on?a.on:'#171717'));
 }
 $$('[data-mode-color]').forEach(el=>el.onchange=()=>{
  const c=el.dataset.modeColor,t=get(c);t.mode=el.value;pending[c]=t;preview(el.closest('.color-card'),c);
 });
 $$('[data-picker]').forEach(el=>el.oninput=()=>{
  const c=el.dataset.picker,t=get(c);t[el.dataset.stop]=el.value;pending[c]=t;
  const wrap=el.closest('.color-card');$(`[data-hex][data-stop="${el.dataset.stop}"]`,wrap).value=el.value;preview(wrap,c);
 });
 $$('[data-hex]').forEach(el=>el.oninput=()=>{
  const hex=cleanColor(el.value);if(!hex)return;
  const c=el.dataset.hex,t=get(c);t[el.dataset.stop]=hex;pending[c]=t;
  const wrap=el.closest('.color-card');$(`[data-picker][data-stop="${el.dataset.stop}"]`,wrap).value=hex;preview(wrap,c);
 });
 $('#save-colors').onclick=async()=>{
  for(const el of $$('[data-hex]'))if(!cleanColor(el.value)){toast('カラーコードは #RRGGBB で入力してください');el.focus();return;}
  const backup=JSON.parse(JSON.stringify(db.colors));db.colors=pending;
  const savedColors=JSON.parse(JSON.stringify(pending));
  save().then(ok=>{
   if(ok){try{localStorage.setItem('site_a_public_colors_v1',JSON.stringify({colors:savedColors,syncedAt:Date.now()}));}catch(_){}}
  });
  S.theme('',db.colors);draw();
 };
}
if(S.isDemo() && /^https?:$/.test(location.protocol) && !['localhost','127.0.0.1','[::1]'].includes(location.hostname)) {
 $('#app').innerHTML='<main class="auth-screen"><div class="login-panel"><h1>管理画面の準備中</h1><p class="note">サイトA専用の管理GASを設定すると新しい管理機能が使えます。以前のフレカ管理は引き続き利用できます。</p><p><a href="legacy-edit.html">旧フレカ管理画面を開く</a></p><p><a href="index.html">公開画面へ戻る</a></p></div></main>';
} else {
 restoreAdminTab();
}
})();
