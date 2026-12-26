/* @liquidglassjs/core 0.6.0 - optical map module; MIT.
MIT License

Copyright (c) 2026 Amir Abushanab

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

*/
// src/map-encode.ts
var NEUTRAL_BYTE = 128;
var NEUTRAL = 0.5019607843137255;
var clamp1 = (x) => x < -1 ? -1 : x > 1 ? 1 : x;
function encodeOffset(dir) {
  return Math.round((0.5 + 0.5 * clamp1(dir)) * 255);
}
function encodeSpec(r) {
  return Math.round(127 * clamp1(r) + 128);
}
function specMaskValues(tint = [1, 1, 1]) {
  return `0 0 0 0 ${tint[0]}  0 0 0 0 ${tint[1]}  0 0 0 0 ${tint[2]}  0 0 1 0 -${NEUTRAL}`;
}
function darkMaskValues() {
  return `0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 -1 0 ${NEUTRAL}`;
}

// src/displacement.ts
function erf(x) {
  return Math.tanh(1.7724538509 * x);
}
function domeIntegral(R, half) {
  let sum = 0;
  for (let k = 0; k <= 200; k++) {
    const p = k / 200 * half;
    const s = p / Math.sqrt(R * R - p * p);
    sum += k === 0 || k === 200 ? 0.5 * s : s;
  }
  return sum / 200;
}
function computeDomeConstants(domeDepth, halfW, halfH) {
  const a = Math.max(0.01, Math.min(domeDepth, Math.min(halfW, halfH) - 1));
  const Rx = (halfW * halfW + a * a) / (2 * a);
  const Ry = (halfH * halfH + a * a) / (2 * a);
  const lx = domeIntegral(Rx, halfW);
  const ly = domeIntegral(Ry, halfH);
  return { Rx, Ry, scaleX: lx > 0 ? 0.5 / lx : 1, scaleY: ly > 0 ? 0.5 / ly : 1 };
}
function domeGradient(pos, R, scale) {
  const n = Math.min(pos, 0.999 * R);
  return n / Math.sqrt(R * R - n * n) * scale;
}
function renderDisplacementMap(o) {
  const { radius, depth } = o;
  const profile = o.profile ?? "erf";
  const dome = o.dome ?? 0;
  const edge = o.edge ?? 0;
  const glow = o.glow ?? 0;
  const shade = o.shade ?? 0;
  const margin = o.margin ?? 0;
  const cw = o.width + 2 * margin;
  const chh = o.height + 2 * margin;
  const cv = document.createElement("canvas");
  cv.width = cw;
  cv.height = chh;
  const ctx = cv.getContext("2d", { willReadFrequently: true });
  if (!ctx) return cv;
  const img = ctx.createImageData(cw, chh);
  const halfW = o.width / 2;
  const halfH = o.height / 2;
  const S = Math.min(radius, Math.min(halfW, halfH));
  const iw = Math.max(0, halfW - depth);
  const ih = Math.max(0, halfH - depth);
  const v = Math.max(0, Math.min(radius, Math.min(iw, ih)));
  const E = depth > 0 ? 1 / (depth * Math.SQRT2) : 1e6;
  const F = dome > 0 ? computeDomeConstants(dome, halfW, halfH) : null;
  const specOn = edge > 0 || glow > 0;
  const rot = (o.specularRotation ?? 45) * Math.PI / 180;
  const ck = Math.cos(rot);
  const sk = Math.sin(rot);
  const glowSpread = 1;
  const glowExp = 1.5;
  const GI = (1 - glowSpread) * Math.SQRT2;
  const GT = glowSpread * Math.SQRT2;
  const edgeW = 3 * (o.pxScale ?? 1);
  const edgeExp = 1.5;
  const writePixel = (tr, tc, inside, dist, i, umag, mmag) => {
    const t = (tr * cw + tc) * 4;
    if (inside) {
      const x = tc + 0.5 - cw / 2;
      const y = tr + 0.5 - chh / 2;
      const u = F ? Math.sign(x) * umag : Math.max(-1, Math.min(1, x / halfW));
      const m = F ? Math.sign(y) * mmag : Math.max(-1, Math.min(1, y / halfH));
      img.data[t] = encodeOffset(-u * i);
      img.data[t + 1] = encodeOffset(-m * i);
      if (specOn || shade > 0) {
        const linSigned = Math.max(-1, Math.min(1, x / halfW)) * ck + Math.max(-1, Math.min(1, y / halfH)) * sk;
        const lin = Math.abs(linSigned);
        let r = 0;
        if (glow > 0)
          r += glow * Math.pow(GT > 1e-3 ? Math.min(1, Math.max(0, lin - GI) / GT) : 0, glowExp) * i;
        const band = Math.max(0, 1 + dist / edgeW);
        const shadow = Math.max(0, -linSigned);
        if (edge > 0) {
          r += edge * band * Math.pow(Math.max(0, linSigned), edgeExp);
          r += edge * band * (1 - shade) * Math.pow(shadow, edgeExp);
        }
        if (shade > 0) r -= shade * band * Math.pow(shadow, edgeExp);
        img.data[t + 2] = encodeSpec(r);
      } else {
        img.data[t + 2] = NEUTRAL_BYTE;
      }
    } else {
      img.data[t] = NEUTRAL_BYTE;
      img.data[t + 1] = NEUTRAL_BYTE;
      img.data[t + 2] = NEUTRAL_BYTE;
    }
    img.data[t + 3] = 255;
  };
  const halfRows = Math.ceil(chh / 2);
  const halfCols = Math.ceil(cw / 2);
  for (let row = 0; row < halfRows; row++) {
    const mrow = chh - 1 - row;
    for (let col = 0; col < halfCols; col++) {
      const mcol = cw - 1 - col;
      const gx = Math.abs(col + 0.5 - cw / 2);
      const gy = Math.abs(row + 0.5 - chh / 2);
      const M = gx - halfW + S;
      const C = gy - halfH + S;
      const Lx = Math.max(M, 0);
      const Hy = Math.max(C, 0);
      const dist = Math.sqrt(Lx * Lx + Hy * Hy) + Math.min(Math.max(M, C), 0) - S;
      const inside = dist < 0;
      let i = 0;
      let umag = 0;
      let mmag = 0;
      if (inside) {
        if (F) {
          umag = domeGradient(gx, F.Rx, F.scaleX);
          mmag = domeGradient(gy, F.Ry, F.scaleY);
        }
        if (profile === "circle") {
          const t = depth > 0 ? Math.max(0, 1 + dist / depth) : 0;
          i = 1 - Math.sqrt(1 - t * t);
        } else {
          const ex = gx - iw + v;
          const ey = gy - ih + v;
          const d2 = Math.sqrt(Math.max(ex, 0) ** 2 + Math.max(ey, 0) ** 2) + Math.min(Math.max(ex, ey), 0) - v;
          i = 0.5 * (1 + erf(d2 * E));
        }
      }
      writePixel(row, col, inside, dist, i, umag, mmag);
      if (mcol !== col) writePixel(row, mcol, inside, dist, i, umag, mmag);
      if (mrow !== row) writePixel(mrow, col, inside, dist, i, umag, mmag);
      if (mcol !== col && mrow !== row) writePixel(mrow, mcol, inside, dist, i, umag, mmag);
    }
  }
  ctx.putImageData(img, 0, 0);
  return cv;
}
var mapCache = /* @__PURE__ */ new Map();
var MAP_CACHE_MAX = 24;
function buildDisplacementMap(o) {
  const key = [
    o.width,
    o.height,
    o.radius,
    o.depth,
    o.profile ?? "erf",
    o.dome ?? 0,
    o.edge ?? 0,
    o.glow ?? 0,
    o.shade ?? 0,
    o.margin ?? 0,
    o.specularRotation ?? 45,
    o.pxScale ?? 1
  ].join("|");
  const hit = mapCache.get(key);
  if (hit) {
    mapCache.delete(key);
    mapCache.set(key, hit);
    return hit;
  }
  const url = renderDisplacementMap(o).toDataURL();
  mapCache.set(key, url);
  if (mapCache.size > MAP_CACHE_MAX) {
    const oldest = mapCache.keys().next().value;
    if (oldest != null) mapCache.delete(oldest);
  }
  return url;
}

export { NEUTRAL, buildDisplacementMap, computeDomeConstants, darkMaskValues, encodeOffset, encodeSpec, erf, renderDisplacementMap, specMaskValues };

// Freca A: unified glass material. The vendored @liquidglassjs/core map
// provides optical coefficients for three continuous compositor bands on WebKit.
const mobile = matchMedia('(max-width: 699px)');
const accessible = matchMedia('(prefers-reduced-transparency: reduce), (prefers-contrast: more)');
const M = 4; // The convex map samples inward; four pixels of bleed are sufficient.
const svgNS = 'http://www.w3.org/2000/svg';
const isWebKit = /AppleWebKit/.test(navigator.userAgent) && (!/Chrome|Chromium|Edg\//.test(navigator.userAgent) || /iP(?:hone|ad|od)/.test(navigator.userAgent) || navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
const nativeBackdrop = !isWebKit && /Chrome|Chromium|Edg\//.test(navigator.userAgent) && CSS.supports('backdrop-filter','url(#freca-clear-optics)');
let dispose = null;
function install() {
  const nav = document.querySelector('.bottom-nav');
  const grid = document.querySelector('#grid');
  if (!nav || !grid || !nav.clientWidth) return;
  const defs = document.createElementNS(svgNS,'svg');
  defs.setAttribute('class','freca-clear-defs');
  defs.setAttribute('aria-hidden','true');
  defs.setAttribute('width','0'); defs.setAttribute('height','0');
  const filter = document.createElementNS(svgNS,'filter');
  filter.id = 'freca-clear-optics';
  filter.setAttribute('filterUnits','userSpaceOnUse');
  filter.setAttribute('primitiveUnits','userSpaceOnUse');
  filter.setAttribute('color-interpolation-filters','sRGB');
  const map = document.createElementNS(svgNS,'feImage');
  map.setAttribute('preserveAspectRatio','none'); map.setAttribute('result','map');
  const displacement = document.createElementNS(svgNS,'feDisplacementMap');
  displacement.setAttribute('in','SourceGraphic'); displacement.setAttribute('in2','map');
  displacement.setAttribute('scale','22'); // Keep edge sampling monotonic, avoid fold-over.
  displacement.setAttribute('xChannelSelector','R');
  displacement.setAttribute('yChannelSelector','G');
  filter.append(map,displacement); defs.append(filter); if(nativeBackdrop)document.body.append(defs);
  let pane,scene,observer,mutations;const bands=[];
  const near = new Set(), mirrors = new Map(), observed = new Set(), geometry = new Map(), dirty = new Set();
  let raf=0,moving=false,resizeTimer=0,transitionTimer=0,key='',lastTransform='',anchorY=NaN,disposed=false;
  const canTimeline=CSS.supports('animation-timeline','scroll(root block)')&&!matchMedia('(prefers-reduced-motion: reduce)').matches;
  const root=document.scrollingElement;
  let threaded=false,lastMemberY=NaN,lastTravel=0,bouncing=false;
  // Scroll timelines clamp at the edges; rubber-band offsets must not rewrite
  // their endpoints or invalidate the card mirrors on each elastic frame.
  function onScroll(){
    const y=root?.scrollTop||0;
    if(threaded&&(y<-.5||y>lastTravel+.5)){bouncing=true;return;}
    const returned=bouncing;bouncing=false;
    if(!threaded||returned||Math.abs(y-lastMemberY)>=24||
       (y!==lastMemberY&&(y===0||y===lastTravel)))queue();
  }
  function onScrollEnd(){
    const y=root?.scrollTop||0;
    if(threaded&&(y<-.5||y>lastTravel+.5))return;
    if(!threaded||bouncing||y!==lastMemberY){bouncing=false;queue();}
  }
  function createMap() {
    if(disposed || !nav.clientWidth) return;
    const width = nav.clientWidth, height = nav.clientHeight, margin = nativeBackdrop ? 0 : M;
    const next=width+'x'+height+':'+margin;
    if(key===next) return;
    if(nativeBackdrop){
      const url=buildDisplacementMap({width,height,radius:height/2,depth:20,profile:'erf',dome:0,edge:0,glow:0,margin});
      const w=width+margin*2,h=height+margin*2;
      for(const el of [filter,map]){el.setAttribute('x','0');el.setAttribute('y','0');el.setAttribute('width',String(w));el.setAttribute('height',String(h));}
      map.setAttribute('href',url);map.setAttributeNS('http://www.w3.org/1999/xlink','xlink:href',url);
    }else{
      // Three continuous affine bands approximate the same monotonic optical
      // map at all times; CSS clips + compositor transforms, no SVG filter.
      const cv=renderDisplacementMap({width,height,radius:height/2,depth:20,profile:'erf',dome:0,edge:0,glow:0,margin:M});
      const data=cv.getContext('2d').getImageData(0,0,cv.width,cv.height).data;
      const sampleY=y=>{const iy=Math.max(M,Math.min(M+height-1,Math.round(y))),ix=Math.round(M+width/2);return y+22*(data[(iy*cv.width+ix)*4+1]/255-.5);};
      const rim=Math.min(16,height/3),bounds=[M,M+rim,M+height-rim,M+height];
      for(let i=0;i<3;i++){
        const a=bounds[i],b=bounds[i+1],sa=sampleY(a),sb=sampleY(b),band=bands[i];
        band.start=a;band.src=sa;band.zoom=(b-a)/(sb-sa);band.el.style.top=a+'px';band.el.style.height=(b-a)+'px';
      }
      lastTransform='';
    }
    key=next;
  }
  function queue() {if(!raf&&!disposed)raf=requestAnimationFrame(update);}
  function update() {
    raf=0;
    if(disposed||!scene||!nav.clientWidth)return;
    const travel=root?Math.max(0,root.scrollHeight-root.clientHeight):0;
    const rawY=root?.scrollTop||0,useTimeline=canTimeline&&travel>0;
    lastTravel=travel;
    if(useTimeline&&(rawY<-.5||rawY>travel+.5)){bouncing=true;return;}
    bouncing=false;
    const scrollY=useTimeline?Math.min(travel,Math.max(0,rawY)):rawY;
    // All layout reads precede all writes. Card coordinates are relative to the
    // grid and remain stable during scrolling; only the shared group moves.
    const r=scene.getBoundingClientRect(), g=grid.getBoundingClientRect();
    const sw=scene.offsetWidth,sh=scene.offsetHeight;
    const sx=r.width/sw||1, sy=r.height/sh||1;
    lastMemberY=scrollY;
    const relativeY=r.top-g.top;
    // Hysteresis avoids rebuilding all mirror coordinates around a boundary.
    const nextAnchor=Number.isFinite(anchorY)&&Math.abs(relativeY-anchorY)<384?anchorY:Math.round(relativeY/256)*256;
    const anchorChanged=nextAnchor!==anchorY;anchorY=nextAnchor;
    const needed=new Set(), plans=[];
    for(const original of near) {
      if(!original.isConnected)continue;
      let box=geometry.get(original);
      if(!box){
        const b=original.getBoundingClientRect();
        box={left:b.left-g.left,top:b.top-g.top,width:b.width,height:b.height};
        geometry.set(original,box);
      }
      const l=g.left+box.left,t=g.top+box.top;
      // A few neighboring cards stay ready; the scene clips the paint to the bar.
      const buffer=useTimeline?144:64;
      if(t+box.height<r.top-buffer||t>r.bottom+buffer||l+box.width<r.left||l>r.right)continue;
      needed.add(original);
      if(anchorChanged||!mirrors.has(original)||dirty.has(original)||mirrors.get(original).box!==box){
        const img=original.querySelector('img'), saved=original.querySelector('.offline-saved-check');
        const imageReady=!!(img?.complete&&img.naturalWidth&&img.currentSrc);
        const signature=(imageReady?img.currentSrc:'')+'|'+String(saved?.hidden);
        plans.push({original,box,img,imageReady,signature});
      }
    }
    for(const {original,box,img,imageReady,signature} of plans){
      let record=mirrors.get(original);
      if(!record||record.signature!==signature){
        record?.copies.forEach(c=>c.remove());
        const copy=original.cloneNode(true);
        copy.removeAttribute('data-id');
        for(const child of copy.querySelectorAll('[id],[data-id]')){child.removeAttribute('id');child.removeAttribute('data-id');}
        const ci=copy.querySelector('img');
        if(ci){
          ci.removeAttribute('srcset');ci.removeAttribute('sizes');ci.removeAttribute('fetchpriority');
          if(imageReady){ci.src=img.currentSrc;ci.loading='eager';ci.decoding='async';}
          else ci.remove();
        }
        const copies=bands.map((band,i)=>{const c=i===0?copy:copy.cloneNode(true);band.group.append(c);return c;});record={copies,signature,box:null};mirrors.set(original,record);
      }
      if(record.box!==box){
        for(const copy of record.copies)Object.assign(copy.style,{left:box.left+'px',top:(box.top-anchorY)+'px',width:box.width+'px',height:box.height+'px'});
        record.box=box;
      } else if(anchorChanged){for(const copy of record.copies)copy.style.top=(box.top-anchorY)+'px';}
      dirty.delete(original);
    }
    for(const [original,record] of mirrors)if(!needed.has(original)){record.copies.forEach(c=>c.remove());mirrors.delete(original);}
    const zx=1.035,cx=sw/2,tx=(g.left-r.left)/sx;
    const ty=(g.top+anchorY-r.top+(useTimeline?scrollY:0))/sy;
    const signature=[tx,ty,sx,sy,useTimeline?travel:0,key,useTimeline].map(v=>typeof v==='number'?Math.round(v*1000)/1000:v).join('|');
    if(signature!==lastTransform){
      for(const band of bands){
        const zy=band.zoom,x=cx+(tx-cx)*zx,y=(ty-band.src)*zy;
        const transform=offset=>'translate3d('+x+'px,'+(y-offset*zy/sy)+'px,0) scale('+(zx/sx)+','+(zy/sy)+')';
        if(useTimeline){
          band.group.style.setProperty('--freca-glass-from',transform(0));
          band.group.style.setProperty('--freca-glass-to',transform(travel));
        }else band.group.style.transform=transform(0);
        band.group.classList.toggle('freca-scroll-threaded',useTimeline);
      }
      lastTransform=signature;
    }
    if(threaded!==useTimeline){threaded=useTimeline;nav.dataset.glassEngine=threaded?'liquidglassjs-threaded':'liquidglassjs-bands';}
    if(moving)queue();
  }
  function syncObserved() {
    if(!observer)return;
    const nodes=new Set([...grid.children].filter(el=>el.classList.contains('freca-card')));
    for(const el of observed)if(!nodes.has(el)){observer.unobserve(el);observed.delete(el);near.delete(el);geometry.delete(el);dirty.delete(el);}
    for(const el of nodes)if(!observed.has(el)){observer.observe(el);observed.add(el);}
    geometry.clear();
    queue();
  }
  function onMutations(records){
    if(records.some(r=>r.type==='childList'&&r.target===grid))syncObserved();
    for(const r of records){
      const card=r.target.closest?.('.freca-card');
      if(card&&grid.contains(card)){dirty.add(card);if(r.type==='childList')geometry.delete(card);}
    }
    queue();
  }
  function onResource(e){const card=e.target.closest?.('.freca-card');if(card){dirty.add(card);geometry.delete(card);}queue();}
  function onAnimate(e){const card=e.target.closest?.('.freca-card');if(card){geometry.delete(card);queue();}}
  const onTransition=e=>{
    if(e.target!==nav||e.propertyName!=='transform')return;
    clearTimeout(transitionTimer);
    moving=e.type==='transitionrun';
    if(moving)transitionTimer=setTimeout(()=>{moving=false;queue();},420);
    queue();
  };
  // The Safari toolbar can resize the visual viewport many times in a row.
  // It changes the bar position, not the grid-relative card coordinates.
  let gridWidth=0,gridHeight=0;
  const scheduleResize=()=>{
    clearTimeout(resizeTimer);
    resizeTimer=setTimeout(()=>{try{createMap();queue();}catch{cleanup();}},120);
    if(!bouncing)queue();
  };
  const onResize=()=>scheduleResize();
  const onLayoutResize=entries=>{
    for(const entry of entries)if(entry.target===grid){
      const {width,height}=entry.contentRect;
      if(width!==gridWidth||height!==gridHeight){
        gridWidth=width;gridHeight=height;geometry.clear();
      }
    }
    scheduleResize();
  };
  function cleanup(){
    if(disposed)return;
    disposed=true;clearTimeout(resizeTimer);clearTimeout(transitionTimer);cancelAnimationFrame(raf);observer?.disconnect();mutations?.disconnect();ro?.disconnect();
    window.removeEventListener('scroll',onScroll);window.removeEventListener('scrollend',onScrollEnd);window.removeEventListener('resize',onResize);window.visualViewport?.removeEventListener('resize',onResize);
    grid.removeEventListener('load',onResource,true);grid.removeEventListener('error',onResource,true);grid.removeEventListener('animationend',onAnimate,true);
    for(const type of ['transitionrun','transitionend','transitioncancel'])nav.removeEventListener(type,onTransition);
    pane?.remove();defs.remove();nav.classList.remove('freca-clear-native','freca-clear-mirror');delete nav.dataset.glassEngine;
  }
  let ro;
  try {
    if(nativeBackdrop) {
      createMap();nav.classList.add('freca-clear-native');nav.dataset.glassEngine='liquidglassjs-native';
    } else {
      pane=document.createElement('div');pane.className='freca-clear-pane';pane.setAttribute('aria-hidden','true');pane.inert=true;
      scene=document.createElement('div');scene.className='freca-clear-scene';for(let i=0;i<3;i++){const el=document.createElement('div'),group=document.createElement('div');el.className='freca-clear-band';group.className='freca-clear-group';el.append(group);scene.append(el);bands.push({el,group,start:0,src:0,zoom:1});}pane.append(scene);nav.prepend(pane);
      createMap();
      if(!('IntersectionObserver' in window))throw new Error('IntersectionObserver unavailable');
      observer=new IntersectionObserver(entries=>{for(const entry of entries){if(entry.isIntersecting){near.add(entry.target);geometry.delete(entry.target);}else{near.delete(entry.target);geometry.delete(entry.target);dirty.delete(entry.target);}}queue();},{rootMargin:'160px'});
      mutations=new MutationObserver(onMutations);mutations.observe(grid,{childList:true,subtree:true,attributes:true,attributeFilter:['src','srcset','hidden']});
      syncObserved();
      window.addEventListener('scroll',onScroll,{passive:true});
      window.addEventListener('scrollend',onScrollEnd,{passive:true});
      grid.addEventListener('load',onResource,true);grid.addEventListener('error',onResource,true);grid.addEventListener('animationend',onAnimate,true);
      for(const type of ['transitionrun','transitionend','transitioncancel'])nav.addEventListener(type,onTransition);
      nav.classList.add('freca-clear-mirror');nav.dataset.glassEngine='liquidglassjs-bands';
      queue();
    }
    ro=new ResizeObserver(onLayoutResize);ro.observe(nav);if(scene)ro.observe(grid);
    window.addEventListener('resize',onResize,{passive:true});
    if(scene)window.visualViewport?.addEventListener('resize',onResize,{passive:true});
    return cleanup;
  } catch(error) {cleanup();console.warn('Clear glass fallback',error);return;}
}
function refresh(){
  if(!mobile.matches||accessible.matches||navigator.connection?.saveData){dispose?.();dispose=null;return;}
  if(!dispose)dispose=install();
}
mobile.addEventListener('change',refresh);
accessible.addEventListener('change',refresh);
refresh();
