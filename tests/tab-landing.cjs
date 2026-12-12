const assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),path=require('node:path'),puppeteer=require('puppeteer-core');
const root=process.env.HAFIZ_TEST_ROOT||path.join(__dirname,'..');const mime={'.html':'text/html','.js':'text/javascript','.json':'application/json','.css':'text/css'};
const srv=http.createServer((req,res)=>{const u=new URL(req.url,'http://localhost'),file=path.join(root,u.pathname==='/'?'index.html':u.pathname);fs.readFile(file,(e,b)=>{res.writeHead(e?404:200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream'});res.end(e?'':b)})});
const ids=['quran','tasmii','downloads','settings'],names=['القرآن','التسميع','التنزيلات','الإعدادات'];
(async()=>{
 await new Promise(r=>srv.listen(8954,r));const b=await puppeteer.launch({executablePath:process.env.CHROME_BIN||'/usr/bin/google-chrome',args:['--no-sandbox']});
 try{for(const w of [390,320]){
  const p=await b.newPage();await p.setViewport({width:w,height:w===390?844:640,isMobile:true,hasTouch:true});await p.evaluateOnNewDocument(()=>{if(!localStorage.getItem('hafiz.settings'))localStorage.setItem('hafiz.settings','{"lang":"ar"}')});
  await p.goto('http://localhost:8954/');await p.waitForFunction(()=>window.__hafiz);
  if(w===320)await p.addStyleTag({content:'body{font-size:26px}.tabs button{font-size:19px!important}'});
  const visible=()=>p.$$eval('[role=tabpanel]:not([hidden])',s=>s.map(n=>n.id));
  assert.deepEqual(await visible(),['panel-quran']);assert.ok(await p.$eval('#h-quran',x=>!!x.offsetHeight));
  const ax=await p.accessibility.snapshot({interestingOnly:false});const walk=x=>[x,...(x.children||[]).flatMap(walk)];const tree=walk(ax);const tablist=tree.find(x=>x.role==='tablist');const tabs=walk(tablist).filter(x=>x.role==='tab');assert.deepEqual(tabs.map(x=>x.name),names);assert.deepEqual(tabs.filter(x=>x.selected).map(x=>x.name),[names[0]]);
  const gui=await p.$$eval('#tabs button',es=>es.map(e=>({id:e.dataset.tab,tab:e.tabIndex,rect:[e.offsetLeft,e.offsetTop]})));assert.deepEqual(gui.map(x=>x.id),ids);assert.deepEqual(gui.map(x=>x.tab),[0,-1,-1,-1]);
  const ordered=[...gui].sort((x,y)=>x.rect[1]-y.rect[1]||y.rect[0]-x.rect[0]);assert.deepEqual(ordered.map(x=>x.id),ids);
  if(process.env.HAFIZ_SHOTS)await p.screenshot({path:`${process.env.HAFIZ_SHOTS}/hafiz-quran-landing-${w}.png`});
  await p.focus('#tab-quran');await p.keyboard.press('ArrowLeft');assert.deepEqual(await visible(),['panel-tasmii']);assert.equal(await p.evaluate(()=>document.activeElement.id),'tab-tasmii');
  for(const id of ids.slice(2)){await p.tap('#tab-'+id);await p.waitForFunction(id=>document.querySelector('#tab-'+id).ariaSelected==='true',{},id);assert.deepEqual(await visible(),['panel-'+id]);}
  await p.reload();await p.waitForFunction(()=>window.__hafiz);assert.deepEqual(await visible(),['panel-quran']);
  await p.close();console.log('PASS Quran on launch/relaunch, ARIA tree order and labels, RTL visual order, keyboard and touch at',w);
 }}finally{await b.close();srv.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
