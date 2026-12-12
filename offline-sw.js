'use strict';
const SHELL='aiprif-public-shell-v1', IMAGES='aiprif-public-images-v1';
const root=new URL(self.registration.scope), entry=new URL('index.html',root);
const key=new URL('__offline_image__',root);
const META='aiprif-public-data-v1',metaKey=new URL('__offline_data__',root);
const pendingImages=new Map();
async function allowedImage(u){
 const r=await (await caches.open(META)).match(metaKey);if(!r)return false;
 const d=await r.json();if(!d.enabled)return false;
 return d.cards.some(c=>c.hidden!==true&&c.visible!==false&&c.image_url===u.searchParams.get('src')&&String(c.updated_at||c.created_at||'')===u.searchParams.get('rev'));
}
async function loadImage(u){
 if(!await allowedImage(u))return Response.error();
 const cache=await caches.open(IMAGES),hit=await cache.match(u.href);if(hit)return hit;
 const src=new URL(u.searchParams.get('src'));if(!['http:','https:'].includes(src.protocol))return Response.error();
 const r=await fetch(src.href,{mode:'no-cors',credentials:'omit'});
 if(!r.ok&&r.type!=='opaque')return Response.error();
 // The page confirms that the image actually decoded before showing its check.
 if(await allowedImage(u)){try{await cache.put(u.href,r.clone());}catch(_){}}
 return r;
}
const isEntry=u=>u.origin===root.origin&&(u.pathname===root.pathname||u.pathname===entry.pathname);
const isAsset=u=>u.origin===root.origin&&/^assets\/(?:style\.css|config\.js|initial-colors\.js|core\.js|view\.js|offline\.js)$/.test(u.pathname.slice(root.pathname.length))&&u.pathname.startsWith(root.pathname);
async function prepare(response){
 if(!response.ok)throw Error('HTML unavailable');
 const html=await response.clone().text();
 if(!html.includes('data-page="view"'))throw Error('Not public HTML');
 const urls=[...html.matchAll(/(?:src|href)="(assets\/[^"]+)"/g)].map(m=>new URL(m[1],root)).filter(isAsset);
 if(!urls.some(u=>u.pathname.endsWith('/view.js')))throw Error('Missing assets');
 const cache=await caches.open(SHELL);
 await Promise.all(urls.map(async u=>{if(await cache.match(u))return;const r=await fetch(u,{cache:'reload'});if(!r.ok)throw Error('Asset unavailable');await cache.put(u,r);}));
 await cache.put(entry,response.clone());
}
self.addEventListener('install',e=>e.waitUntil((async()=>{await prepare(await fetch(entry,{cache:'reload'}));await self.skipWaiting();})()));
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('fetch',e=>{
 const req=e.request,u=new URL(req.url);
 if(req.method!=='GET')return;
 if(u.pathname===key.pathname&&u.origin===root.origin&&req.destination==='image'){
  e.respondWith((async()=>{let p=pendingImages.get(u.href);if(!p){p=loadImage(u);pendingImages.set(u.href,p);p.finally(()=>pendingImages.delete(u.href)).catch(()=>{});}try{return (await p).clone();}catch(_){return Response.error();}})());return;
 }
 if(isEntry(u)&&req.mode==='navigate'){
  e.respondWith((async()=>{try{const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),7000);let r;try{r=await fetch(req,{signal:controller.signal});}finally{clearTimeout(timer);}if(!r.ok)throw Error('navigation failed');await prepare(r).catch(()=>{});return r;}catch(err){return (await (await caches.open(SHELL)).match(entry))||Response.error();}})());return;
 }
 if(isAsset(u)){
  e.respondWith((async()=>{try{const cached=await (await caches.open(SHELL)).match(req);if(cached)return cached;const r=await fetch(req);if(r.ok)return r;throw Error('asset failed');}catch(err){return (await (await caches.open(SHELL)).match(req))||Response.error();}})());
 }
});
self.addEventListener('message',e=>{if(e.data?.type==='prepare-public-shell')e.waitUntil((async()=>{try{await prepare(await fetch(entry,{cache:'reload'}));e.ports[0]?.postMessage({ok:true});}catch(err){e.ports[0]?.postMessage({ok:false});}})());});
