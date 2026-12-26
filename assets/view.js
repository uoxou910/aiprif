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
document.body.classList.add('apple-design');
// Optional GSAP core for the mobile navigation shine only. All other motion is 261220.04.
const reducedMotion=window.matchMedia('(prefers-reduced-motion: reduce)');
let motionLoadState='idle',motionIdleScheduled=false;
const motionEnabled=()=>!reducedMotion.matches;
function loadMotionLibrary(){
 if(!motionEnabled()||!navigator.onLine||motionLoadState!=='idle')return;
 if(window.gsap?.version==='3.13.0'){motionLoadState='ready';document.body.dataset.motionEngine='gsap';return;}
 motionLoadState='loading';
 const script=document.createElement('script');script.async=true;
 script.src=new URL('assets/vendor/gsap-3.13.0.min.js',document.baseURI).href;
 script.onload=()=>{
  motionLoadState=window.gsap?.version==='3.13.0'?'ready':'failed';
  document.body.dataset.motionEngine=motionLoadState==='ready'?'gsap':'native';
 };
 script.onerror=()=>{motionLoadState='failed';document.body.dataset.motionEngine='native';script.remove();};
 document.head.appendChild(script);
}
function scheduleMotionLibrary(){
 if(!navInner?.clientWidth||motionIdleScheduled||!motionEnabled()||!navigator.onLine||navigator.connection?.saveData)return;
 motionIdleScheduled=true;
 if(typeof window.requestIdleCallback==='function')window.requestIdleCallback(loadMotionLibrary,{timeout:1600});
 else setTimeout(loadMotionLibrary,900);
}
window.addEventListener('online',()=>{if(motionLoadState==='failed'){motionLoadState='idle';motionIdleScheduled=false;}scheduleMotionLibrary();});
document.body.dataset.motionEngine='native';

// Only transform/opacity are animated. No animation is allowed to block rendering,
// pointer input, or the close action. Native animation is the offline/early fallback.
function runMotion(el,from,to,{duration=240,ease='power3.out',cssEase='cubic-bezier(.22,1,.36,1)',delay=0,complete}={}){
 if(!el||!motionEnabled()){complete?.();return null;}
 loadMotionLibrary();
 const keys=Object.keys(from);
 const before=keys.map(key=>[key,el.style.getPropertyValue(key),el.style.getPropertyPriority(key)]);
 let engine=null,animation=null,finished=false;
 const reset=()=>{
  if(engine==='gsap')try{window.gsap.set(el,{clearProps:keys.join(',')});}catch(_){}
  for(const [key,value,priority] of before){if(value)el.style.setProperty(key,value,priority);else el.style.removeProperty(key);}
  el.classList.remove('freca-motion-running');
 };
 const finish=()=>{
  if(finished)return;
  finished=true;
  try{complete?.();}finally{
   if(engine==='native')animation?.cancel();
   reset();
  }
 };
 el.classList.add('freca-motion-running');
 if(motionLoadState==='ready'&&window.gsap){
  try{
   engine='gsap';
   animation=window.gsap.fromTo(el,from,{...to,duration:duration/1000,delay:delay/1000,ease,overwrite:false,onComplete:finish});
  }catch(error){reset();engine=null;animation=null;el.classList.add('freca-motion-running');}
 }
 if(!animation&&typeof el.animate==='function'){
  try{
   engine='native';animation=el.animate([from,to],{duration,delay,easing:cssEase,fill:'both'});
   animation.finished.then(finish,()=>{});
  }catch(_){engine=null;animation=null;}
 }
 if(!animation){finish();return null;}
 return {cancel(){
  if(finished)return;
  finished=true;
  try{if(engine==='gsap')animation.kill();else animation.cancel();}finally{reset();}
 }};
}

// One connected shape: a thin rail and a rounded branch with concave shoulders.
// Geometry is interpolated, not rasterized; only interaction starts a tween.
function liquidRailPath(g){
 const {length,depth}=g;
 const n=x=>Number(x.toFixed(2));
 const clamp=(x,lo,hi)=>Math.max(lo,Math.min(hi,x));
 const x0=clamp(g.start,0,length),x1=clamp(g.end,x0,length);
 const bottom=clamp(g.bottom,0,depth),railTop=clamp(bottom-g.thickness,0,bottom);
 const r=Math.min((bottom-railTop)/2,(x1-x0)/4);
 const l=clamp(g.left,x0+r,x1-r),rr=clamp(g.right,l,x1-r);
 const top=clamp(g.top,0,railTop);
 const corner=Math.min(g.corner,(rr-l)/3,(railTop-top)/3);
 const jl=Math.min(g.join,l-x0-r,(railTop-top)/3),jr=Math.min(g.join,x1-r-rr,(railTop-top)/3);
 const M=(x,y)=>'M'+n(x)+' '+n(y),H=x=>'H'+n(x),V=y=>'V'+n(y),Q=(a,b,c,d)=>'Q'+n(a)+' '+n(b)+' '+n(c)+' '+n(d);
 return [M(x0+r,railTop),H(l-jl),Q(l,railTop,l,railTop-jl),V(top+corner),Q(l,top,l+corner,top),H(rr-corner),Q(rr,top,rr,top+corner),V(railTop-jr),Q(rr,railTop,rr+jr,railTop),H(x1-r),Q(x1,railTop,x1,railTop+r),V(bottom-r),Q(x1,bottom,x1-r,bottom),H(x0+r),Q(x0,bottom,x0,bottom-r),V(railTop+r),Q(x0,railTop,x0+r,railTop),'Z'].join(' ');
}
function createLiquidRail(host,kind){
 const vertical=kind==='menu',id='freca-liquid-'+kind+'-fill';
 const el=document.createElementNS('http://www.w3.org/2000/svg','svg');
 el.setAttribute('class','freca-liquid-shape freca-liquid-'+kind);
 el.setAttribute('aria-hidden','true');el.setAttribute('focusable','false');
 el.innerHTML='<defs><linearGradient id="'+id+'" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="#fff" stop-opacity="'+(vertical?'.98':'.93')+'"/><stop offset="55%" stop-color="#fff" stop-opacity="'+(vertical?'.89':'.47')+'"/><stop offset="100%" stop-color="#fff" stop-opacity="'+(vertical?'.97':'.78')+'"/></linearGradient></defs><path fill="url(#'+id+')" stroke="rgba(255,255,255,.91)" stroke-width="1" stroke-linejoin="round"'+(vertical?' transform="matrix(0 1 1 0 0 0)"':'')+'/>';
 host.prepend(el);
 const path=el.querySelector('path');
 let current=null,animation=null,frame=0;
 const stop=()=>{if(animation){animation.kill();animation=null;}if(frame){cancelAnimationFrame(frame);frame=0;}};
 function paint(g){current={...g};path.setAttribute('d',liquidRailPath(g));}
 function show(g,animate){
  if(!g||g.length<=0||g.depth<=0||g.right-g.left<2){stop();current=null;host.classList.remove('liquid-ready');return;}
  host.classList.add('liquid-ready');
  el.setAttribute('viewBox',vertical?'0 0 '+g.depth+' '+g.length:'0 0 '+g.length+' '+g.depth);
  if(current&&Object.keys(g).every(k=>Math.abs(g[k]-current[k])<.15))return;
  stop();
  if(!current||current.length!==g.length||current.depth!==g.depth||!animate||!motionEnabled()){
   paint(g);return;
  }
  const from={...current};
  const travel=((g.left+g.right)-(from.left+from.right))/2;
  function tween(t){
   const e=1-Math.pow(1-t,3),next={};
   for(const key in g)next[key]=from[key]+(g[key]-from[key])*e;
   // A small temporary stretch at the leading edge adds fluidity without moving hit targets.
   const stretch=Math.min(vertical?18:9,Math.abs(travel)*.16)*Math.sin(Math.PI*t);
   if(travel>0)next.right+=stretch;else next.left-=stretch;
   paint(next);
  }
  if(window.gsap?.version==='3.13.0'){
   const state={progress:0};
   animation=window.gsap.to(state,{progress:1,duration:.38,ease:'none',onUpdate:()=>tween(state.progress),onComplete:()=>{animation=null;paint(g);}});
  }else{
   const start=performance.now();
   const tick=now=>{const t=Math.min(1,(now-start)/380);tween(t);frame=t<1?requestAnimationFrame(tick):0;};
   frame=requestAnimationFrame(tick);
  }
 }
 return {show,stop,hide(){show(null,false);}};
}

let freshData=null,onlineLoad=false,lastRefresh=0;
let cards=[],colors=initialPublicColors(),character='',query='',mikukoOnly=false,lastCardsUpdated='';const wideGrid=window.matchMedia('(min-width: 1400px)');

function dateUpdate(){
 const timestamps=[Date.parse(lastCardsUpdated||''),...cards.map(x=>Date.parse(x.updated_at||x.created_at||''))].filter(Number.isFinite);
 if(!timestamps.length)return '更新:未記録';
 const d=new Date(Math.max(...timestamps));
 return `更新:${d.getFullYear()}${String(d.getMonth()+1).padStart(2,'0')}${String(d.getDate()).padStart(2,'0')}`;
}
$('#app').innerHTML=`<header class="app-header"><div class="title-bar"><div class="header-inner"><div class="app-title">${esc(window.SITE_D_CONFIG.appName)}</div><div class="view-header-actions"><span class="header-date" id="update"></span><button class="hamburger" id="menu-toggle" type="button" aria-label="メニューを開く" aria-expanded="false"><svg class="hamburger-lines" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="2" y="5" width="20" height="2"/><rect x="2" y="11" width="20" height="2"/><rect x="2" y="17" width="20" height="2"/></svg></button></div></div></div></header><div class="menu-scrim" id="menu-scrim"></div><nav class="hamburger-panel" id="hamburger-panel" aria-label="メニュー"><a href="edit.html">管理画面へ切替</a><a href="./?refresh=1" data-freca-refresh>再読み込み</a><a href="#" id="offline-save">オフライン保存</a><a href="#" id="offline-clear" hidden style="display:none">保存データを削除</a><div id="offline-status" role="status" aria-live="polite" style="padding:8px 16px;font-size:12px;color:#736e7a;line-height:1.6"></div><div class="freca-build" style="margin-top:auto;padding:12px 16px 0;color:#99939f;font-size:10px;line-height:1.4;font-weight:400;text-align:left">Build ${document.querySelector('meta[name="freca-release"]')?.content||'不明'}</div></nav><button class="drawer-close" id="drawer-close" type="button" aria-label="メニューを閉じる" aria-hidden="true">×</button><div class="container search-dock"><div class="site-a-public-search-row"><label class="search"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m16.5 16.5 5 5"/></svg><input id="query" type="search" placeholder="" aria-label="コーデ名で検索" autocomplete="off" spellcheck="false"></label><label class="site-a-public-filter-check"><input type="checkbox" id="public-mikuko-only">ミクコ</label></div></div><div id="character-navigation"></div><main class="container"><div class="card-grid animated-grid" id="grid"></div><div class="infinite-loader" id="infinite-loader" role="status" aria-live="polite" hidden><span class="infinite-loader-dot" aria-hidden="true"></span>続きを表示中…</div></main><div class="overlay hidden" id="overlay"><img id="full-image" alt="フレカ拡大"><button class="overlay-close" id="close" aria-label="閉じる">×</button></div>`;
const menuBtn=$('#menu-toggle'),menuPanel=$('#hamburger-panel'),menuScrim=$('#menu-scrim');
const drawerClose=$('#drawer-close');

const menuRail=createLiquidRail(menuPanel,'menu');
let menuTarget=null;
function menuRows(){
 return Array.from(menuPanel.querySelectorAll(':scope > a,:scope > button')).filter(el=>!el.hidden&&el.getClientRects().length&&getComputedStyle(el).display!=='none');
}
function updateMenuRail(target,animate=true){
 if(!menuPanel.classList.contains('is-open'))return;
 const rows=menuRows();
 if(!rows.length||menuPanel.scrollHeight>menuPanel.clientHeight+2||menuPanel.clientWidth<180){
  menuRail.hide();return;
 }
 target=rows.includes(target)?target:rows[0];
 const p=menuPanel.getBoundingClientRect(),a=target.getBoundingClientRect(),first=rows[0].getBoundingClientRect(),h=menuPanel.clientHeight,w=menuPanel.clientWidth;
 const top=Math.max(4,first.top-p.top-12),bottom=h-13;
 const left=Math.max(top+8,a.top-p.top+1),right=Math.min(bottom-8,a.bottom-p.top-1);
 if(right-left<8){menuRail.hide();return;}
 menuTarget=target;
 menuRail.show({length:h,depth:w,start:top,end:bottom,bottom:w-9,thickness:13,left,right,top:10,corner:12,join:10},animate);
}
menuPanel.addEventListener('pointerover',event=>{
 const target=event.target.closest('a,button');
 if(target&&target!==menuTarget&&menuRows().includes(target))updateMenuRail(target);
});
menuPanel.addEventListener('focusin',event=>{
 const target=event.target.closest('a,button');
 if(target)updateMenuRail(target);
});
menuPanel.addEventListener('pointerdown',event=>{
 const target=event.target.closest('a,button');
 if(target)updateMenuRail(target);
},{passive:true});
window.addEventListener('resize',()=>updateMenuRail(menuTarget,false),{passive:true});

function positionClose(){const r=menuBtn.getBoundingClientRect();Object.assign(drawerClose.style,{left:r.left+'px',top:r.top+'px',width:r.width+'px',height:r.height+'px'});}
function toggleMenu(open){
 if(open)positionClose();
 menuBtn.setAttribute('aria-expanded',String(open));
 menuPanel.classList.toggle('is-open',open);menuScrim.classList.toggle('is-open',open);
 drawerClose.classList.toggle('is-open',open);drawerClose.setAttribute('aria-hidden',String(!open));
 if(open){drawerClose.focus({preventScroll:true});loadMotionLibrary();updateMenuRail(null,false);}else{menuRail.hide();menuTarget=null;menuBtn.focus({preventScroll:true});}
}
window.addEventListener('resize',()=>{if(menuPanel.classList.contains('is-open'))positionClose();});
menuBtn.onclick=()=>toggleMenu(!menuPanel.classList.contains('is-open'));
menuScrim.onclick=()=>toggleMenu(false);
$('#drawer-close').onclick=()=>toggleMenu(false);
document.addEventListener('keydown',e=>{if(e.key==='Escape')toggleMenu(false);});
const navRoot=$('#character-navigation');
const nav=buildCharacterNav(c=>{const changed=character!==c;character=c;render();if(changed)lightLens();},{colors});navRoot.innerHTML=nav.html;const navActions=nav.init(navRoot);
const navInner=navRoot.querySelector('.bottom-nav-inner');
const bottomNav=navRoot.querySelector('.bottom-nav');
// One tiny, static displacement map, no WebGL, no extra request or continuous animation.
const glassTransparency=window.matchMedia('(prefers-reduced-transparency: reduce), (prefers-contrast: more)');
const canRefract=CSS.supports('backdrop-filter','url(#freca-glass-refraction)')&&!/^((?!chrome|android).)*safari/i.test(navigator.userAgent);
if(canRefract){
 navRoot.insertAdjacentHTML('beforeend','<svg class="glass-filter-defs" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false"><defs><filter id="freca-glass-refraction" x="0%" y="0%" width="100%" height="100%" color-interpolation-filters="sRGB"><feTurbulence type="fractalNoise" baseFrequency=".026 .055" numOctaves="1" seed="7" result="map"/><feDisplacementMap in="SourceGraphic" in2="map" scale="7" xChannelSelector="R" yChannelSelector="G"/></filter></defs></svg>');
}
let refractionTimer=0;
function flashRefraction(){
 if(!canRefract||glassTransparency.matches||!motionEnabled()||!bottomNav?.clientWidth)return;
 bottomNav.classList.add('glass-refracting');
 clearTimeout(refractionTimer);refractionTimer=setTimeout(()=>bottomNav.classList.remove('glass-refracting'),420);
}
bottomNav?.addEventListener('pointerdown',flashRefraction,{passive:true});
let lastScrollY=Math.max(0,window.scrollY),scrollAnchor=lastScrollY,scrollDirection=0,scrollFrame=0;
window.addEventListener('scroll',()=>{
 if(!bottomNav?.clientWidth||scrollFrame)return;
 scrollFrame=requestAnimationFrame(()=>{
  scrollFrame=0;const y=Math.max(0,window.scrollY),dir=Math.sign(y-lastScrollY);
  if(dir&&dir!==scrollDirection){scrollAnchor=lastScrollY;scrollDirection=dir;}
  lastScrollY=y;
  if(y<48||!motionEnabled()||dir<0&&scrollAnchor-y>12){bottomNav?.classList.remove('is-scroll-compact');}
  else if(dir>0&&y-scrollAnchor>28){bottomNav?.classList.add('is-scroll-compact');}
 });
},{passive:true});
const lens=document.createElement('span');lens.className='apple-nav-lens';lens.setAttribute('aria-hidden','true');navInner?.prepend(lens);
const navRail=navInner?createLiquidRail(navInner,'nav'):null;
let lastLiquidChar=null;
const shine=document.createElement('span');shine.className='freca-lens-shine';lens.appendChild(shine);
let shineMotion=null;
function lightLens(){
 if(!navInner?.clientWidth||!motionEnabled())return;
 flashRefraction();
 shineMotion?.cancel();
 shineMotion=runMotion(shine,{transform:'translateX(-100%)',opacity:.85},{transform:'translateX(100%)',opacity:0},{duration:430,ease:'power2.out'});
}
function positionGlassLens(root,highlight){
 if(!root||!root.clientWidth){highlight.classList.remove('ready');return;}
 const active=root.querySelector('.active[data-char]');if(!active){highlight.classList.remove('ready');return;}
 // Local coordinates independent of the scroll-compact transform.
 const a=active.getBoundingClientRect(),b=root.getBoundingClientRect();
 const sx=b.width/root.offsetWidth||1,sy=b.height/root.offsetHeight||1;
 const sc=active.closest('.nav-scroller');
 const visible=sc?sc.getBoundingClientRect():b;
 if(a.right<=visible.left||a.left>=visible.right){highlight.classList.remove('ready');return;}
 const left=Math.max(a.left,visible.left),right=Math.min(a.right,visible.right);
 highlight.style.setProperty('--lens-x',((left-b.left)/sx+root.scrollLeft)+'px');
 highlight.style.setProperty('--lens-y',((a.top-b.top)/sy)+'px');
 highlight.style.setProperty('--lens-w',((right-left)/sx)+'px');
 highlight.style.setProperty('--lens-h',(a.height/sy)+'px');
 highlight.classList.add('ready');
}
function updateLens(){
 positionGlassLens(navInner,lens);
 if(!navRail||!navInner?.clientWidth||!lens.classList.contains('ready')){navRail?.hide();lastLiquidChar=null;return;}
 const width=navInner.clientWidth,height=navInner.clientHeight;
 const x=parseFloat(lens.style.getPropertyValue('--lens-x')),y=parseFloat(lens.style.getPropertyValue('--lens-y')),w=parseFloat(lens.style.getPropertyValue('--lens-w'));
 const key=navInner.querySelector('.active[data-char]')?.dataset.char;
 const changed=lastLiquidChar!==null&&key!==lastLiquidChar;lastLiquidChar=key;
 navRail.show({length:width,depth:height,start:3,end:width-3,bottom:height-3,thickness:7,left:x+1,right:x+w-1,top:Math.max(3,y+1),corner:12,join:7},changed);
}
let lensFrame=0;
function queueLens(){if(lensFrame)return;lensFrame=requestAnimationFrame(()=>{lensFrame=0;updateLens();});}
navRoot.addEventListener('click',queueLens);
navRoot.querySelector('.nav-scroller')?.addEventListener('scroll',queueLens,{passive:true});
window.addEventListener('resize',()=>{queueLens();if(!bottomNav?.clientWidth){bottomNav?.classList.remove('is-scroll-compact');lastScrollY=Math.max(0,window.scrollY);scrollAnchor=lastScrollY;scrollDirection=0;}else scheduleMotionLibrary();},{passive:true});
updateLens();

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
 openZoom();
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
let zoomMotion=null,zoomSequence=0;
const motionAllowed=()=>!matchMedia('(prefers-reduced-motion: reduce)').matches&&typeof zoomImage.animate==='function';
function openZoom(){
 ++zoomSequence;zoomMotion?.cancel();
 zoomOverlay.classList.remove('apple-zoom-closing','hidden');
 if(!motionAllowed())return;
 zoomMotion=zoomImage.animate([{transform:'scale(.86)',opacity:0},{transform:'scale(1)',opacity:1}],{duration:260,easing:'cubic-bezier(.22,1,.36,1)'});
}
function closeZoom(){
 if(zoomOverlay.classList.contains('hidden')||zoomOverlay.classList.contains('apple-zoom-closing'))return;
 const seq=++zoomSequence;
 if(!motionAllowed()){zoomMotion?.cancel();zoomOverlay.classList.remove('apple-zoom-closing');zoomOverlay.classList.add('hidden');return;}
 const from=getComputedStyle(zoomImage).transform,alpha=getComputedStyle(zoomImage).opacity;
 zoomMotion?.cancel();zoomOverlay.classList.add('apple-zoom-closing');
 zoomMotion=zoomImage.animate([{transform:from,opacity:alpha},{transform:'scale(.92)',opacity:0}],{duration:220,easing:'cubic-bezier(.22,1,.36,1)',fill:'forwards'});
 const finish=()=>{if(seq!==zoomSequence)return;zoomOverlay.classList.add('hidden');zoomOverlay.classList.remove('apple-zoom-closing');zoomMotion?.cancel();};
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
 scheduleMotionLibrary();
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

