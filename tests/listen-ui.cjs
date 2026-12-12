const assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const puppeteer=require('puppeteer-core');
const root=process.env.HAFIZ_TEST_ROOT||path.join(__dirname,'..');
const mime={'.html':'text/html','.js':'text/javascript','.json':'application/json','.css':'text/css'};
const server=http.createServer((req,res)=>{const u=new URL(req.url,'http://localhost'),file=path.join(root,u.pathname==='/'?'index.html':u.pathname);fs.readFile(file,(e,b)=>{res.writeHead(e?404:200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream'});res.end(e?'':b)})});
const id='l2q-mahmoud-ali-al-banna';
(async()=>{
 await new Promise(r=>server.listen(8953,r));
 const b=await puppeteer.launch({executablePath:process.env.CHROME_BIN||'/usr/bin/google-chrome',args:['--no-sandbox','--autoplay-policy=no-user-gesture-required']});
 try{
 const p=await b.newPage(), errs=[], failures=[];p.on('pageerror',e=>errs.push(e.message));p.on('requestfailed',r=>failures.push([r.url().split('?')[0],r.failure()?.errorText]));p.setDefaultTimeout(16000);await p.setViewport({width:390,height:844,isMobile:true,hasTouch:true});
 await p.evaluateOnNewDocument(id=>{if(!localStorage.getItem('hafiz.settings'))localStorage.setItem('hafiz.settings',JSON.stringify({lang:'ar',reciter:id,coach:'off'}))},id);
 await p.goto('http://localhost:8953/');await p.waitForFunction(()=>window.__hafiz);const click=id=>p.click('#'+id), val=id=>p.$eval('#'+id,x=>+x.value), guard=pre=>p.waitForFunction(pre=>{const e=document.getElementById(pre+'Seek');return e&&!e.disabled&&+e.max>0},{},pre), saved=mode=>p.evaluate(mode=>JSON.parse(localStorage.getItem('hafiz.playback'))?.[mode],mode);
 const jump=async(pre,n)=>{await p.select('#'+pre+'Jump',String(n));await click(pre+'Go');await guard(pre)};
 await click('tab-quran');await jump('q',2).catch(e=>{console.log('live requests failed:',failures);throw e});
 const max=await p.$eval('#qSeek',x=>+x.max);assert.ok(max>=40&&max<=44,'whole-surah duration: '+max);
 await p.evaluate(()=>{const e=document.querySelector('#qSeek');e.value='31';e.dispatchEvent(new Event('input'));e.dispatchEvent(new Event('change'))});
 await p.waitForFunction(()=>+document.querySelector('#qSeek').value>=31);
 await p.waitForFunction(()=>JSON.parse(localStorage.getItem('hafiz.playback')).quran.i===6);await click('qPlay');assert.ok((await saved('quran')).sec>=1.8);
 const noCache=await p.evaluate(async()=> (await(await caches.open('hafiz-listen2quran-v1')).keys()).length);assert.equal(noCache,0,'no auto-download');
 await click('qDl');await p.waitForFunction(async()=> (await(await caches.open('hafiz-listen2quran-v1')).keys()).length===2);
 await p.setOfflineMode(true);await click('tab-downloads');await p.waitForSelector(`[data-rec="${id}"]`);await p.click(`[data-rec="${id}"]`);await p.waitForSelector('[data-s="1"]');await p.click('[data-s="1"]');await guard('dl');assert.equal((await saved('downloads')).rec,id);await jump('dl',7);
 assert.ok(await p.$eval('#dlSeek',e=>+e.max>=40&&+e.max<=44));await p.waitForFunction(()=>+document.querySelector('#dlSeek').value>=28);
 await p.evaluate(()=>{const e=document.querySelector('#dlSeek');e.value='31';e.dispatchEvent(new Event('input'));e.dispatchEvent(new Event('change'))});
 await p.waitForFunction(()=>+document.querySelector('#dlSeek').value>=31);await click('dlPlay');assert.ok((await saved('downloads')).sec>=1.8);
 await click('dlBack');await p.waitForSelector('[data-del="1"]');await p.click('[data-del="1"]');await click('dlKeep');assert.ok(await p.$('[data-del="1"]'));await p.click('[data-del="1"]');await click('dlDeleteYes');
 await p.waitForFunction(async()=> (await(await caches.open('hafiz-listen2quran-v1')).keys()).length===0);
 if(process.env.HAFIZ_TEST_SCREENSHOT){await click('tab-quran');await p.screenshot({path:process.env.HAFIZ_TEST_SCREENSHOT})}
 assert.deepEqual(errs,[]);console.log('PASS live restored verse bounds and whole-surah seek, no background download, explicit cache, offline playback, confirmed delete');
 }finally{await b.close();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
