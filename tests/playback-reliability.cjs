const assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),path=require('node:path'),puppeteer=require('puppeteer-core');
const root=process.env.HAFIZ_TEST_ROOT||path.join(__dirname,'..');const mime={'.html':'text/html','.js':'text/javascript','.json':'application/json','.css':'text/css'};
const srv=http.createServer((req,res)=>{const u=new URL(req.url,'http://localhost'),file=path.join(root,u.pathname==='/'?'index.html':u.pathname);fs.readFile(file,(e,b)=>{res.writeHead(e?404:200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream'});res.end(e?'':b)})});
const port=+(process.env.HAFIZ_TEST_PORT||8958);
const initial=process.env.HAFIZ_RECITER||(process.env.COLD_LIVE?'Minshawy_Murattal_128kbps':'Abdurrahmaan_As-Sudais_192kbps'),next=initial==='Abdul_Basit_Mujawwad_128kbps'?'Minshawy_Murattal_128kbps':'Abdul_Basit_Mujawwad_128kbps';
(async()=>{
 await new Promise(r=>srv.listen(port,r));const b=await puppeteer.launch({executablePath:process.env.CHROME_BIN||'/usr/bin/google-chrome',args:['--no-sandbox','--autoplay-policy=no-user-gesture-required']});
 try{
 const p=await b.newPage();p.setViewport({width:390,height:844,isMobile:true,hasTouch:true});p.setDefaultTimeout(85000);
 const errs=[];p.on('pageerror',e=>errs.push(e.message));
 await p.evaluateOnNewDocument((initial,mock,port)=>{
  if(location.origin!==`http://localhost:${port}`)return;
  if(!localStorage.getItem('hafiz.settings'))localStorage.setItem('hafiz.settings',JSON.stringify({lang:'ar',reciter:initial,qSurah:2}));
  if(mock){
   window.durationCalls={};window.durationBlock=true;window.webkit={messageHandlers:{duration:{postMessage(m){
    if(m.cancel)return;const id=m.url.split('/').at(-1);durationCalls[id]=(durationCalls[id]||0)+1;
    setTimeout(()=>window.__hafizNativeDuration(m.id,id==='002007.mp3'&&durationBlock?null:6),5);
   }}}};
   const A=window.Audio;window.Audio=class extends A{load(){if(this.src.includes('002007.mp3')&&window.durationBlock){setTimeout(()=>this.onerror?.(),3);return}return super.load()}};
  }
 },initial,!process.env.COLD_LIVE,port);
 const t=Date.now();await p.goto(`http://localhost:${port}/`);await p.waitForFunction(()=>window.__hafiz);if(!process.env.COLD_LIVE)await p.waitForFunction(()=>document.querySelector('#qSeekStatus').textContent.length>0);
 if(!process.env.COLD_LIVE){
  await p.waitForFunction(()=>!document.querySelector('#qSeekRetry').hidden);
  assert.equal(await p.evaluate(()=>durationCalls['002007.mp3']),3);
  assert.equal(await p.evaluate(()=>durationCalls['002010.mp3']),1);
  if(process.env.HAFIZ_SHOTS){await p.$eval('#qSeekRetry',e=>e.scrollIntoView({block:'center'}));await p.screenshot({path:process.env.HAFIZ_SHOTS+'/hafiz-retry-timing.png'});}
  await p.evaluate(()=>{window.durationBlock=false});await p.click('#qSeekRetry');
 }
 await p.waitForFunction(()=>!document.querySelector('#qSeek').disabled);const elapsed=Date.now()-t;assert.ok(await p.$eval('#qSeek',e=>+e.max>1000));
 if(process.env.COLD_LIVE&&process.env.INDEX_OUT){const ds=await p.evaluate(id=>JSON.parse(localStorage.getItem('hafiz.duration-v1.'+id+'.2')),initial);assert.equal(ds.length,286);fs.writeFileSync(process.env.INDEX_OUT,JSON.stringify(ds.map(n=>Math.round(n*1000))));console.log('Wrote 286 measured durations for',initial,'in',elapsed,'ms');return}
 assert.equal(await p.$eval('#qPlay',e=>e.textContent),'تشغيل');
 if(!process.env.COLD_LIVE){assert.equal(await p.evaluate(()=>durationCalls['002007.mp3']),4);assert.equal(await p.evaluate(()=>durationCalls['002010.mp3']),1)}
 await p.select('#qJump','6');await p.click('#qGo');
 const get=()=>p.evaluate(()=>JSON.parse(localStorage.getItem('hafiz.playback')).quran);
 await p.waitForFunction(()=>JSON.parse(localStorage.getItem('hafiz.playback')).quran?.sec>0);
 const mediaNext=p.waitForRequest(r=>r.resourceType()==='media'&&r.url().includes('/'+next+'/002006.mp3'));
 await p.focus('#qRec');await p.select('#qRec',next);await mediaNext;
 assert.equal((await get()).i,5);assert.equal((await get()).rec,next);assert.equal(await p.evaluate(()=>document.activeElement.id),'qRec');
 await p.waitForFunction(()=>JSON.parse(localStorage.getItem('hafiz.playback')).quran?.sec>0);
 await p.click('#qPlay');await p.select('#qRec',initial);assert.equal((await get()).i,5);assert.equal(await p.$eval('#qPlay',e=>e.textContent),'تشغيل');
 assert.deepEqual(errs,[]);console.log('PASS Al-Baqarah ready before Play; same-ayah auto-continue on reciter change and paused state preserved; cold ready ms:',elapsed,process.env.COLD_LIVE?'live desktop':'simulated native metadata+retry');
 }finally{await b.close();srv.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
