const assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),path=require('node:path'),puppeteer=require('puppeteer-core');
const root=process.env.HAFIZ_TEST_ROOT||path.join(__dirname,'..');const mime={'.html':'text/html','.js':'text/javascript','.json':'application/json','.css':'text/css'};
const srv=http.createServer((req,res)=>{const u=new URL(req.url,'http://localhost'),file=path.join(root,u.pathname==='/'?'index.html':u.pathname);fs.readFile(file,(e,b)=>{res.writeHead(e?404:200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream'});res.end(e?'':b)})});

(async()=>{
 await new Promise(r=>srv.listen(8956,r));const b=await puppeteer.launch({executablePath:process.env.CHROME_BIN||'/usr/bin/google-chrome',args:['--no-sandbox']});
 try{for(const w of [390,320]){
  const p=await b.newPage();await p.setViewport({width:w,height:w===390?844:640,isMobile:true,hasTouch:true});await p.evaluateOnNewDocument(()=>{if(!sessionStorage.getItem('seek-test-init')){sessionStorage.setItem('seek-test-init','1');localStorage.setItem('hafiz.settings','{"lang":"ar"}');localStorage.removeItem('hafiz.playback')}});
  await p.goto('http://localhost:8956/');await p.waitForFunction(()=>window.__hafiz);
  if(w===320)await p.addStyleTag({content:'body{font-size:26px}.tabs button{font-size:19px!important}'});
  const states=()=>p.evaluate(()=>({seek:document.querySelector('#qSeekWrap').hidden,vol:document.querySelector('#qVolWrap').hidden}));
  const click=id=>p.click('#'+id);const ready=()=>p.waitForFunction(()=>!document.querySelector('#qSeek').disabled,{timeout:30000});
  await ready();let max=await p.$eval('#qSeek',e=>+e.max);assert.ok(max>15&&max<120,max);assert.deepEqual(await states(),{seek:false,vol:false});
  let ax=await p.accessibility.snapshot({interestingOnly:false});const walk=x=>[x,...(x.children||[]).flatMap(walk)];
  const sliders=walk(ax).filter(x=>x.role==='slider');assert.ok(sliders.some(x=>x.name==='التنقّل بالثواني في السورة كاملة'&&x.valuemax===Math.ceil(max)));assert.ok(sliders.some(x=>x.name==='مستوى صوت القارئ'));
  await p.evaluate(()=>{const e=document.querySelector('#qSeek');e.value='12';e.dispatchEvent(new Event('input'));e.dispatchEvent(new Event('change'))});
  const pos=await p.evaluate(()=>JSON.parse(localStorage.getItem('hafiz.playback')).quran);assert.ok(pos.i>=2&&pos.sec>=0);assert.equal(await p.$eval('#qPlay',e=>e.textContent),'تشغيل');
  if(process.env.HAFIZ_SHOTS){await p.$eval('#qSeek',e=>e.scrollIntoView({block:'center'}));await p.screenshot({path:`${process.env.HAFIZ_SHOTS}/hafiz-whole-seek-${w}.png`});}
  await click('tab-settings');await click('d-gen');ax=await p.accessibility.snapshot({interestingOnly:false});
  const switches=walk(ax).filter(x=>x.role==='switch');assert.deepEqual(switches.map(x=>x.name),['إظهار شريط التنقّل في السورة','إظهار شريط مستوى صوت القارئ']);assert.ok(switches.every(x=>x.checked===true));
  if(process.env.HAFIZ_SHOTS){await p.$eval('#d-gen',e=>e.scrollIntoView({block:'start'}));await p.screenshot({path:`${process.env.HAFIZ_SHOTS}/hafiz-slider-settings-${w}.png`})}
  await click('sShowSeek');await click('tab-quran');assert.deepEqual(await states(),{seek:true,vol:false});
  await click('tab-settings');await click('sShowVolume');await click('sShowSeek');await click('tab-quran');await ready();assert.deepEqual(await states(),{seek:false,vol:true});
  await p.reload();await p.waitForFunction(()=>window.__hafiz);await ready();assert.deepEqual(await states(),{seek:false,vol:true});assert.ok(await p.$eval('#qSeek',e=>+e.value>=11));
  await p.close();console.log('PASS live EveryAyah full-surah timeline, stopped cross-ayah seek, accessible independent persistent toggles at',w);
 }}finally{await b.close();srv.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
