const assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const puppeteer=require('puppeteer-core');
const root=process.env.HAFIZ_TEST_ROOT||path.join(__dirname,'..');
const mime={'.html':'text/html','.js':'text/javascript','.json':'application/json','.css':'text/css'};
const server=http.createServer((req,res)=>{const u=new URL(req.url,'http://localhost'),file=path.join(root,u.pathname==='/'?'index.html':u.pathname);fs.readFile(file,(e,b)=>{res.writeHead(e?404:200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream'});res.end(e?'':b)})});
const basit='Abdul_Basit_Mujawwad_128kbps',old='Minshawy_Murattal_128kbps',ajmi='ahmed_ibn_ali_al_ajamy_128kbps';
(async()=>{
 await new Promise(r=>server.listen(8952,r));
 const b=await puppeteer.launch({executablePath:process.env.CHROME_BIN||'/usr/bin/google-chrome',args:['--no-sandbox','--autoplay-policy=no-user-gesture-required']});
 try{
 const p=await b.newPage(), errors=[];p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(18000);await p.setViewport({width:320,height:640,isMobile:true,hasTouch:true});
 await p.evaluateOnNewDocument((old)=>{if(!localStorage.getItem('hafiz.settings'))localStorage.setItem('hafiz.settings',JSON.stringify({lang:'ar',reciter:old,coach:'off'}))},old);
 if(process.env.HAFIZ_TEST_MP3){const bytes=fs.readFileSync(process.env.HAFIZ_TEST_MP3);await p.setRequestInterception(true);p.on('request',r=>r.url().startsWith('https://everyayah.com/')?r.respond({status:200,contentType:'audio/mpeg',headers:{'Access-Control-Allow-Origin':'*'},body:bytes}):r.continue())}
 await p.goto('http://localhost:8952/');await p.waitForFunction(()=>window.__hafiz);
 const check=async(id,locale)=>{const values=await p.$$eval(`#${id} option`,os=>os.map(o=>[o.value,o.textContent]));const sort=new Intl.Collator(locale,{sensitivity:'base'});assert.ok(values.length>=43);assert.ok(values.every((x,i)=>!i||sort.compare(values[i-1][1],x[1])<=0),id+' sorted in '+locale);assert.ok([old,basit,ajmi].every(key=>values.some(x=>x[0]===key)));assert.ok(await p.$eval('#'+id,e=>e.labels.length===1));return values.map(x=>x[0]);};
 for(const [tab,id] of [['tasmii','tRec'],['settings','sRec'],['quran','qRec']]){await p.tap('#tab-'+tab);await check(id,'ar');assert.equal(await p.$eval('#'+id,e=>e.value),old)}
 await p.select('#qSurah','1');await p.select('#qRec',basit);await p.click('#qDl');await p.waitForFunction(async(id)=>{const cache=await caches.open('hafiz-audio');return (await cache.keys()).filter(r=>r.url.includes('/'+id+'/001')).length===7},{},basit);
 await p.select('#qRec',ajmi);await p.click('#qDl');await p.waitForFunction(async(id)=>{const cache=await caches.open('hafiz-audio');return (await cache.keys()).filter(r=>r.url.includes('/'+id+'/001')).length===7},{},ajmi);
 await p.tap('#tab-downloads');await p.waitForSelector('[data-rec]');assert.deepEqual(await p.$$eval('[data-rec]',xs=>xs.map(x=>x.dataset.rec)),[ajmi,basit]);if(process.env.HAFIZ_TEST_SCREENSHOT)await p.screenshot({path:process.env.HAFIZ_TEST_SCREENSHOT});await p.tap(`[data-rec="${basit}"]`);await p.waitForSelector('[data-s="1"]');await p.setOfflineMode(true);await p.tap('[data-s="1"]');await p.waitForFunction(()=>!document.querySelector('#dlSeek')?.disabled&&+document.querySelector('#dlSeek')?.max>0);await p.evaluate(()=>{const e=document.querySelector('#dlSeek');e.value=Math.round(+e.max*.78);e.dispatchEvent(new Event('input'));e.dispatchEvent(new Event('change'))});await p.waitForFunction(()=>JSON.parse(localStorage.getItem('hafiz.playback')).downloads?.i>=3);await p.setOfflineMode(false);
 await p.tap('#tab-settings');await p.select('#sLang','en');await check('sRec','en');await p.tap('#tab-quran');await check('qRec','en');await p.reload();await p.waitForFunction(()=>window.__hafiz);await p.tap('#tab-quran');assert.equal(await p.$eval('#qRec',e=>e.value),ajmi);
 assert.deepEqual(errors,[]);console.log('PASS localized reciter pickers, download, sorted offline library, cached MP3 playback, saved selection; audio source:',process.env.HAFIZ_TEST_MP3?'fixture':'live');
 }finally{await b.close();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
