(function(){
'use strict';
const IMAGES='aiprif-public-images-v1',META='aiprif-public-data-v1';
const root=new URL('./',location.href), metaKey=new URL('__offline_data__',root).href;
let snapshot=null,saved=new Set(),busy=false,workerPromise=null,info='';
const supported=()=>('serviceWorker' in navigator)&&('caches' in window);
const valid=card=>card&&card.hidden!==true&&card.visible!==false&&typeof card.code==='string';
const imageKey=card=>{
 const original=String(card.image_url||'');
 if(!/^https?:\/\//i.test(original))return '';
 const url=new URL('__offline_image__',root);
 url.searchParams.set('src',original);
 url.searchParams.set('rev',String(card.updated_at||card.created_at||''));
 return url.href;
};
function isSaved(card){return !!snapshot&&(/^data:image\//i.test(card.image_url||'')||saved.has(imageKey(card)));}
function imageURL(card){const k=imageKey(card);return k&&snapshot&&saved.has(k)&&navigator.serviceWorker?.controller?k:card.image_url;}
async function reloadSaved(){if(!snapshot)return; saved=new Set((await (await caches.open(IMAGES)).keys()).map(r=>r.url));}
async function read(){
 if(!supported())return null;
 try{
  const cache=await caches.open(META),r=await cache.match(metaKey);
  if(!r)return null;
  const data=await r.json();
  if(!data.enabled||!Array.isArray(data.cards))return null;
  data.cards=data.cards.filter(valid);
  snapshot=data;
  const keys=await (await caches.open(IMAGES)).keys();
  saved=new Set(keys.map(r=>r.url));
  return snapshot;
 }catch(e){return null;}
}
function register(){
 if(!supported())return Promise.reject(Error('この端末はオフライン保存に対応していません'));
 if(!workerPromise)workerPromise=navigator.serviceWorker.register(new URL('offline-sw.js',root),{scope:root.pathname,updateViaCache:'none'}).catch(e=>{workerPromise=null;throw e;});
 return workerPromise;
}
async function controlled(){
 await register();
 if(navigator.serviceWorker.controller)return navigator.serviceWorker.controller;
 return new Promise((resolve,reject)=>{
  const done=()=>{if(!navigator.serviceWorker.controller)return;clearTimeout(timer);navigator.serviceWorker.removeEventListener('controllerchange',done);resolve(navigator.serviceWorker.controller);};
  const timer=setTimeout(()=>{navigator.serviceWorker.removeEventListener('controllerchange',done);reject(Error('アプリの準備が未完了です。再読み込みしてください'));},20000);
  navigator.serviceWorker.addEventListener('controllerchange',done);done();
 });
}
async function shell(){
 const w=await controlled();
 await new Promise((resolve,reject)=>{
  const ch=new MessageChannel(),timer=setTimeout(()=>{ch.port1.close();reject(Error('アプリ本体の保存に失敗'));},25000);
  ch.port1.onmessage=e=>{clearTimeout(timer);ch.port1.close();e.data?.ok?resolve():reject(Error('アプリ本体の保存に失敗'));};
  w.postMessage({type:'prepare-public-shell'},[ch.port2]);
 });
}
function stats(cards=snapshot?.cards||[]){
 const withImage=cards.filter(c=>c.image_url);
 const count=withImage.filter(c=>/^data:image\//i.test(c.image_url)||saved.has(imageKey(c))).length;
 return {count,total:withImage.length,enabled:!!snapshot,busy,info};
}
async function write(data){
 const cache=await caches.open(META);
 await cache.put(metaKey,new Response(JSON.stringify(data),{headers:{'Content-Type':'application/json'}}));
 snapshot=data;
}
function verify(src){
 return new Promise((resolve,reject)=>{
  const img=new Image(),timer=setTimeout(()=>finish(false),15000);
  function finish(ok){clearTimeout(timer);img.onload=img.onerror=null;ok?resolve():reject(Error('画像を表示できません'));}
  img.onload=()=>finish(img.naturalWidth>0);img.onerror=()=>finish(false);img.src=src;
 });
}
async function sync(data,notify=()=>{},manual=false){
 if(busy||!supported())return false;
 if(!manual&&!snapshot)return false;
 if(!navigator.onLine)return false;
 busy=true;info='準備中';notify(stats(data.cards));
 try{
  if(manual){await shell();try{await navigator.storage?.persist?.();}catch(_){}}
  else if(!navigator.serviceWorker.controller)await controlled();
  const next={enabled:true,cards:data.cards.filter(valid),colors:data.colors,lastCardsUpdated:data.lastCardsUpdated||'',savedAt:Date.now()};
  const cache=await caches.open(IMAGES);
  const wanted=new Map(next.cards.map(c=>[imageKey(c),c]).filter(([k])=>k));
  // Remove obsolete public images before publishing the new snapshot.
  for(const r of await cache.keys())if(!wanted.has(r.url)){await cache.delete(r);saved.delete(r.url);}
  saved=new Set((await cache.keys()).map(r=>r.url));
  await write(next);
  if(!manual){info='';return true;}
  const missing=[...wanted].filter(([k])=>!saved.has(k));
  let failed=0,index=0;
  info='保存中';notify(stats(next.cards));
  async function worker(){
   while(index<missing.length){
    const [k,c]=missing[index++];
    try{
     const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),20000);
     let r;try{r=await fetch(c.image_url,{mode:'no-cors',credentials:'omit',cache:'reload',signal:controller.signal});}finally{clearTimeout(timer);}
     if(!r.ok&&r.type!=='opaque')throw Error('画像取得失敗');
     await cache.put(k,r);
     try{await verify(k);}catch(e){await cache.delete(k);throw e;}
     saved.add(k);
    }catch(e){failed++;}
    notify(stats(next.cards));
   }
  }
  await Promise.all([worker(),worker(),worker()]);
  const counts=stats(next.cards);
  info=counts.count===counts.total?'保存完了':('未保存 '+(counts.total-counts.count)+'枚');
  if(failed)info+='（再試行できます）';
  return true;
 }catch(e){info=String(e.message||e);return false;}
 finally{busy=false;notify(stats(data.cards));}
}
async function clear(){
 if(busy)return false;
 await Promise.all([caches.delete(IMAGES),caches.delete(META)]);
 snapshot=null;saved.clear();info='削除しました';return true;
}
async function forget(src){try{await (await caches.open(IMAGES)).delete(src);saved.delete(src);}catch(_){}}
window.FrecaOffline={read,register,stats,sync,clear,imageURL,isSaved,reloadSaved,forget};
})();