const puppeteer=require('puppeteer-core'),http=require('http'),fs=require('fs'),path=require('path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'), ext={'.js':'text/javascript','.html':'text/html','.json':'application/json','.css':'text/css'};
const server=http.createServer((req,res)=>{const p=path.join(root,req.url==='/'?'index.html':req.url.split('?')[0]);fs.readFile(p,(e,d)=>{res.writeHead(e?404:200,{'Content-Type':ext[path.extname(p)]||'application/octet-stream'});res.end(e?'':d)})});
(async()=>{await new Promise(r=>server.listen(8911,r));const browser=await puppeteer.launch({executablePath:process.env.CHROME_BIN || '/usr/bin/google-chrome',args:['--no-sandbox','--autoplay-policy=no-user-gesture-required','--disable-dev-shm-usage']});
try{
const page=await browser.newPage(),errors=[];page.on('pageerror',e=>{errors.push(String(e));console.log(e.stack)});await page.setViewport({width:390,height:844});
await page.evaluateOnNewDocument(()=>{
 localStorage.setItem('hafiz.settings',JSON.stringify({lang:'ar',coach:'off'}));
 Object.defineProperty(window,'speechSynthesis',{value:null});
 window.Worker=class {terminate(){} postMessage(m){if(m.type==='load')setTimeout(()=>this.onmessage({data:{type:'ready'}}),30);if(m.type==='transcribe')setTimeout(()=>this.onmessage({data:{type:'result',id:m.id,text:window.heard?.shift()||''}}),40)}};
 let proc;const o=()=>({connect(){},disconnect(){},gain:{value:0}});class AudioMock{sampleRate=16000;state='running';destination={};createMediaStreamSource(){return o()}createGain(){return o()}createScriptProcessor(){proc=o();return proc}close(){}resume(){return Promise.resolve()}};
 // Keep the actual playback audio graph intact for the practice/listening check; substitute capture graph only.
 const Original=window.AudioContext;window.AudioContext=class extends Original{constructor(...a){if(window.fakeCapture)return new AudioMock();super(...a)}};
 window.opens=0;window.stops=0;navigator.mediaDevices.getUserMedia=async()=>{window.opens++;window.fakeCapture=true;return {getTracks:()=>[{stop(){window.stops++;window.fakeCapture=false}}]}};
 window.feed=(seconds,level)=>{const d=new Float32Array(1600).fill(level);for(let i=0;i<seconds*10;i++) proc?.onaudioprocess({inputBuffer:{getChannelData:()=>d}})};
});
await page.setDefaultTimeout(5000);await page.goto('http://localhost:8911');await page.waitForFunction(()=>window.__hafiz);await page.click('#tab-tasmii');
const select=(id,v)=>page.select('#'+id,v);
await select('tMode','p');await select('tPage','604');assert.deepEqual(await page.$$eval('#tCount option',a=>a.map(x=>x.value)),['1']);
assert.equal(await page.evaluate(()=>__hafiz.rangeFor().length),15);if(process.env.SCREENSHOT_DIR)await page.screenshot({path:path.join(process.env.SCREENSHOT_DIR,'hafiz-full-practice-range.png')});
await select('tMode','h');await select('tSurah','2');await select('tFrom','26');assert.deepEqual(await page.evaluate(()=>__hafiz.rangeFor()[0]),[2,26]);
await select('tMode','v');await select('tSurah','1');await select('tCount','surah');
await page.evaluate(()=>window.heard=[__hafiz.Q()[0].a.slice(0,4).join(' '),__hafiz.Q()[0].a.slice(4).join(' ')]);
await page.click('#tTest');await page.waitForFunction(()=>!document.querySelector('#bStopRec').hidden);
assert.equal(await page.evaluate(()=>document.activeElement.id),'sessHead');assert.equal(await page.evaluate(()=>opens),1);
await page.evaluate(()=>{feed(1,0);feed(6,0.08);feed(3,0);});assert.equal(await page.evaluate(()=>stops),0);assert.equal(await page.$('#tsHead'),null);
await page.evaluate(()=>{feed(2,0.07);feed(8,0);});await page.waitForSelector('#tsHead');assert.match(await page.$eval('#tsHead',x=>x.textContent),/نجحت/);assert.ok(!(await page.$eval('#panel-tasmii',x=>x.innerText)).includes('كلمات زائدة')); assert.equal(await page.evaluate(()=>document.activeElement.id),'tsHead');assert.equal(await page.evaluate(()=>stops),1);
if(process.env.SCREENSHOT_DIR)await page.screenshot({path:path.join(process.env.SCREENSHOT_DIR,'hafiz-continuous-test-result.png')});
await page.click('#tsClose');await page.click('#tTest');await page.waitForFunction(()=>!document.querySelector('#bStopRec').hidden);await page.evaluate(()=>{feed(1,0);feed(2,0.08)});await page.click('#bEnd');await page.waitForSelector('#tMode');assert.equal(await page.evaluate(()=>document.activeElement.id),'h-tasmii');assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('hafiz.stats')).tests.length),1);
// A full Al-Baqara range through the browser UI and IndexedDB using accelerated
// microphone callbacks and mocked ASR. Each 24s internal audio piece gets one text slice.
await select('tSurah','2');await select('tCount','surah');
await page.evaluate(()=>{
 const words=__hafiz.Q()[1].a.join(' ').split(/\s+/);
 window.heard=Array.from({length:150},(_,i)=>words.slice(Math.floor(i*words.length/150),Math.floor((i+1)*words.length/150)).join(' '));
});
await page.click('#tTest');await page.waitForFunction(()=>!document.querySelector('#bStopRec').hidden);
const before=await page.evaluate(()=>({opens,stops}));
await page.evaluate(async()=>{
 feed(1,0);
 for(let i=0;i<150;i++){feed(24,.08);await new Promise(r=>setTimeout(r,8))}
});
assert.equal(await page.evaluate(()=>stops),before.stops);assert.equal(await page.$('#tsHead'),null);
await page.click('#bStopRec');await page.waitForSelector('#tsHead',{timeout:20000});
assert.equal(await page.evaluate(()=>stops),before.stops+1);assert.equal(await page.evaluate(()=>opens),before.opens);
assert.match(await page.$eval('#tsHead',x=>x.innerText),/نجحت/);
const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('hafiz.stats')).tests.at(-1));assert.equal(saved.n,286);assert.equal(saved.ok,286);
const stored=await page.evaluate(()=>new Promise((resolve,reject)=>{const r=indexedDB.open('hafiz-exam-temp');r.onerror=reject;r.onsuccess=()=>{const db=r.result;const q=db.transaction('chunks').objectStore('chunks').count();q.onsuccess=()=>{resolve(q.result);db.close()};q.onerror=reject}}));assert.equal(stored,0);
console.log('PASS Al-Baqara: one simulated 60-minute stream, manual Finish, 286/286 from mocked transcript, IndexedDB cleaned');
assert.deepEqual(errors,[]);console.log('PASS Arabic UI: page/hizb/verse range, one microphone stream, 3-second pause, no interim results, silence ends test, result/setup focus, cancellation saves no score. Mock microphone and ASR.');
}finally{await browser.close();server.close()}})().catch(e=>{console.error(e);process.exitCode=1});
