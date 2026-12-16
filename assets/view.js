(async()=>{'use strict';const S=window.SiteD,{ $, $$, esc,norm,api,cardImage,buildCharacterNav,theme,toast}=S;
const COLOR_CACHE_KEY='site_a_public_colors_v1';
// Site A GAS keeps Mikuko and non-public flags as invisible code suffixes.
// Decode both; never show either suffix in names or search results.
const MIKUKO_CODE_MARK='\u2064\u2064\u2064';
const NONPUBLIC_CODE_MARK='\u2062\u2062\u2062';
const stripMikuko=card=>{
 let code=String(card.code??''),mikuko=false,hidden=false;
 for(;;){
  if(code.endsWith(MIKUKO_CODE_MARK)){
   code=code.slice(0,-MIKUKO_CODE_MARK.length);mikuko=true;
  }else if(code.endsWith(NONPUBLIC_CODE_MARK)){
   code=code.slice(0,-NONPUBLIC_CODE_MARK.length);hidden=true;
  }else break;
 }
 return {...card,code,
  mikuko:mikuko||card.mikuko===true||String(card.mikuko).toLowerCase()==='true',
  hidden:hidden||card.hidden===true||card.visible===false};
};
function initialPublicColors(){
 const boot=window.SITE_D_BOOTSTRAP_COLORS||{};
 const bootTime=Date.parse(boot.syncedAt||'')||0;
 let initial={...S.DEFAULT_COLORS,...(boot.colors||{})};
 try{
  const stored=JSON.parse(localStorage.getItem(COLOR_CACHE_KEY)||'null');
  if(stored?.colors && Number(stored.syncedAt)>bootTime)
   initial={...initial,...stored.colors};
 }catch(_){}
 return initial;
}
const offline=window.FrecaOffline;
const DESIGN_KEY='site_a_apple_design_trial_v1';
let appleTrial=true;try{appleTrial=localStorage.getItem(DESIGN_KEY)!=='off';}catch(_){}
document.body.classList.toggle('apple-design-trial',appleTrial);
let freshData=null,onlineLoad=false,lastRefresh=0;
let cards=[],colors=initialPublicColors(),character='',query='',mikukoOnly=false,lastCardsUpdated='';const wideGrid=window.matchMedia('(min-width: 1400px)');

function dateUpdate(){
 const timestamps=[Date.parse(lastCardsUpdated||''),...cards.map(x=>Date.parse(x.updated_at||x.created_at||''))].filter(Number.isFinite);
 if(!timestamps.length)return '更新:未記録';
 const d=new Date(Math.max(...timestamps));
 return `更新:${d.getFullYear()}${String(d.getMonth()+1).padStart(2,'0')}${String(d.getDate()).padStart(2,'0')}`;
}
$('#app').innerHTML=`<header class="app-header"><div class="title-bar"><div class="header-inner"><div class="app-title">${esc(window.SITE_D_CONFIG.appName)}</div><div class="view-header-actions"><span class="header-date" id="update"></span><button class="hamburger" id="menu-toggle" type="button" aria-label="メニューを開く" aria-expanded="false"><svg class="hamburger-lines" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="2" y="5" width="20" height="2"/><rect x="2" y="11" width="20" height="2"/><rect x="2" y="17" width="20" height="2"/></svg></button></div></div></div></header><div class="menu-scrim" id="menu-scrim"></div><nav class="hamburger-panel" id="hamburger-panel" aria-label="メニュー"><a href="edit.html">管理画面へ切替</a><a href="./?refresh=1" data-freca-refresh>再読み込み</a><a href="#" id="offline-save">オフライン保存</a><a href="#" id="offline-clear" hidden style="display:none">保存データを削除</a><div id="offline-status" role="status" aria-live="polite" style="padding:8px 16px;font-size:12px;color:#736e7a;line-height:1.6"></div><button type="button" id="apple-design-toggle"></button><div class="freca-build" style="margin-top:auto;padding:12px 16px 0;color:#99939f;font-size:10px;line-height:1.4;font-weight:400;text-align:left">Build ${document.querySelector('meta[name="freca-release"]')?.content||'不明'}</div></nav><button class="drawer-close" id="drawer-close" type="button" aria-label="メニューを閉じる" aria-hidden="true">×</button><div class="container search-dock"><div class="site-a-public-search-row"><label class="search"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m16.5 16.5 5 5"/></svg><input id="query" type="search" placeholder="" aria-label="コーデ名で検索" autocomplete="off" spellcheck="false"></label><label class="site-a-public-filter-check"><input type="checkbox" id="public-mikuko-only">ミクコ</label></div></div><div id="character-navigation"></div><main class="container"><div class="card-grid animated-grid" id="grid"></div><div class="infinite-loader" id="infinite-loader" role="status" aria-live="polite" hidden><span class="infinite-loader-dot" aria-hidden="true"></span>続きを表示中…</div></main><div class="overlay hidden" id="overlay"><img id="full-image" alt="フレカ拡大"><button class="overlay-close" id="close" aria-label="閉じる">×</button></div>`;
const menuBtn=$('#menu-toggle'),menuPanel=$('#hamburger-panel'),menuScrim=$('#menu-scrim');
const drawerClose=$('#drawer-close');
function positionClose(){const r=menuBtn.getBoundingClientRect();Object.assign(drawerClose.style,{left:r.left+'px',top:r.top+'px',width:r.width+'px',height:r.height+'px'});}
function toggleMenu(open){
 if(open)positionClose();
 menuBtn.setAttribute('aria-expanded',String(open));
 menuPanel.classList.toggle('is-open',open);menuScrim.classList.toggle('is-open',open);
 drawerClose.classList.toggle('is-open',open);drawerClose.setAttribute('aria-hidden',String(!open));
 if(open)drawerClose.focus({preventScroll:true});else menuBtn.focus({preventScroll:true});
}
window.addEventListener('resize',()=>{if(menuPanel.classList.contains('is-open'))positionClose();});
menuBtn.onclick=()=>toggleMenu(!menuPanel.classList.contains('is-open'));
menuScrim.onclick=()=>toggleMenu(false);
$('#drawer-close').onclick=()=>toggleMenu(false);
document.addEventListener('keydown',e=>{if(e.key==='Escape')toggleMenu(false);});
const navRoot=$('#character-navigation');
const nav=buildCharacterNav(c=>{character=c;render();},{colors});navRoot.innerHTML=nav.html;const navActions=nav.init(navRoot);
const trialButton=$('#apple-design-toggle'),navInner=navRoot.querySelector('.bottom-nav-inner');
const lens=document.createElement('span');lens.className='apple-nav-lens';lens.setAttribute('aria-hidden','true');navInner?.prepend(lens);
function updateLens(){
 if(!appleTrial||!navInner||!navInner.clientWidth){lens.classList.remove('ready');return;}
 const active=navInner.querySelector('.active[data-char]');if(!active)return;
 const a=active.getBoundingClientRect(),b=navInner.getBoundingClientRect();
 lens.style.setProperty('--lens-x',(a.left-b.left)+'px');lens.style.setProperty('--lens-y',(a.top-b.top)+'px');
 lens.style.setProperty('--lens-w',a.width+'px');lens.style.setProperty('--lens-h',a.height+'px');lens.classList.add('ready');
}
function applyTrial(){
 document.body.classList.toggle('apple-design-trial',appleTrial);
 trialButton.textContent=appleTrial?'従来デザインに戻す':'Apple風デザインを試す';
 trialButton.setAttribute('aria-pressed',String(appleTrial));
 updateLens();
}
trialButton.onclick=()=>{appleTrial=!appleTrial;try{localStorage.setItem(DESIGN_KEY,appleTrial?'on':'off');}catch(_){}applyTrial();};
navRoot.addEventListener('click',()=>requestAnimationFrame(updateLens));
navRoot.querySelector('.nav-scroller')?.addEventListener('scroll',updateLens,{passive:true});
window.addEventListener('resize',updateLens,{passive:true});
applyTrial();

// Keep the data load single-shot, but progressively append visible DOM cards.
// At six columns each append is four full rows (24 cards); otherwise 20.
const grid=$('#grid'),loadTrigger=$('#infinite-loader');
let filteredCards=[],renderedCount=0;
const batchSize=()=>wideGrid.matches?24:12;
function cardMarkup(x,i,offset){
 const saved=offline?.isSaved(x);
 x={...x,image_url:offline?.imageURL(x)||x.image_url};
 return `<article class="freca-card" data-id="${esc(x.id)}" style="--stagger:${Math.min(i,9)*32}ms"><div class="card-picture" data-id="${esc(x.id)}">${(offset+i)<2&&x.image_url?`<img src="${esc(x.image_url)}" alt="${esc(x.code)}" loading="eager" fetchpriority="high" decoding="async">`:cardImage(x.image_url,x.code)}<span class="offline-saved-check"${saved?'':' hidden'} title="オフライン保存済み" aria-label="オフライン保存済み"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3.5 8 3 3 6-6"/></svg></span></div><div class="card-detail"><div class="card-chara">${esc(x.chara)}</div><div class="card-code">${esc(x.code)}</div></div></article>`;
}
function maybeLoadNext(){
 if(renderedCount>=filteredCards.length)return;
 if(loadTrigger.getBoundingClientRect().top<innerHeight+650)appendNextBatch();
}
function appendNextBatch(){
 if(renderedCount>=filteredCards.length)return;
 const start=renderedCount,size=batchSize();
 const remainder=start%size;
 const count=remainder?size-remainder:size;
 const next=filteredCards.slice(start,start+count);
 if(!next.length)return;
 grid.insertAdjacentHTML('beforeend',next.map((x,i)=>cardMarkup(x,i,start)).join(''));
 renderedCount+=next.length;
 loadTrigger.hidden=renderedCount>=filteredCards.length;
 if(!loadTrigger.hidden)requestAnimationFrame(maybeLoadNext);
}
function render(){
 const normalizedQuery=norm(query);
 filteredCards=cards.filter(x=>(!character||x.chara===character)&&(!mikukoOnly||x.mikuko===true)&&(!query||norm(x.code).includes(normalizedQuery)));
 renderedCount=0;
 grid.innerHTML=filteredCards.length?'':'<div class="placeholder-panel">カードがありません</div>';
 loadTrigger.hidden=!filteredCards.length;
 if(filteredCards.length)appendNextBatch();
}
// The sentinel automatically requests the next batch near the viewport.
if('IntersectionObserver' in window){
 const observer=new IntersectionObserver(entries=>{
  if(entries.some(entry=>entry.isIntersecting))appendNextBatch();
 },{rootMargin:'650px 0px'});
 observer.observe(loadTrigger);
}else{
 window.addEventListener('scroll',maybeLoadNext,{passive:true});
 window.addEventListener('resize',maybeLoadNext,{passive:true});
}
wideGrid.addEventListener('change',()=>{
 if(renderedCount<filteredCards.length&&renderedCount%batchSize())appendNextBatch();
});
grid.addEventListener('click',event=>{
 const picture=event.target.closest('.card-picture');
 if(!picture||!grid.contains(picture))return;
 const card=cards.find(x=>String(x.id)===picture.dataset.id);
 if(!card?.image_url)return;
 $('#full-image').src=offline?.imageURL(card)||card.image_url;
 openZoom(picture);
});
let searchTimer;
$('#query').addEventListener('input',e=>{
 query=e.target.value;
 clearTimeout(searchTimer);
 if(!e.isComposing)searchTimer=setTimeout(render,100);
});
$('#query').addEventListener('compositionend',e=>{
 query=e.target.value;clearTimeout(searchTimer);searchTimer=setTimeout(render,100);
});
$('#public-mikuko-only').addEventListener('change',e=>{mikukoOnly=e.target.checked;render();});
const zoomOverlay=$('#overlay'),zoomImage=$('#full-image');
let zoomMotion=null,zoomOrigin=null,zoomSequence=0;
const motionAllowed=()=>appleTrial&&!matchMedia('(prefers-reduced-motion: reduce)').matches&&typeof zoomImage.animate==='function';
function openZoom(picture){
 const seq=++zoomSequence;zoomMotion?.cancel();zoomOrigin=picture.querySelector('img')||picture;
 zoomOverlay.classList.remove('apple-zoom-closing','hidden');
 if(!motionAllowed())return;
 const a=zoomOrigin.getBoundingClientRect(),b=zoomImage.getBoundingClientRect();
 if(!a.width||!a.height||!b.width||!b.height)return;
 const dx=a.left+a.width/2-b.left-b.width/2,dy=a.top+a.height/2-b.top-b.height/2,scale=Math.min(a.width/b.width,a.height/b.height);
 zoomMotion=zoomImage.animate([{transform:'translate('+dx+'px,'+dy+'px) scale('+scale+')',opacity:.65},{transform:'none',opacity:1}],{duration:300,easing:'cubic-bezier(.22,1,.36,1)'});
}
function closeZoom(){
 if(zoomOverlay.classList.contains('hidden'))return;
 const seq=++zoomSequence;
 if(!motionAllowed()){zoomMotion?.cancel();zoomOverlay.classList.remove('apple-zoom-closing');zoomOverlay.classList.add('hidden');return;}
 const from=getComputedStyle(zoomImage).transform;zoomMotion?.cancel();
 const b=zoomImage.getBoundingClientRect(),a=zoomOrigin?.isConnected?zoomOrigin.getBoundingClientRect():null;
 const to=a&&b.width&&b.height?'translate('+(a.left+a.width/2-b.left-b.width/2)+'px,'+(a.top+a.height/2-b.top-b.height/2)+'px) scale('+Math.min(a.width/b.width,a.height/b.height)+')':'scale(.94)';
 zoomOverlay.classList.add('apple-zoom-closing');
 zoomMotion=zoomImage.animate([{transform:from,opacity:1},{transform:to,opacity:0}],{duration:220,easing:'cubic-bezier(.22,1,.36,1)'});
 const finish=()=>{if(seq!==zoomSequence)return;zoomOverlay.classList.add('hidden');zoomOverlay.classList.remove('apple-zoom-closing');};
 zoomMotion.finished.then(finish,()=>{});
}
$('#close').onclick=closeZoom;zoomOverlay.onclick=e=>{if(e.target.id==='overlay')closeZoom();};document.addEventListener('keydown',e=>{if(e.key==='Escape')closeZoom();});
function updateSavedChecks(){
 const byId=new Map(cards.map(c=>[String(c.id),c]));
 grid.querySelectorAll('.card-picture').forEach(p=>{
  const card=byId.get(p.dataset.id),badge=p.querySelector('.offline-saved-check');
  if(badge)badge.hidden=!card||!offline?.isSaved(card);
 });
}
let savedTimer;
function scheduleSavedCheck(){
 clearTimeout(savedTimer);
 savedTimer=setTimeout(async()=>{try{await offline?.reloadSaved();updateOfflineStatus();}catch(_){}},100);
}
grid.addEventListener('load',e=>{if(e.target.tagName==='IMG')scheduleSavedCheck();},true);
grid.addEventListener('error',async e=>{if(e.target.tagName==='IMG'&&e.target.src.includes('/__offline_image__?')){await offline?.forget(e.target.src);updateOfflineStatus();}},true);
$('#full-image').addEventListener('load',scheduleSavedCheck);
function updateOfflineStatus(s=offline?.stats()){
 if(!s)return;
 updateSavedChecks();
 $('#offline-save').textContent=s.busy?'保存中…':s.enabled?'オフライン保存を更新':'オフライン保存';
 $('#offline-clear').hidden=!s.enabled;
 $('#offline-clear').style.display=s.enabled?'':'none';
 $('#offline-status').textContent=(s.enabled||s.busy?s.count+' / '+s.total+'枚　':'')+(s.info||'')+(!navigator.onLine?'　オフライン':'');
}
function applyData(d){
 const next=S.newestCards((Array.isArray(d.cards)?d.cards:[]).filter(x=>x&&typeof x.code==='string').map(stripMikuko).filter(x=>!x.hidden));
 // The cached snapshot contains decoded cards; preserve Mikuko and reject hidden rows.
 const changed=JSON.stringify(cards)!==JSON.stringify(next);
 cards=next;
 if(d.colors&&typeof d.colors==='object'){
  const fresh={...S.DEFAULT_COLORS,...d.colors};
  if(JSON.stringify(colors)!==JSON.stringify(fresh)){colors=fresh;navActions.updateColors(colors);}
  try{localStorage.setItem(COLOR_CACHE_KEY,JSON.stringify({colors:fresh,syncedAt:Date.now()}));}catch(_){}
 }
 lastCardsUpdated=d.lastCardsUpdated||'';
 $('#update').textContent=dateUpdate();if(changed||!grid.children.length)render();
}
async function refreshOnline(){
 if(onlineLoad||!navigator.onLine)return false;
 onlineLoad=true;lastRefresh=Date.now();
 try{
  let timer;const d=await Promise.race([api('public'),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('通信タイムアウト')),8000);})]).finally(()=>clearTimeout(timer));
  if(!Array.isArray(d.cards))throw Error('公開データを確認できません');
  const next=S.newestCards(d.cards.filter(x=>x&&typeof x.code==='string').map(stripMikuko).filter(x=>!x.hidden));
  freshData={cards:next,colors:{...S.DEFAULT_COLORS,...(d.colors||colors)},lastCardsUpdated:d.lastCardsUpdated||''};
  if(offline?.stats().enabled)await offline.sync(freshData,updateOfflineStatus);
  applyData(d);updateOfflineStatus();
  return true;
 }catch(e){console.warn(e);return false;}finally{onlineLoad=false;}
}
$('#offline-save').onclick=async e=>{
 e.preventDefault();if(!offline){toast('オフライン保存を利用できません');return;}
 if(offline.stats().busy)return;
 if(!navigator.onLine){toast('通信できる場所で保存してください');return;}
 if(onlineLoad){toast('一覧を更新中です');return;}
 if(!await refreshOnline()||!freshData){toast('公開データの取得に失敗しました');return;}
 await offline.sync(freshData,updateOfflineStatus,true);updateOfflineStatus();
 // Newly saved images are selected on subsequent rendering or opening the viewer.
};
$('#offline-clear').onclick=async e=>{
 e.preventDefault();if(offline?.stats().busy)return;
 if(!confirm('端末に保存したフレカを削除しますか？'))return;
 await offline.clear();updateOfflineStatus();render();
};
window.addEventListener('offline',()=>{updateOfflineStatus();render();});
window.addEventListener('online',()=>{updateOfflineStatus();void refreshOnline();});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&navigator.onLine&&offline?.stats().enabled&&Date.now()-lastRefresh>60000)void refreshOnline();});
let cached=null;
if(offline){
 void offline.register().catch(()=>{});
 cached=await offline.read();updateOfflineStatus();
 if(cached)applyData(cached);
}
const ok=await refreshOnline();
if(!ok&&!cached){
 loadTrigger.hidden=true;$('#grid').innerHTML='<div class="placeholder-panel">読み込みに失敗しました。通信できる場所で再読み込みしてください。</div>';
}
})();
