const V='hafiz-shell-v38';
const PRE=['./','index.html','style.css','app.js','judge.js','worker.js','i18n.js','data/listen-timing.js','data/playback-timeline.js','data/ayah-durations.js','manifest.webmanifest','data/quran.json','data/pages.json','vendor/transformers.min.js','icons/icon-192.png','coach/index.json','data/rub.json'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(V).then(c=>Promise.all(PRE.map(u=>c.add(u).catch(()=>0)))).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k.startsWith('hafiz-shell-')&&k!==V).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url);
  if(e.request.method!=='GET'||u.origin!==location.origin||e.request.headers.has('range')) return;
  e.respondWith((async()=>{
    const c=await caches.open(V);
    const hit=await c.match(e.request,{ignoreSearch:true});
    if(hit&&/\/(vendor|data|coach|icons)\//.test(u.pathname))return hit; // big static files: cache first, never re-download
    const net=fetch(e.request).then(r=>{if(r&&r.ok)c.put(e.request,r.clone());return r}).catch(()=>null);
    if(hit){e.waitUntil(net);return hit}
    return (await net)||new Response('offline',{status:503});
  })());
});
