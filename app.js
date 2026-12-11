import {T,RECITERS,DIGITS} from './i18n.js';
import {judge,matchCommand,norm,buildSegRef,segPass,badVerses,reachedEnd,makeChunker} from './judge.js';

export const VERSION=1;
const $=(s,r=document)=>r.querySelector(s);
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const pad3=n=>String(n).padStart(3,'0');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

/* ---------- settings & stats ---------- */
const DEF={lang:'auto',coach:'m',deviceVoice:'',control:'touch',strict:'normal',slow:0.6,silence:1.5,sounds:true,btn:'drop',vol:40,perSession:7,reciter:'Minshawy_Murattal_128kbps',display:'both',speed:1,repeat:1,hide:false,surah:1,from:1,count:7,qSurah:1,testOffer:true,len:'v5',mode:'v',hlen:'h1',vrate:1,vvol:100,rvol:100};
let settings=Object.assign({},DEF,JSON.parse(localStorage.getItem('hafiz.settings')||'{}'));
if(!settings.len){const c=settings.count;settings.len=c===0?'surah':[5,10,15,20].includes(c)?'v'+c:c===3?'v5':c===7?'v5':'v5'}
const saveSettings=()=>localStorage.setItem('hafiz.settings',JSON.stringify(settings));
// older versions kept verse counts and hizb sizes in one list
if(/^h\d$/.test(settings.len)){settings.mode='h';settings.hlen='h'+Math.min(4,Math.max(1,+settings.len[1]));settings.len='v5'}
if(!/^(v\d+|surah)$/.test(settings.len))settings.len='v5';
if(!/^h[1-4]$/.test(settings.hlen))settings.hlen='h1';
if(settings.mode!=='h')settings.mode='v';
let stats=JSON.parse(localStorage.getItem('hafiz.stats')||'{"verses":{},"words":{},"sessions":[]}');
stats.tests=stats.tests||[];stats.tverses=stats.tverses||{};stats.twords=stats.twords||{};
const saveStats=()=>localStorage.setItem('hafiz.stats',JSON.stringify(stats));
const lang=()=>settings.lang==='auto'?((navigator.language||'ar').toLowerCase().startsWith('en')?'en':'ar'):settings.lang;
const t=(k,...a)=>{const v=(T[lang()][k]!==undefined?T[lang()][k]:T.ar[k]);return typeof v==='function'?v(...a):v};
const num=n=>lang()==='ar'?DIGITS(n):String(n);

/* ---------- data ---------- */
let Q=null;
let RUB=null;
let PAGES=null;
async function loadQuran(){if(!Q){Q=await (await fetch('data/quran.json')).json()}if(!RUB){try{RUB=await (await fetch('data/rub.json')).json()}catch(e){RUB=[]}}if(!PAGES){try{PAGES=await (await fetch('data/pages.json')).json()}catch(e){PAGES=[]}}return Q}
const sName=s=>lang()==='ar'?Q[s-1].ar:Q[s-1].en;
const audioUrl=(rec,s,a)=>`https://everyayah.com/data/${rec}/${pad3(s)}${pad3(a)}.mp3`;
const AUDIO_CACHE='hafiz-audio';
let blobUrl=null;
async function srcFor(url){
  try{const c=await caches.open(AUDIO_CACHE);const r=await c.match(url);
    if(r){const b=await r.blob();if(blobUrl)URL.revokeObjectURL(blobUrl);blobUrl=URL.createObjectURL(new Blob([b],{type:'audio/mpeg'}));return blobUrl}}catch(e){}
  return url;
}

/* ---------- live announcements ---------- */
let annT=null;
function announce(text,assertive){
  const n=$(assertive?'#alert':'#live');n.textContent='';
  setTimeout(()=>{if(!assertive&&S.tab!=='tasmii'&&S.run)return;n.textContent=text;clearTimeout(annT);annT=setTimeout(()=>{n.textContent=''},8000)},60);
}

/* ---------- audio ---------- */
const A=new Audio();A.preload='auto';A.setAttribute('playsinline','');
let pending=null,userPaused=false,onInterrupt=null,progAt=0;
function stopAudio(){progAt=performance.now();userPaused=true;try{A.pause()}catch(e){}userPaused=false;gainIdle();if(pending){const p=pending;pending=null;p.res('aborted')}}
const rvolNow=()=>Math.min(1,Math.max(0.1,(+settings.rvol||100)/100));
let gctx=null,gnode=null;
// Reciter volume: iOS ignores audio.volume, so a gain node is used, and only when the volume is below 100%.
function setGain(v){
  try{A.volume=Math.min(1,Math.max(0,v))}catch(e){}
  try{
    if(!gnode){
      if(v>=0.999)return;
      const C=window.AudioContext||window.webkitAudioContext;if(!C)return;
      A.crossOrigin='anonymous';
      gctx=new C();const ms=gctx.createMediaElementSource(A);gnode=gctx.createGain();ms.connect(gnode);gnode.connect(gctx.destination);
    }
    if(gctx.state==='suspended')gctx.resume();
    gnode.gain.value=v;
  }catch(e){}
}
function gainIdle(){try{if(gctx&&gctx.state==='running')gctx.suspend()}catch(e){}}
function playSrc(src,rate=1,vol=1){
  toSpeaker(true);stopAudio();progAt=performance.now();setGain(vol);
  return new Promise(res=>{
    pending={res};
    A.src=src;A.defaultPlaybackRate=rate;A.playbackRate=rate;
    A.preservesPitch=true;A.webkitPreservesPitch=true;
    A.onended=()=>{gainIdle();if(pending){pending=null;res('ended')}};
    A.onerror=()=>{if(pending){pending=null;res('error')}};
    const p=A.play();if(p&&p.catch)p.catch(()=>{if(pending){pending=null;res('error')}});
  });
}
A.addEventListener('pause',()=>{
  if(userPaused||!pending||A.ended||performance.now()-progAt<1000)return; // iOS fires pause events late: ignore ones caused by our own stop/start
  if(A.duration&&A.currentTime>=A.duration-0.08)return;
  if(onInterrupt)onInterrupt(); // e.g. phone call
});
let ac=null;
function audioCtx(){if(!ac){const C=window.AudioContext||window.webkitAudioContext;ac=new C()}if(ac.state==='suspended')ac.resume();return ac}
function tone(freq,dur,delay=0,vol=0.1,force){
  if(!settings.sounds&&!force)return;
  vol=vol*(settings.vol/40);
  try{const c=audioCtx(),o=c.createOscillator(),g=c.createGain();o.type='sine';o.frequency.value=freq;
    const t0=c.currentTime+delay;g.gain.setValueAtTime(0,t0);g.gain.linearRampToValueAtTime(vol,t0+0.02);g.gain.linearRampToValueAtTime(0,t0+dur);
    o.connect(g);g.connect(c.destination);o.start(t0);o.stop(t0+dur+0.05)}catch(e){}
}
const BTN={
 drop:[[520,0.07,0],[390,0.09,0.05]],
 pop:[[600,0.05,0]],
 bell:[[880,0.18,0]],
 wood:[[300,0.05,0],[250,0.06,0.04]],
 chime:[[660,0.08,0],[880,0.12,0.07]],
 soft:[[440,0.12,0]],
 low:[[220,0.12,0]],
};
function btnSound(id,force){const r=BTN[id||settings.btn];if(!r)return;for(const [f,d,dl] of r)tone(f,d,dl,0.07,force)}
document.addEventListener('click',e=>{if(e.target.closest('button')&&settings.btn!=='none')btnSound()},true);
const earcon={listen:()=>tone(660,0.12),ok:()=>{tone(523,0.12);tone(784,0.2,0.13)},bad:()=>{tone(260,0.28,0,0.12)},done:()=>{tone(523,0.12);tone(659,0.12,0.13);tone(784,0.25,0.26)}};

/* ---------- coach voice ---------- */
const COACH_TXT={
 ar:{start:'بسم الله، نبدأ',listening:'أنا أسمعك',correct:'ممتاز، كمل',correct2:'أحسنت، الآية اللي بعدها',wrong1:'وقف، عندك غلط. نعيد الآية',wrong2:'لسا فيها غلط، جرب مرة ثانية',slow:'ما عليك، بسمعك الآية ببطء. رددها وراي',retest:'الحين جربها بنفسك',nohear:'ما سمعتك زين، عيد',done:'ما شاء الله، انتهت الحصة',review_ask:'هل نبدأ بمراجعة ما قرأناه؟',review_start:'تمام، نعيد الحصة مرة ثانية',goto_test:'خلصت الحصة. توجه لقسم الاختبار عشان نختبرك فيما حفظت',test_start:'نبدأ الاختبار. اقرأ كل آية من حفظك',test_pass:'ما شاء الله، نجحت في الاختبار! جاهز للآيات التالية',test_fail:'ما نجحت هالمرة. ارجع راجع الآيات، أو ابدأ حصة جديدة'},
 en:{start:'Bismillah, let us begin',listening:'I am listening',correct:'Excellent, continue',correct2:'Well done, next verse',wrong1:'Stop, there is a mistake. Let us repeat the verse',wrong2:'Still a mistake, try once more',slow:'No worries, I will recite it slowly. Repeat after me',retest:'Now try it yourself',nohear:'I could not hear you well, try again',done:'Well done, session finished',review_ask:'Shall we review what we read?',review_start:'Okay, replaying the lesson once',goto_test:'The lesson is finished. Go to the test section so I can test what you memorized',test_start:'Starting the test. Recite each verse from memory',test_pass:'Well done, you passed the test! Ready for the next verses',test_fail:'You did not pass this time. Go back to review, or start a new lesson'}
};
let coachVoices=[];
let coachIdxP=null;
function loadCoachIndex(){return coachIdxP||(coachIdxP=(async()=>{try{coachVoices=(await (await fetch('coach/index.json')).json()).voices||[]}catch(e){coachVoices=[];coachIdxP=null}})())}
function arVoice(){
  const vs=(window.speechSynthesis&&speechSynthesis.getVoices())||[];const want=lang()==='ar'?'ar':'en';
  const list=vs.filter(v=>v.lang&&v.lang.toLowerCase().startsWith(want));
  return list.find(v=>v.name===settings.deviceVoice)||list[0]||null;
}
function ttsSay(text){
  if(window.HafizTTS&&HafizTTS.ready())return new Promise(res=>{let d=false;const f=()=>{if(!d){d=true;res()}};window.__ttsEnd=f;setTimeout(f,40000);try{HafizTTS.speak(text,lang())}catch(e){f()}});
  return new Promise(res=>{
    try{if(!window.speechSynthesis)return res();speechSynthesis.cancel();try{speechSynthesis.resume()}catch(e){}
      const u=new SpeechSynthesisUtterance(text);u.lang=lang()==='ar'?'ar-SA':'en-US';const v=arVoice();if(v)u.voice=v;u.rate=Math.min(2,Math.max(0.4,0.95*(+settings.vrate||1)));u.volume=Math.min(1,Math.max(0.1,(+settings.vvol||100)/100));
      let done=false;const fin=()=>{if(!done){done=true;res()}};u.onend=fin;u.onerror=fin;setTimeout(fin,9000);speechSynthesis.speak(u)}catch(e){res()}
  });
}
const NOCLIP=new Set([]); // no recorded clip yet (or old clip says جلسة): device voice
async function coachSay(key,showEl){
  const txt=COACH_TXT[lang()][key];
  if(showEl)setStatus(txt,true);
  const c=settings.coach;
  if(c==='off'){announce(txt);return}
  const rec=coachVoices.find(v=>v.id===(settings.strict==='strict'&&coachVoices.find(x=>x.id==='m')?'m':c)); // strong level: always the male coach voice
  if(rec&&lang()==='ar'&&!NOCLIP.has(key)){
    const r=await playSrc(`coach/${rec.id}_${key}.mp3`,+settings.vrate||1,Math.min(1,Math.max(0.1,(+settings.vvol||100)/100)));
    if(r!=='error')return;
  }
  await ttsSay(txt);
}

/* ---------- model client ---------- */
let W=null,modelState='idle',modelPct=0,modelWaiters=[],reqs=new Map(),reqId=0,lastPctSaid=-1,lastProgAt=0,stallTimer=null,retryAt=0;
const modelListeners=new Set();
function updateModelControls(){
  const retry=$('#bRetryModel');if(retry)retry.hidden=modelState!=='loading';
  const engine=$('#sEngine');if(engine)engine.textContent=modelState==='loading'?t('b_model_retry'):t('s_engine_dl');
  modelListeners.forEach(f=>f());
}
function resetModelWorker(){
  clearInterval(stallTimer);if(W)W.terminate();W=null;
  modelState='idle';modelPct=0;lastPctSaid=-1;
  reqs.forEach(r=>r.rej(new Error('worker restarted')));reqs.clear();
}
function failModel(error){
  resetModelWorker();modelState='error';
  modelWaiters.splice(0).forEach(w=>w.rej(error));updateModelControls();
}
function retryModel(){
  if(modelState!=='loading'||Date.now()-retryAt<2500)return;
  retryAt=Date.now();resetModelWorker();announce(t('st_model_retrying'),true);ensureModel().catch(()=>{});
}
function startWorker(){
  const worker=new Worker('worker.js',{type:'module'});W=worker;
  worker.onmessage=ev=>{
    if(W!==worker)return;
    const m=ev.data;
    if(m.type==='progress'){
      lastProgAt=Date.now();
      if(m.total){modelPct=Math.max(modelPct,Math.min(99,Math.floor(100*m.loaded/m.total)));
        if(modelPct>=lastPctSaid+10){lastPctSaid=modelPct-modelPct%10;announce(t('st_model_pct',num(modelPct)))}}
      updateModelControls();
    }else if(m.type==='ready'){
      clearInterval(stallTimer);modelState='ready';modelPct=100;
      try{localStorage.setItem('hafiz.model','1')}catch(e){}
      modelWaiters.splice(0).forEach(w=>w.res());updateModelControls();
    }else if(m.type==='result'){const r=reqs.get(m.id);reqs.delete(m.id);r&&r.res(m)}
    else if(m.type==='error'){
      if(m.id!==undefined){const r=reqs.get(m.id);if(r){reqs.delete(m.id);r.rej(new Error(m.text))}}
      else failModel(new Error(m.text));
    }
  };
  worker.onerror=()=>{if(W===worker)failModel(new Error('worker'))};
}
function ensureModel(){
  if(modelState==='ready')return Promise.resolve();
  return new Promise((res,rej)=>{
    modelWaiters.push({res,rej});
    if(modelState==='loading')return;
    try{
      startWorker();modelState='loading';lastProgAt=Date.now();updateModelControls();
      stallTimer=setInterval(()=>{
        const elapsed=Date.now()-lastProgAt;
        if(elapsed>=180000){failModel(new Error('model stalled'));return}
        if(elapsed>=60000){
          if(S.run?.initializing)setStatus(t('st_model_stall'),true);
          if(S.tab==='tasmii'||S.tab==='settings')announce(t('st_model_stall'),true);
        }
      },60000);
      W.postMessage({type:'load'});
    }catch(e){failModel(e)}
  });
}
async function transcribe(audio){
  await ensureModel();
  return new Promise((res,rej)=>{const id=++reqId;const to=setTimeout(()=>{if(reqs.delete(id))rej(new Error('timeout'))},150000);reqs.set(id,{res:v=>{clearTimeout(to);res(v)},rej:e=>{clearTimeout(to);rej(e)}});W.postMessage({type:'transcribe',id,audio},[audio.buffer])});
}

/* ---------- microphone capture with silence detection ---------- */
let cap=null;
window.HafizTTS={
  ready(){return !!(window.webkit&&webkit.messageHandlers&&webkit.messageHandlers.tts)},
  speak(text,l){webkit.messageHandlers.tts.postMessage({cmd:'speak',text:text,lang:l,rate:+settings.vrate||1,vol:(+settings.vvol||100)/100})},
  stop(){webkit.messageHandlers.tts.postMessage({cmd:'stop'})}
};
function ttsStop(){try{if(window.HafizTTS.ready())window.HafizTTS.stop()}catch(e){}try{speechSynthesis.cancel()}catch(e){}}
function prepRec(){try{const h=window.webkit&&webkit.messageHandlers&&webkit.messageHandlers.route;if(h)h.postMessage('rec')}catch(e){}}
function toSpeaker(once){try{const h=window.webkit&&webkit.messageHandlers&&webkit.messageHandlers.route;if(h){h.postMessage(1);if(!once)setTimeout(()=>{try{h.postMessage(1)}catch(e){}},600)}}catch(e){}}
function resample(buf,sr){
  if(sr===16000)return buf;
  const ratio=sr/16000,n=Math.floor(buf.length/ratio),out=new Float32Array(n);
  for(let i=0;i<n;i++){const a=Math.floor(i*ratio),b=Math.min(buf.length,Math.floor((i+1)*ratio));let s=0;for(let k=a;k<b;k++)s+=buf[k];out[i]=s/Math.max(1,b-a)}
  return out;
}
async function capture({silence=settings.silence,maxSec=45,waitSec=10,minVoice=0.4}={}){
  let stream;
  try{stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}})}catch(e){return {err:'mic'}}
  const C=window.AudioContext||window.webkitAudioContext;const ctx=new C();if(ctx.state==='suspended')try{await ctx.resume()}catch(e){}
  const src=ctx.createMediaStreamSource(stream),proc=ctx.createScriptProcessor(4096,1,1),mute=ctx.createGain();mute.gain.value=0;
  src.connect(proc);proc.connect(mute);mute.connect(ctx.destination);
  const sr=ctx.sampleRate,chunks=[];let tt=0,voicedAt=-1,lastVoice=0,floor=1;
  return new Promise(res=>{
    let done=false;
    const finish=reason=>{
      if(done)return;done=true;cap=null;
      try{proc.disconnect();src.disconnect();stream.getTracks().forEach(x=>x.stop());ctx.close()}catch(e){}toSpeaker();
      if(reason==='paused'||reason==='act')return res({paused:reason==='paused',act:reason==='act'});
      const total=chunks.reduce((n,c)=>n+c.length,0),all=new Float32Array(total);let o=0;for(const c of chunks){all.set(c,o);o+=c.length}
      if(voicedAt<0)return res({voiced:false,reason});
      const a=Math.max(0,Math.floor((voicedAt-0.3)*sr)),b=Math.min(total,Math.floor((lastVoice+0.5)*sr));
      res({voiced:true,reason,audio:resample(all.subarray(a,b),sr)});
    };
    proc.onaudioprocess=e=>{
      const d=e.inputBuffer.getChannelData(0);chunks.push(new Float32Array(d));
      let s=0;for(let i=0;i<d.length;i++)s+=d[i]*d[i];const rms=Math.sqrt(s/d.length);
      tt+=d.length/sr;
      if(tt<0.5)floor=Math.min(floor,rms);
      const thr=Math.max(0.015,Math.min(floor,0.03)*2.5);
      if(rms>thr){if(voicedAt<0)voicedAt=tt;lastVoice=tt}
      if(voicedAt>=0&&tt-lastVoice>silence&&lastVoice-voicedAt>minVoice)finish('silence');
      else if(voicedAt<0&&tt>waitSec)finish('nospeech');
      else if(tt>maxSec)finish('max');
    };
    cap={stop:r=>finish(r||'manual')};
    let lastCb=Date.now();const wd=setInterval(()=>{if(done)return clearInterval(wd);if(Date.now()-lastCb>6000)finish('stalled')},1000);
    const prev=proc.onaudioprocess;proc.onaudioprocess=e=>{lastCb=Date.now();prev(e)};
  });
}

/* ---------- state ---------- */
const S={open:{},tab:'tasmii',paused:false,waiters:[],run:null,q:null};
function stateOf(text){
  const m=[['st_listen_reciter','reciter'],['st_your_turn','turn'],['st_recording','turn'],['st_judging','judging'],['st_correct','ok'],['st_wrong','bad'],['st_slow','slow'],['st_retest','turn'],['st_nohear','bad'],['st_paused','paused'],['st_paused_v','paused'],['st_next','ok']];
  for(const [k,v] of m){for(const l of ['ar','en']){if(text.startsWith(T[l][k]))return v}}
  for(const v of Object.values(COACH_TXT))for(const [k,x] of Object.entries(v))if(text===x)return k.startsWith('correct')||k==='done'||k==='start'?'ok':k.startsWith('wrong')||k==='nohear'?'bad':k==='slow'?'slow':'turn';
  return '';
}
let lastState='';
function setStatus(text,silent){
  const n=$('#sessStatus');if(n){n.textContent=text;const st=stateOf(text)||lastState;lastState=st;n.dataset.state=st}
  if(!silent&&settings.coach==='off')announce(text);
}
const gate=async run=>{while(S.paused&&!run.ended)await new Promise(r=>S.waiters.push(r))};

/* ---------- tasmii (recitation) ---------- */
const key=(s,a)=>`${s}:${a}`;
const DAY=86400000,STEPS=[1,3,7,14,30];
function recordVerse(s,a,firstTry,words){
  const k=key(s,a),v=stats.verses[k]||{att:0,fails:0,ok:0,step:0,due:0};
  v.att++;v.last=Date.now();
  if(firstTry){v.ok++;v.step=Math.min(v.step+1,STEPS.length-1);v.due=Date.now()+STEPS[v.step]*DAY}
  else{v.step=0;v.due=Date.now()+DAY}
  stats.verses[k]=v;saveStats();
}
function recordFail(s,a,words){
  const k=key(s,a),v=stats.verses[k]||{att:0,fails:0,ok:0,step:0,due:0};
  v.fails++;stats.verses[k]=v;
  for(const w of words)if(!w.ok){stats.words[w.ref]=(stats.words[w.ref]||0)+1}
  saveStats();
}
const dueList=()=>Object.entries(stats.verses).filter(([k,v])=>v.due&&v.due<=Date.now()).map(([k])=>k.split(':').map(Number)).sort((a,b)=>a[0]-b[0]||a[1]-b[1]);

function surahOptions(sel){return Q.map(s=>`<option value="${s.n}"${s.n===sel?' selected':''}>${num(s.n)}. ${esc(lang()==='ar'?s.ar:s.en)}</option>`).join('')}
function reciterOptions(sel){return RECITERS.map(r=>`<option value="${r[0]}"${r[0]===sel?' selected':''}>${esc(lang()==='ar'?r[1]:r[2])}</option>`).join('')}
function verseOptions(s,sel){let h='';for(let i=1;i<=Q[s-1].a.length;i++)h+=`<option value="${i}"${i===sel?' selected':''}>${num(i)}</option>`;return h}
const LEN_V=[5,10,15,20];
function verseLenOptions(sel){
  return LEN_V.map(n=>`<option value="v${n}"${sel==='v'+n?' selected':''}>${t('len_verses',num(n))}</option>`).join('')+`<option value="surah"${sel==='surah'?' selected':''}>${t('all_surah')}</option>`;
}
function hizbLenOptions(sel){
  return [1,2,3,4].map(n=>`<option value="h${n}"${sel==='h'+n?' selected':''}>${t('len_h'+n)}</option>`).join('');
}
const posLT=(a,b)=>a[0]<b[0]||(a[0]===b[0]&&a[1]<b[1]);
const nextPos=(s,a)=>a<Q[s-1].a.length?[s,a+1]:(s<114?[s+1,1]:null);
// Build the list of verses for a length choice, starting at surah s verse from.
// Verses: that many verses, inside the surah. Hizb options: up to the k-th quarter-hizb boundary after the start (can cross surahs). Surah: to the end of the surah.
function buildQueue(s,from,len){
  const n=Q[s-1].a.length;from=Math.min(Math.max(1,from),n);const q=[];
  if(/^h\d$/.test(len)&&RUB&&RUB.length>=241){
    const k=+len.slice(1);let i=0;while(i<240&&!posLT([s,from],RUB[i]))i++;
    const end=RUB[Math.min(i+k-1,240)];let p=[s,from];
    while(p&&posLT(p,end)){q.push(p);p=nextPos(p[0],p[1])}
    if(q.length)return q;
  }
  const cnt=len==='surah'||/^h\d$/.test(len)?n:+String(len).slice(1)||5;
  for(let x=from;x<=Math.min(n,from+cnt-1);x++)q.push([s,x]);
  return q;
}
const reviewCap=()=>/^v\d+$/.test(settings.len)?+settings.len.slice(1):20;
function continueQueue(last){const nx=nextPos(last[0],last[1]);if(!nx)return null;settings.surah=nx[0];settings.from=nx[1];saveSettings();return buildQueue(nx[0],nx[1],settings.len)}

function renderTasmiiSetup(){
  const P=$('#panel-tasmii');
  const due=dueList().length;
  const ls=(stats.last&&stats.last.v)||[];
  P.innerHTML=`
  <h2 id="h-tasmii" tabindex="-1">${t('tab_tasmii')}</h2>
  <div class="card">
   <label for="tSurah">${t('surah')}</label><select id="tSurah">${surahOptions(settings.surah)}</select>
   <label for="tFrom">${t('from_verse')}</label><select id="tFrom">${verseOptions(settings.surah,settings.from)}</select>
   <label for="tMode">${t('mode_label')}</label><select id="tMode"><option value="v"${settings.mode==='v'?' selected':''}>${t('mode_v')}</option><option value="h"${settings.mode==='h'?' selected':''}>${t('mode_h')}</option></select>
   <label for="tCount" id="tCountL">${t(settings.mode==='h'?'seg_size':'per_session')}</label><select id="tCount">${settings.mode==='h'?hizbLenOptions(settings.hlen):verseLenOptions(settings.len)}</select>
   <label for="tRec">${t('reciter')}</label><select id="tRec">${reciterOptions(settings.reciter)}</select>
   <div class="row"><button class="primary" id="tStart">${t('start')}</button></div>
   <div class="row"><button id="tReview" ${due?'':'disabled'}>${due?t('review_n',num(due)):t('review_none')}</button></div>
   <div id="tModel" class="small" aria-live="off"></div>
  </div>
  <section class="card" aria-labelledby="h-test">
   <h3 id="h-test" tabindex="-1">${t('test_h')}</h3>
   <p class="small">${t('test_note')}</p>
   <p id="tLast">${ls.length?t('test_last',num(ls.length),esc(sName(ls[0][0])),num(ls[0][1])):t('test_none')}</p>
   <div class="row"><button class="primary" id="tTest" ${ls.length?'':'disabled'}>${t('test_start_btn')}</button></div>
  </section>`;
  $('#tSurah').onchange=e=>{settings.surah=+e.target.value;settings.from=1;saveSettings();$('#tFrom').innerHTML=verseOptions(settings.surah,1)};
  $('#tFrom').onchange=e=>{settings.from=+e.target.value;saveSettings()};
  $('#tMode').onchange=e=>{settings.mode=e.target.value==='h'?'h':'v';saveSettings();$('#tCountL').textContent=t(settings.mode==='h'?'seg_size':'per_session');$('#tCount').innerHTML=settings.mode==='h'?hizbLenOptions(settings.hlen):verseLenOptions(settings.len)};
  $('#tCount').onchange=e=>{if(settings.mode==='h')settings.hlen=e.target.value;else settings.len=e.target.value;saveSettings()};
  $('#tRec').onchange=e=>{settings.reciter=e.target.value;saveSettings()};
  $('#tStart').onclick=()=>{
    if(settings.mode==='h')startHizb(settings.surah,settings.from,+settings.hlen.slice(1));
    else startSession(buildQueue(settings.surah,settings.from,settings.len));
  };
  $('#tTest').onclick=()=>{if(ls.length)startTest(ls.map(x=>x.slice()))};
  $('#tReview').onclick=()=>{const l=dueList().slice(0,reviewCap());if(l.length)startSession(l)};
  updateModelNote();
}
function updateModelNote(){
  const n=$('#tModel');if(!n)return;
  n.textContent=modelState==='ready'?t('st_model_ready'):modelState==='loading'?t('st_model_pct',num(modelPct)):modelState==='error'?t('err_model'):'';
}
modelListeners.add(updateModelNote);

function renderSessionShell(){
  const P=$('#panel-tasmii');
  P.innerHTML=`
  <h2 id="sessHead" tabindex="-1"></h2>
  <div class="card">
   <div id="sessStatus" class="status"></div>
   <div id="sessVerse" class="verse${settings.hide?' hidden-text':''}" lang="ar" dir="rtl"></div>
   <div id="sessWords" class="words" aria-label="${t('words_title')}"></div>
   <div class="row">
     <button id="bStopRec" class="primary" hidden>${t('b_stopRec')}</button>
     <button id="bRepeat">${t('b_repeat')}</button>
     <button id="bNext">${t('b_next')}</button>
     <button id="bPause">${t('b_pause')}</button>
     <button id="bHide">${settings.hide?t('b_show'):t('b_hide')}</button>
     <button id="bEnd" class="danger">${t('b_end')}</button>
     <button id="bRetryModel"${modelState==='loading'?'':' hidden'}>${t('b_model_retry')}</button>
   </div>
   <div class="small" id="sessAttempt"></div>
  </div>`;
  $('#bStopRec').onclick=()=>{if(cap)cap.stop('manual')};
  $('#bRepeat').onclick=()=>act('repeat');
  $('#bNext').onclick=()=>act('next');
  $('#bPause').onclick=()=>togglePause();
  $('#bEnd').onclick=()=>act('end');
  $('#bRetryModel').onclick=retryModel;
  $('#sessHead').textContent=t('st_loading_model');$('#sessHead').focus();
  $('#bHide').onclick=()=>{settings.hide=!settings.hide;saveSettings();$('#sessVerse').classList.toggle('hidden-text',settings.hide);$('#bHide').textContent=settings.hide?t('b_show'):t('b_hide')};
}
function act(a){
  const r=S.run;if(!r)return;
  if(a==='end'){if(r.ended)r.mute=true;r.ended=true;r.act='end';S.paused=false;if(r.initializing){endStartingSession(r);return}S.waiters.splice(0).forEach(f=>f())}else r.act=a;
  if(S.paused){S.paused=false;S.waiters.splice(0).forEach(f=>f());const b=$('#bPause');if(b)b.textContent=t('b_pause')}
  stopAudio();if(cap)cap.stop('act');
  ttsStop();
}
function togglePause(){
  const r=S.run;
  if(!r){if($('#bPause')&&S.tab==='tasmii'){S.paused=false;stopAudio();renderTasmiiSetup()}return}
  if(!S.paused){
    S.paused=true;$('#bPause').textContent=t('b_resume');
    progAt=performance.now();userPaused=true;try{A.pause()}catch(e){}userPaused=false;
    ttsStop(); // iOS cannot reliably pause/resume speech; end it so the flow never waits on it
    if(cap)cap.stop('paused');
    setStatus(t(settings.control==='voice'?'st_paused_v':'st_paused'));
    if(settings.control==='voice')voiceResumeLoop(r);
  }else{
    S.paused=false;$('#bPause').textContent=t('b_pause');setStatus(t('st_resuming'),true);
    if(cap)cap.stop('resume'); // drop the voice-command listener so the next turn has the mic to itself
    try{speechSynthesis.resume();if(speechSynthesis.paused)speechSynthesis.cancel()}catch(e){}
    if(pending&&A.paused){progAt=performance.now();A.play().catch(()=>{if(pending){const p=pending;pending=null;p.res('ended')}})}
    S.waiters.splice(0).forEach(f=>f());
    // watchdog: if the paused sound could not continue, finish it so the lesson goes on
    setTimeout(()=>{if(!S.paused&&pending&&A.paused){const p=pending;pending=null;p.res('ended')}},1500);
  }
}
async function voiceResumeLoop(run){
  while(S.paused&&!run.ended){
    const c=await capture({waitSec:6,silence:0.7,minVoice:0.08,maxSec:8});
    if(!S.paused)break;
    if(c&&c.voiced){
      try{const r=await transcribe(c.audio);if(matchCommand(r.text,['resume','next'])&&S.paused){togglePause();break}}catch(e){}
    }else if(c&&c.err){break}
    if(S.paused&&!run.ended)await sleep(150);
  }
}
onInterrupt=()=>{ // phone call or system paused the audio
  if(S.run&&!S.paused)togglePause();
};

function endStartingSession(run){
  run.cancelLoad?.();run.cancelLoad=null;
  if(S.run!==run)return;
  S.run=null;S.paused=false;stopAudio();ttsStop();renderTasmiiSetup();
  if(S.tab==='tasmii')$('#h-tasmii').focus();
}
async function initSession(run){
  run.initializing=true;
  const cancel=new Promise(resolve=>{run.cancelLoad=()=>resolve('cancel')});
  const progress=()=>{if(S.run===run&&modelState==='loading')setStatus(t('st_model_pct',num(modelPct)),true)};
  modelListeners.add(progress);
  const result=await Promise.race([Promise.all([ensureModel(),loadCoachIndex()]).then(()=>'ok',()=>'error'),cancel]);
  modelListeners.delete(progress);run.initializing=false;run.cancelLoad=null;
  if(S.run!==run||run.ended)return false;
  if(result==='ok')return true;
  endStartingSession(run);
  if(result==='error'&&S.tab==='tasmii')announce(t('err_model'),true);
  return false;
}
async function startSession(queue){
  // unlock audio + speech in this user gesture; draw the session screen at once, load the rest after
  audioCtx();try{if(window.speechSynthesis){const u=new SpeechSynthesisUtterance(' ');u.volume=0;speechSynthesis.speak(u)}}catch(e){}
  S.paused=false;
  const run={id:Date.now(),ended:false,act:null,queue,results:[]};S.run=run;
  renderSessionShell();
  if(!await initSession(run))return;
  setMediaSession();
  if(S.tab==='tasmii')$('#sessHead').focus();
  await coachSay('start',true);
  for(let i=0;i<queue.length&&!run.ended;i++){
    await doVerse(run,queue[i][0],queue[i][1],i,queue.length);
  }
  if(S.run===run){S.run=null;S.paused=false;stopAudio();
    if(!run.ended||run.results.length){stats.sessions.push({ts:Date.now(),n:run.results.length});if(!run.ended&&!run.review&&run.results.length)stats.last={ts:Date.now(),v:run.results.map(r=>[r.s,r.a])};saveStats()}
    if(!run.ended)await endSummary(run); else renderTasmiiSetup();
  }
}

async function playVerse(run,s,a,rate){
  await gate(run);if(run.ended||run.act)return 'act';
  const src=await srcFor(audioUrl(settings.reciter,s,a));
  const r=await playSrc(src,rate>=1?rate*(+settings.speed||1):rate,rvolNow());
  if(run.ended||run.act)return 'act';
  if(r==='aborted'&&S.paused){await gate(run);return playVerse(run,s,a,rate)} // aborted by pause path
  if(r==='error'&&!navigator.onLine){setStatus(t('q_offline'));announce(t('q_offline'),true);await sleep(2000)}
  return r;
}
async function userTurn(run,refText){
  await gate(run);if(run.ended||run.act)return {act:true};
  earcon.listen();await sleep(250);
  setStatus(t('st_your_turn'));$('#bStopRec').hidden=false;
  const c=await capture();
  $('#bStopRec').hidden=true;
  if(run.ended||run.act)return {act:true};
  if(c.paused){await gate(run);return userTurn(run,refText)}
  if(c.err==='mic'){announce(t('st_mic_denied'),true);setStatus(t('st_mic_denied'),true);S.paused=true;$('#bPause').textContent=t('b_resume');await gate(run);return userTurn(run,refText)}
  if(!c.voiced)return {nohear:true};
  setStatus(t('st_judging'));
  let res;
  try{res=await transcribe(c.audio)}catch(e){announce(t('err_generic'),true);return {nohear:true}}
  const j=judge(refText,res.text,settings.strict);
  if(settings.control==='voice'){const cmd=matchCommand(res.text);if(cmd&&j.score<0.5)return {cmd}}
  return Object.assign(j,{heard:res.text});
}
function showWords(j){
  const n=$('#sessWords');if(!n)return;
  if(!j||!j.words){n.innerHTML='';return}
  n.innerHTML=j.words.map(w=>`<span class="w ${w.ok?'ok':'bad'}"><span aria-hidden="true">${w.ok?'✔':'✖'} </span>${esc(w.ref)}<span class="sr"> ${w.ok?t('w_ok'):(w.kind==='missing'?t('w_missing'):t('w_wrong'))}</span></span>`).join('');
}
function badWordsText(j){
  const b=j.words.filter(w=>!w.ok);
  return b.map(w=>w.kind==='missing'?`${w.ref} (${t('w_missing')})`:`${w.ref} (${t('w_wrong')})`).join('، ');
}
function spokenErrors(j){
  const bad=(j.words||[]).filter(w=>!w.ok),wr=bad.filter(w=>w.kind!=='missing').map(w=>w.ref),ms=bad.filter(w=>w.kind==='missing').map(w=>w.ref);
  const part=(k,a)=>a.length?t(k)+': '+a.slice(0,4).join('، ')+(a.length>4?'':''):'';
  return [part('say_wrong',wr),part('say_missing',ms)].filter(Boolean).join('. ');
}
async function doVerse(run,s,a,i,total){
  const ref=Q[s-1].a[a-1];
  $('#sessHead').textContent=t('session_head',sName(s),num(a),num(i+1),num(total));
  $('#sessVerse').textContent=ref;showWords(null);
  announce($('#sessHead').textContent);
  let fails=0,nohear=0,done=false,slowed=false,firstTry=false;
  const takeAct=()=>{const x=run.act;run.act=null;return x};
  loop:while(!run.ended){
    $('#sessAttempt').textContent=t('st_attempt',num(Math.min(fails+1,3)));
    setStatus(slowed?t('st_slow'):t('st_listen_reciter'));
    const pr=await playVerse(run,s,a,slowed?settings.slow:1);
    if(run.act){const x=takeAct();if(x==='next')break;if(x==='end')return;continue}
    if(slowed){await coachSay('retest',true)} 
    const r=await userTurn(run,ref);
    if(run.act||r.act){const x=takeAct();if(x==='next')break;if(x==='end')return;continue}
    if(r.cmd){
      if(r.cmd==='next')break;if(r.cmd==='repeat')continue;
      if(r.cmd==='stop'){togglePause();continue}
      continue;
    }
    if(r.nohear){nohear++;await coachSay('nohear',true);if(nohear<3)continue;showWords(null);r.words=[];r.correct=false}
    showWords(r);
    if(r.correct){
      earcon.ok();firstTry=fails===0&&!slowed;done=true;
      await coachSay(Math.random()<0.5?'correct':'correct2',true);
      break;
    }
    earcon.bad();fails++;recordFail(s,a,r.words);
    const bw=r.words&&r.words.length?badWordsText(r):'';
    setStatus(t('st_wrong')+(bw?': '+bw:''),true);
    await coachSay(fails===1?'wrong1':'wrong2',false);
    if(bw){const sp=spokenErrors(r);if(settings.coach==='off')announce(t('st_wrong')+': '+bw);else if(sp)await ttsSay(sp)}
    if(slowed){break} // after the slow round we continue anyway; it stays marked weak
    if(fails>=3){slowed=true;await coachSay('slow',true)}
  }
  if(run.ended)return;
  run.results.push({s,a,firstTry,done});
  recordVerse(s,a,firstTry);
  if(i<total-1)setStatus(t('st_next'),true);
}
async function endSummary(run){
  earcon.done();
  const first=run.results.filter(r=>r.firstTry).length,weak=run.results.filter(r=>!r.firstTry);
  const P=$('#panel-tasmii');
  const last=run.queue[run.queue.length-1];
  const canContinue=last&&run.queue.length&&!!nextPos(last[0],last[1]);
  P.innerHTML=`<div class="row"><button id="sumCancel">${t('sum_cancel')}</button></div><h2 id="sumHead" tabindex="-1">${t('sum_title')}</h2>
  <div class="card"><p>${t('sum_verses',num(run.results.length))}<br>${t('sum_first',num(first))}</p>
  <h3>${t('sum_weak')}</h3>${weak.length?'<ul>'+weak.map(w=>`<li>${esc(sName(w.s))} ${t('verse')} ${num(w.a)}</li>`).join('')+'</ul>':`<p>${t('sum_none')}</p>`}
  <div class="row">${canContinue?`<button class="primary" id="sumCont">${t('continue_next')}</button>`:''}<button id="sumNew">${t('new_session')}</button><button id="sumClose">${t('close')}</button></div></div>`;
  $('#sumNew').onclick=renderTasmiiSetup;
  $('#sumCancel').onclick=()=>{renderTasmiiSetup();const h=$('#h-tasmii');h&&h.focus()};
  $('#sumClose').onclick=()=>{renderTasmiiSetup();const h=$('#panel-tasmii h2,#panel-tasmii h1');h&&(h.tabIndex=-1,h.focus())};
  if(canContinue)$('#sumCont').onclick=()=>{const q=continueQueue(last);if(q&&q.length)startSession(q)};
  $('#sumHead').focus();
  const rv=document.createElement('section');rv.className='card';rv.setAttribute('aria-labelledby','rvq');
  rv.innerHTML=`<h3 id="rvq">${t('review_q')}</h3><div class="row"><button class="primary" id="rvYes">${t('yes')}</button><button id="rvNo">${t('no')}</button></div>`;
  $('#sumHead').after(rv);
  const afterReview=async()=>{
    if(settings.testOffer&&run.results.length){stats.last&&(stats.last.v=run.results.map(r=>[r.s,r.a]));renderTasmiiSetup();const h=$('#h-test');h&&h.focus();await coachSay('goto_test',false)}
    else{renderTasmiiSetup();const h=$('#h-tasmii');h&&h.focus()}
  };
  $('#rvYes').onclick=async()=>{stopAudio();ttsStop();;await replayRun(run);if(!S.run)await afterReview()};
  $('#rvNo').onclick=()=>{stopAudio();ttsStop();;afterReview()};
  await coachSay('done',false);
  if($('#rvq')){await coachSay('review_ask',false)}
}
async function replayRun(src){
  audioCtx();
  const run={id:Date.now(),ended:false,act:null,queue:src.queue.slice(),results:[],replay:true};S.run=run;S.paused=false;
  renderSessionShell();$('#bStopRec').hidden=true;
  await coachSay('review_start',true);
  for(let i=0;i<run.queue.length&&!run.ended;i++){
    const [s,a]=run.queue[i];
    $('#sessHead').textContent=t('session_head',sName(s),num(a),num(i+1),num(run.queue.length));
    $('#sessVerse').textContent=Q[s-1].a[a-1];announce($('#sessHead').textContent);setStatus(t('st_listen_reciter'),true);
    if(i===0)$('#sessHead').focus();
    while(!run.ended){
      const r=await playVerse(run,s,a,1);
      if(run.act){const x=run.act;run.act=null;if(x==='repeat')continue;if(x==='next')break;if(x==='end')break}
      break;
    }
  }
  if(S.run===run){S.run=null;S.paused=false;stopAudio()}
  return !run.ended;
}
async function startTest(queue){
  audioCtx();try{if(window.speechSynthesis){const u=new SpeechSynthesisUtterance(' ');u.volume=0;speechSynthesis.speak(u)}}catch(e){}
  S.paused=false;
  const run={id:Date.now(),ended:false,act:null,queue,results:[],test:true};S.run=run;
  renderSessionShell();$('#bRepeat').hidden=true;$('#bHide').hidden=true;$('#bEnd').textContent=t('test_cancel');
  if(!await initSession(run))return;
  setMediaSession();
  $('#sessHead').textContent=t('test_h');$('#sessHead').focus();
  await coachSay('test_start',true);
  for(let i=0;i<queue.length&&!run.ended;i++){
    const [s,a]=queue[i],ref=Q[s-1].a[a-1],k=key(s,a);
    $('#sessHead').textContent=t('test_verse_head',sName(s),num(a),num(i+1),num(queue.length));
    $('#sessVerse').textContent='';$('#sessWords').innerHTML='';$('#sessAttempt').textContent='';
    announce($('#sessHead').textContent);
    let ok=false,tries=0,skipped=false;
    while(!run.ended&&tries<2){
      tries++;
      const r=await userTurn(run,ref);
      if(run.act||r.act){const x=run.act;run.act=null;if(x==='next'){skipped=true;break}if(x==='end')break;continue}
      if(r.cmd){if(r.cmd==='next'){skipped=true;break}tries--;continue}
      if(r.nohear){if(tries<2){await coachSay('nohear',true);continue}break}
      ok=!!r.correct;
      if(!ok){const bw=r.words&&r.words.length?badWordsText(r):'';earcon.bad();setStatus(t('st_wrong')+(bw?': '+bw:''),true);for(const w of (r.words||[]))if(!w.ok)stats.twords[w.ref]=(stats.twords[w.ref]||0)+1;if(bw){const sp=spokenErrors(r);if(settings.coach==='off')announce(t('st_wrong')+': '+bw);else if(sp)await ttsSay(sp)}}
      else{earcon.ok();setStatus(t('st_correct'),true)}
      break;
    }
    if(run.ended)break;
    const v=stats.tverses[k]||{att:0,fails:0};v.att++;if(!ok)v.fails++;stats.tverses[k]=v;saveStats();
    run.results.push({s,a,ok});
  }
  if(S.run===run){S.run=null;S.paused=false;stopAudio()}
  if(run.ended){renderTasmiiSetup();const h=$('#h-tasmii');h&&h.focus();return}
  await endTest(run);
}
async function endTest(run){
  const n=run.results.length,good=run.results.filter(r=>r.ok).length,need=n<=4?n:Math.ceil(n*0.8),pass=good>=need;
  stats.tests.push({ts:Date.now(),n,ok:good,pass});saveStats();
  const last=run.queue[run.queue.length-1];
  const canContinue=pass&&!!nextPos(last[0],last[1]);
  const wrong=run.results.filter(r=>!r.ok);
  const P=$('#panel-tasmii');
  P.innerHTML=`<h2 id="tsHead" tabindex="-1">${t(pass?'test_res_pass':'test_res_fail')}</h2>
  <div class="card"><p>${t('test_score',num(good),num(n),num(need))}</p>
  ${wrong.length?`<h3>${t('test_wrong_h')}</h3><ul>${wrong.map(w=>`<li>${esc(sName(w.s))} ${t('verse')} ${num(w.a)}</li>`).join('')}</ul>`:''}
  <div class="row">${pass?(canContinue?`<button class="primary" id="tsNext">${t('continue_next')}</button>`:''):`<button class="primary" id="tsRev">${t('test_back_review')}</button><button id="tsNew">${t('new_session')}</button>`}<button id="tsClose">${t('close')}</button></div></div>`;
  const home=()=>{renderTasmiiSetup();const h=$('#h-tasmii');h&&(h.tabIndex=-1,h.focus())};
  $('#tsClose').onclick=home;
  if(pass&&canContinue)$('#tsNext').onclick=()=>{const q=continueQueue(last);if(q&&q.length)startSession(q)};
  if(!pass){$('#tsRev').onclick=()=>startSession(run.queue.map(x=>x.slice()));$('#tsNew').onclick=home}
  $('#tsHead').focus();
  earcon.done();
  await coachSay(pass?'test_pass':'test_fail',false);
}


/* ---------- continuous recitation by hizb parts ---------- */
async function captureLive(seg,{endSilence=7,waitSec=20,maxSec=1800}={}){
  prepRec();await sleep(250);
  let stream;
  try{stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}})}catch(e){return {err:'mic'}}
  const C=window.AudioContext||window.webkitAudioContext;const ctx=new C();if(ctx.state==='suspended')try{await ctx.resume()}catch(e){}
  const src=ctx.createMediaStreamSource(stream),proc=ctx.createScriptProcessor(4096,1,1),mute=ctx.createGain();mute.gain.value=0;
  src.connect(proc);proc.connect(mute);mute.connect(ctx.destination);
  const sr=ctx.sampleRate,ck=makeChunker({endSilence,waitSec,maxSec,done:()=>seg.done()});
  const dg=seg.diag||(seg.diag={sr,sec:0,peak:0,blocks:0,chunks:0});dg.sr=sr;
  return new Promise(res=>{
    let done=false;
    const finish=reason=>{
      if(done)return;done=true;cap=null;
      try{proc.disconnect();src.disconnect();stream.getTracks().forEach(x=>x.stop());ctx.close()}catch(e){}toSpeaker();
      const c=ck.flush();if(c&&c.length>8000)seg.add(c); // keep what was said, also when paused
      if(ck.voiced)seg.voiced=true;
      res({reason,paused:reason==='paused',act:reason==='act'});
    };
    proc.onaudioprocess=e=>{
      if(done)return;
      const d=e.inputBuffer.getChannelData(0);
      let q=0;for(let i=0;i<d.length;i++)q+=d[i]*d[i];const rms=Math.sqrt(q/d.length);
      dg.blocks++;dg.sec+=d.length/sr;if(rms>dg.peak)dg.peak=rms;
      const f=sr===16000?Float32Array.from(d):resample(d,sr);
      const r=ck.push(f,rms);
      if(r.voiced)seg.voiced=true;
      if(r.chunk)seg.add(r.chunk);
      if(r.end)finish(r.end);
    };
    cap={stop:r=>finish(r||'manual')};
    // if the microphone stops delivering sound (call, route change), do not wait forever
    let lastCb=Date.now();const wd=setInterval(()=>{if(done)return clearInterval(wd);if(Date.now()-lastCb>6000)finish('stalled')},1000);
    const prev=proc.onaudioprocess;proc.onaudioprocess=e=>{lastCb=Date.now();prev(e)};
  });
}
function newSeg(ref){
  // Chunks are kept while recording and transcribed afterwards, so the heavy model never competes with the microphone.
  const seg={ref,texts:[],jobs:[],queue:[],pending:0,fail:0,cov:false,voiced:false,diag:null,
    add(chunk){seg.queue.push(chunk);if(seg.diag)seg.diag.chunks++},
    start(){
      while(seg.queue.length){
        const chunk=seg.queue.shift(),i=seg.texts.length;seg.texts.push('');seg.pending++;
        seg.jobs.push(transcribe(chunk).then(r=>{seg.texts[i]=(r&&r.text)||''}).catch(()=>{seg.fail++}).finally(()=>{seg.pending--}));
      }
    },
    done(){return false}
  };
  return seg;
}
async function say(text){
  setStatus(text,true);
  if(S.run&&S.run.mute)return;
  if(settings.coach==='off'){announce(text);return}
  await ttsSay(text);
}
const posName=p=>`${sName(p[0])}، ${t('verse')} ${num(p[1])}`;
// What the reciter says after a part: for each verse with mistakes, the wrong and the missing words.
function hzErrParts(j,ref){
  const by=new Map();
  (j.words||[]).forEach((w,i)=>{if(w&&!w.ok&&ref.verseOf[i]){const k=ref.verseOf[i].join(':');if(!by.has(k))by.set(k,{v:ref.verseOf[i],wr:[],ms:[]});(w.kind==='missing'?by.get(k).ms:by.get(k).wr).push(w.ref)}});
  const list=[...by.values()],out=[];
  for(const e of list){
    const parts=[];
    if(e.wr.length)parts.push(t('say_wrong')+': '+e.wr.join('، '));
    if(e.ms.length)parts.push(t('say_missing')+': '+e.ms.join('، '));
    out.push(posName(e.v)+'. '+parts.join('. '));
  }
  return out;
}
async function recordSegment(run,seg){
  setStatus(t('hz_turn'));earcon.listen();await sleep(250);
  $('#bStopRec').hidden=false;
  let out='done';
  for(;;){
    await gate(run);if(run.ended){out='end';break}
    const c=await captureLive(seg);
    if(run.ended){out='end';break}
    if(c.err==='mic'){announce(t('st_mic_denied'),true);setStatus(t('st_mic_denied'),true);S.paused=true;$('#bPause').textContent=t('b_resume');continue}
    if(c.paused)continue;
    if(c.act){const x=run.act;run.act=null;if(x==='end'){run.ended=true;out='end';break}continue}
    break;
  }
  $('#bStopRec').hidden=true;
  if(out==='end'){if(seg.voiced){setStatus(t('st_judging'));seg.start();await Promise.all(seg.jobs)}return out}
  if(!seg.voiced)return 'nospeech';
  setStatus(t('st_judging'));
  seg.start();await Promise.all(seg.jobs);
  return 'done';
}
function hzStats(j,ref,li){
  const ws=j.words||[],lim=li==null?ws.length-1:li;let ok=0,wr=0,ms=0;
  for(let i=0;i<=lim&&i<ws.length;i++){const w=ws[i];if(!w)continue;if(w.ok)ok++;else if(w.kind==='missing')ms++;else wr++}
  const tot=ref.words.length,read=Math.min(tot,lim+1);
  return {tot,read,rest:Math.max(0,tot-read),ok,wr,ms,pct:read?Math.round(100*ok/read):0};
}
async function startHizb(s0,a0,k){
  if(S.run&&S.run.hz&&!S.run.ended)return;
  audioCtx();try{if(window.speechSynthesis){const u=new SpeechSynthesisUtterance(' ');u.volume=0;speechSynthesis.speak(u)}}catch(e){}
  S.paused=false;
  const run={id:Date.now(),ended:false,act:null,queue:[],results:[],hz:true,segs:[]};S.run=run;
  renderSessionShell();
  for(const id of ['bRepeat','bNext','bHide']){const b=$('#'+id);if(b)b.hidden=true}
  $('#bEnd').textContent=t('hz_b_end');$('#bStopRec').textContent=t('hz_b_done');
  if(!await initSession(run))return;
  setMediaSession();
  $('#sessHead').focus();
  let pos=[s0,Math.min(Math.max(1,a0),Q[s0-1].a.length)],idx=0,retries=0;
  while(!run.ended&&pos){
    const queue=buildQueue(pos[0],pos[1],'h'+k);if(!queue.length)break;
    const first=queue[0],last=queue[queue.length-1];
    idx++;
    $('#sessHead').textContent=t('hz_head',t('len_h'+k),num(idx),posName(first),posName(last));
    $('#sessVerse').textContent='';$('#sessWords').innerHTML='';$('#sessAttempt').textContent='';
    announce($('#sessHead').textContent);
    const ref=buildSegRef(Q,queue),seg=newSeg(ref);
    if(idx===1)await say(t('hz_start'));
    if(run.ended)break;
    const r=await recordSegment(run,seg);
    const cancelled=run.ended||r==='end';
    if(cancelled&&!(seg.voiced&&seg.texts.join('').trim()))break;
    if(r==='nospeech'&&!cancelled){
      if(run.segs.length||retries>=1)break; // finished earlier, or nothing said twice
      retries++;idx--;await say(t('st_nohear'));continue;
    }
    if(seg.fail&&!seg.texts.join('').trim()&&!cancelled){announce(t('err_generic'),true);idx--;continue}
    await sleep(0); // let the screen breathe before the long comparison
    const j=judge(ref.text,seg.texts.join(' '),settings.strict);
    const partial=cancelled||j.score<0.5||(!seg.cov&&j.score<0.9); // cancelled, or stopped before the end of the part
    const ok=!partial&&segPass(j,settings.strict),bv=badVerses(j,ref.verseOf);
    for(const w of (j.words||[]))if(w&&!w.ok)stats.twords[w.ref]=(stats.twords[w.ref]||0)+1;
    let li=-1;if(partial){let bs=0,cs=0;(j.words||[]).forEach((w,i)=>{cs+=(w&&w.ok)?1:-0.3;if(cs>bs){bs=cs;li=i}});if(li>=0){const vk=ref.verseOf[li]&&ref.verseOf[li].join(':');(j.words||[]).forEach((w,i)=>{if(i>li&&ref.verseOf[i]&&ref.verseOf[i].join(':')===vk)li=i})}}
    const st=hzStats(j,ref,partial?li:null);
    run.segs.push({idx,k,first,last,ok,partial,bad:j.bad,verses:bv,st});
    run.diag=Object.assign({},seg.diag,{chars:seg.texts.join(' ').length,fail:seg.fail,lens:seg.texts.map(x=>x.length).join('+'),heard:(j.heardWords||[]).slice(0,30).join(' '),refhead:(j.refWords||[]).slice(0,8).join(' '),nh:(j.heardWords||[]).length});
    run.results.push(...queue.map(x=>({s:x[0],a:x[1],ok})));
    const nx=partial?null:nextPos(last[0],last[1]);
    const np=partial?first:nx;
    if(np){settings.surah=np[0];settings.from=np[1];saveSettings()}
    if(partial){
      earcon.bad();
      if(!seg.texts.join('').trim()){await say(t('hz_nohear2'));break}
      if(!st.ok){await say(t('hz_nomatch',(j.heardWords||[]).slice(0,8).join(' '),(j.refWords||[]).slice(0,6).join(' ')));break}
      await say(t(cancelled?'hz_cancel':'hz_partial'));
      const jw={words:(j.words||[]).map((w,i)=>i<=li?w:null)},pp=hzErrParts(jw,ref);
      if(li>=0&&ref.verseOf[li])await say(t('hz_stopped',posName(ref.verseOf[li])));
      await say(t('hz_stats_part',num(st.read),num(st.tot),num(st.rest),num(st.ok),num(st.wr),num(st.ms),num(st.pct)));
      if(!pp.length)await say(t('hz_part_ok'));
      else for(const p of pp){await say(p)}
      break}
    const parts=hzErrParts(j,ref);
    const stT=t('hz_stats',num(st.tot),num(st.ok),num(st.wr),num(st.ms),num(st.pct));
    if(ok){earcon.ok();$('#sessAttempt').textContent=t('hz_seg_ok')+' '+stT;await say(t('hz_seg_ok'));await say(stT)}
    else{
      earcon.bad();$('#sessAttempt').textContent=t('hz_seg_bad',num(j.bad),parts.join('. '));
      await say(stT);
      for(const p of parts){if(run.ended)break;await say(p)} // one short sentence at a time so none is cut off
    }
    if(run.ended)break;
    if(!nx){await say(t('hz_end_quran'));break}
    pos=nx;
    await say(t('hz_continue'));
  }
  const ended=run.ended;
  if(S.run===run){S.run=null;S.paused=false;stopAudio();ttsStop();}
  if(run.segs.length){stats.sessions.push({ts:Date.now(),n:run.results.length});saveStats();hzSummary(run);return}
  renderTasmiiSetup();const h=$('#h-tasmii');h&&(h.tabIndex=-1,h.focus());
}
function hzSummary(run){
  earcon.done();
  const P=$('#panel-tasmii'),n=run.segs.length,good=run.segs.filter(x=>x.ok).length;
  const lastSeg=run.segs[n-1],more=lastSeg.partial||!!nextPos(lastSeg.last[0],lastSeg.last[1]);
  P.innerHTML=`<h2 id="hzHead" tabindex="-1">${t('hz_sum_title')}</h2>
  <div class="card"><p>${t('hz_sum',num(n),num(good))}</p>
  <ul>${run.segs.map(x=>`<li>${t('len_h'+x.k)} ${num(x.idx)}: ${esc(posName(x.first))} - ${esc(posName(x.last))}. ${x.partial?t('hz_sum_partial'):x.ok?t('hz_sum_ok'):t('hz_sum_err',num(x.bad))+(x.verses.length?' ('+esc(x.verses.slice(0,6).map(posName).join('، '))+')':'')}. ${esc(x.partial?t('hz_stats_part',num(x.st.read),num(x.st.tot),num(x.st.rest),num(x.st.ok),num(x.st.wr),num(x.st.ms),num(x.st.pct)):t('hz_stats',num(x.st.tot),num(x.st.ok),num(x.st.wr),num(x.st.ms),num(x.st.pct)))}</li>`).join('')}</ul>
  ${run.diag&&run.diag.heard!=null?`<p class="small">${t('hz_diag2',num(run.diag.nh||0),esc(run.diag.heard||''),esc(run.diag.refhead||''),esc(run.diag.lens||''))}</p>`:''}
  ${run.diag?`<p class="small">${t('hz_diag',num(Math.round(run.diag.sec||0)),num(Math.round((run.diag.peak||0)*100)),num(run.diag.chunks||0),num(run.diag.chars||0),num(run.diag.sr||0))}</p>`:''}
  <div class="row">${more?`<button class="primary" id="hzCont">${t('hz_cont')}</button>`:''}<button id="hzClose">${t('close')}</button></div></div>`;
  const home=()=>{renderTasmiiSetup();const h=$('#h-tasmii');h&&(h.tabIndex=-1,h.focus())};
  $('#hzClose').onclick=home;
  if(more)$('#hzCont').onclick=()=>startHizb(settings.surah,settings.from,run.segs[n-1].k);
  $('#hzHead').focus();
}

/* ---------- Quran tab ---------- */
function renderQuran(){
  const P=$('#panel-quran');
  const s=settings.qSurah,n=Q[s-1].a.length,d=settings.display;
  P.innerHTML=`
  <h2 id="h-quran" tabindex="-1">${t('tab_quran')}</h2>
  <div class="card">
   <label for="qSurah">${t('surah')}</label><select id="qSurah">${surahOptions(s)}</select>
   <label for="qRec">${t('reciter')}</label><select id="qRec">${reciterOptions(settings.reciter)}</select>
   <label for="qDisp">${t('q_display')}</label><select id="qDisp"><option value="both"${d==='both'?' selected':''}>${t('d_both')}</option><option value="text"${d==='text'?' selected':''}>${t('d_text')}</option><option value="audio"${d==='audio'?' selected':''}>${t('d_audio')}</option></select>
   <div id="qAudioCtl" ${d==='text'?'hidden':''}>
    <label for="qSpeed">${t('q_speed')}</label><select id="qSpeed">${[0.5,0.75,1,1.25,1.5].map(x=>`<option value="${x}"${x===settings.speed?' selected':''}>${num(x)}×</option>`).join('')}</select>
    <label for="qRep">${t('q_repeat')}</label><select id="qRep">${[1,2,3,5,10].map(x=>`<option value="${x}"${x===settings.repeat?' selected':''}>${x===1?t('q_once'):t('q_times',num(x))}</option>`).join('')}</select>
    <div class="row"><button class="primary" id="qPlay">${t('q_play_surah')}</button><button id="qPause" hidden>${t('q_pause')}</button></div>
    <div class="row"><button id="qPrev">${t('q_prev')}</button><button id="qNext">${t('q_next')}</button></div>
    <div class="row"><button id="qDl">${t('q_dl')}</button><button id="qDlRm" class="danger">${t('q_dl_rm')}</button></div>
    <div id="qDlState" class="small"></div>
    <div class="meter" aria-hidden="true"><i id="qMeter"></i></div>
   </div>
   <div id="qNow" class="status"></div>
  </div>
  <h3>${t('q_verses')}</h3>
  <ol class="verses" id="qList" ${d==='audio'?'hidden':''} lang="ar" dir="rtl">${Q[s-1].a.map((v,i)=>`<li><button data-v="${i+1}" aria-label="${t('verse')} ${num(i+1)}: ${esc(v)}"${d==='text'?' disabled':''}><span class="num" aria-hidden="true">${num(i+1)}</span> ${esc(v)}</button></li>`).join('')}</ol>`;
  $('#qSurah').onchange=e=>{qStop();settings.qSurah=+e.target.value;saveSettings();renderQuran()};
  $('#qRec').onchange=e=>{qStop();settings.reciter=e.target.value;saveSettings();updateDlState()};
  $('#qDisp').onchange=e=>{settings.display=e.target.value;saveSettings();if(e.target.value==='text')qStop();renderQuran()};
  $('#qSpeed').onchange=e=>{settings.speed=+e.target.value;saveSettings();if(pending){A.playbackRate=settings.speed;A.defaultPlaybackRate=settings.speed}};
  $('#qRep').onchange=e=>{settings.repeat=+e.target.value;saveSettings()};
  $('#qPlay').onclick=()=>qPlay(0);
  $('#qPause').onclick=qTogglePause;
  $('#qPrev').onclick=()=>qJumpTo(-1);
  $('#qNext').onclick=()=>qJumpTo(1);
  $('#qDl').onclick=qDownload;
  $('#qDlRm').onclick=qRemove;
  $('#qList').onclick=e=>{const b=e.target.closest('button[data-v]');if(b&&d!=='text')qPlay(+b.dataset.v-1)};
  if(d!=='text')updateDlState();
}
let qrun=null,qdl=null;
function qUi(){
  dlUi();
  const p=$('#qPause'),pl=$('#qPlay');if(!p)return;
  const active=!!qrun&&!qrun.ended;p.hidden=!active;
  p.textContent=qrun&&qrun.paused?t('q_resume'):t('q_pause');
}
function qStop(){if(qrun){qrun.ended=true}stopAudio();qrun=null;qUi();if(onInterrupt===qInterrupt)onInterrupt=defaultInterrupt}
const defaultInterrupt=onInterrupt;
function qInterrupt(){if(qrun&&!qrun.paused)qTogglePause()}
function qTogglePause(){
  if(!qrun)return;
  if(!qrun.paused){qrun.paused=true;userPaused=true;try{A.pause()}catch(e){}userPaused=false}
  else{qrun.paused=false;if(pending&&A.paused)A.play().catch(()=>{})}
  qUi();announce(qrun.paused?t('q_pause'):t('q_resume'));
}
let qCur=0;
function qMark(i){
  qCur=i;dlMark(i);
  document.querySelectorAll('#qList button[aria-current]').forEach(b=>b.removeAttribute('aria-current'));
  const b=$(`#qList button[data-v="${i+1}"]`);if(b){b.setAttribute('aria-current','true');b.scrollIntoView({block:'center'})}
  const nw=$('#qNow');if(nw)nw.textContent=t('q_now',num(i+1));
  const m=$('#qMeter');if(m)m.style.width=(100*(i+1)/Q[settings.qSurah-1].a.length)+'%';
  if('mediaSession' in navigator)navigator.mediaSession.metadata=new MediaMetadata({title:`${sName(settings.qSurah)} - ${i+1}`,artist:'حافظ'});
}
async function qPlay(start){
  audioCtx();
  qStop();stopSessionAudio();
  const run={ended:false,paused:false,jump:null};qrun=run;onInterrupt=qInterrupt;
  const s=settings.qSurah,n=Q[s-1].a.length;
  setMediaSession();qUi();
  let i=start;
  while(i<n&&!run.ended){
    qMark(i);
    let aborted=false;
    for(let r=0;r<settings.repeat&&!run.ended;r++){
      const src=await srcFor(audioUrl(settings.reciter,s,i+1));
      const res=await playSrc(src,settings.speed,rvolNow());
      if(run.ended)return;
      if(res==='error'&&!navigator.onLine){announce(t('q_offline'),true);qStop();return}
      if(res==='aborted'){if(run.jump!==null){aborted=true;break}if(run.paused){/* aborted by pause path? */}}
    }
    if(run.ended)return;
    if(run.jump!==null){i=Math.max(0,Math.min(n-1,i+run.jump));run.jump=null;continue}
    i++;
  }
  if(!run.ended){qStop();announce(t('q_ended'));const nw=$('#qNow');if(nw)nw.textContent=t('q_ended')}
}
function qJumpTo(d){
  if(!qrun){qPlay(0);return}
  qrun.jump=d;qrun.paused=false;qUi();stopAudio();
}
function stopSessionAudio(){if(S.run){const r=S.run;r.ended=true;if(r.initializing){endStartingSession(r);return}S.run=null;S.paused=false;S.waiters.splice(0).forEach(f=>f())}}
async function cachedCount(s){
  const c=await caches.open(AUDIO_CACHE);let k=0;
  for(let a=1;a<=Q[s-1].a.length;a++)if(await c.match(audioUrl(settings.reciter,s,a)))k++;
  return k;
}
async function updateDlState(){
  const n=$('#qDlState');if(!n)return;
  try{const s=settings.qSurah,k=await cachedCount(s);n.textContent=t('q_dl_state',num(k),num(Q[s-1].a.length))}catch(e){}
}
async function qDownload(){
  if(qdl)return;qdl={};
  const s=settings.qSurah,n=Q[s-1].a.length,rec=settings.reciter;
  const c=await caches.open(AUDIO_CACHE);let done=0,idx=1,lastSaid=-1,fail=0;
  const say=()=>{const st=$('#qDlState');if(st)st.textContent=t('q_dl_prog',num(done),num(n));const p=Math.floor(100*done/n);if(p>=lastSaid+20){lastSaid=p-p%20;announce(t('q_dl_prog',num(done),num(n)))}};
  const worker=async()=>{
    while(idx<=n){const a=idx++;const url=audioUrl(rec,s,a);
      try{if(!(await c.match(url))){const r=await fetch(url,{mode:'cors'});if(r.ok)await c.put(url,r);else fail++}}catch(e){fail++}
      done++;say()}
  };
  try{if(navigator.storage&&navigator.storage.persist)navigator.storage.persist()}catch(e){}
  await Promise.all([worker(),worker(),worker()]);
  qdl=null;
  if(fail){announce(t('q_offline'),true)}else announce(t('q_dl_done'));
  updateDlState();if(S.tab==='downloads')renderDownloads();
}
async function qRemove(){
  const s=settings.qSurah,c=await caches.open(AUDIO_CACHE);
  for(let a=1;a<=Q[s-1].a.length;a++)await c.delete(audioUrl(settings.reciter,s,a));
  announce(t('q_dl_rm_done'));updateDlState();if(S.tab==='downloads')renderDownloads();
}

/* ---------- Downloads tab ---------- */
function dlUi(){
  const p=$('#dlPlay');if(!p)return;
  const active=!!qrun&&!qrun.ended;
  p.textContent=active&&!qrun.paused?t('q_pause'):t('dl_play');
  p.setAttribute('aria-label',p.textContent);
}
function dlMark(i){
  const big=$('#dlBig');if(!big)return;
  const s=settings.qSurah,n=Q[s-1].a.length;
  big.textContent=num(i+1);
  const info=$('#dlInfo');if(info)info.textContent=t('dl_verse',num(i+1),num(n));
  const vt=$('#dlText');if(vt)vt.textContent=Q[s-1].a[i];
  const pg=$('#dlPage');if(pg){const p=PAGES&&PAGES[s-1]&&PAGES[s-1][i];pg.textContent=p?t('dl_page',num(p),num(604)):''}
  document.querySelectorAll('#dlGrid button[aria-current]').forEach(b=>b.removeAttribute('aria-current'));
  const b=$(`#dlGrid button[data-v="${i+1}"]`);if(b){b.setAttribute('aria-current','true');b.scrollIntoView({block:'nearest'})}
  if('mediaSession' in navigator)try{navigator.mediaSession.metadata=new MediaMetadata({title:`${sName(s)} - ${i+1}`,artist:'حافظ'})}catch(e){}
}
async function downloadedList(){
  const c=await caches.open(AUDIO_CACHE),ks=await c.keys(),by={};
  for(const r of ks){const m=/\/data\/([^/]+)\/(\d{3})(\d{3})\.mp3$/.exec(r.url);if(!m)continue;const k=m[1]+'|'+(+m[2]);by[k]=(by[k]||0)+1}
  const out=[];
  for(const k of Object.keys(by)){const [rec,s]=k.split('|'),sn=+s;if(!Q||!Q[sn-1])continue;out.push({rec,s:sn,n:by[k],tot:Q[sn-1].a.length})}
  out.sort((a,b)=>a.s-b.s||a.rec.localeCompare(b.rec));
  return out;
}
async function renderDownloads(){
  const P=$('#panel-downloads');if(!P)return;
  let list=[];try{list=await downloadedList()}catch(e){}
  const rn=id=>{const r=RECITERS.find(x=>x[0]===id);return r?(lang()==='ar'?r[1]:r[2]):id};
  const recs=[...new Set(list.map(x=>x.rec))];
  if(S.dlRec&&!recs.includes(S.dlRec)){S.dlRec=null;S.dlPlay=null}
  const focus=id=>{const h=$(id);h&&h.focus()};
  if(S.dlPlay&&S.dlRec){
    const s=S.dlPlay,n=Q[s-1].a.length,show=settings.dlShow!==false;
    P.innerHTML=`<div class="row"><button id="dlBack">${t('dl_back_s')}</button></div>
    <h2 id="h-downloads" tabindex="-1" class="dl-title">${esc(rn(S.dlRec))}، ${esc(sName(s))}</h2>
    <div class="row"><button id="dlShow">${show?t('dl_hide'):t('dl_show')}</button></div>
    <div class="card dl-stage">
     <div id="dlBig" class="dl-big" aria-hidden="true"></div>
     <div id="dlInfo" class="dl-info" role="status" aria-live="polite" aria-atomic="true"></div>
     <div id="dlText" class="dl-text" lang="ar" dir="rtl" aria-live="polite" aria-atomic="true" ${show?'':'hidden'}></div>
     <div id="dlGrid" class="dl-grid" role="group" aria-label="${t('verses_nums')}" dir="rtl">${Array.from({length:n},(_,i)=>`<button data-v="${i+1}" aria-label="${t('verse')} ${num(i+1)}"><span aria-hidden="true">${num(i+1)}</span></button>`).join('')}</div>
     <div id="dlPage" class="dl-page"></div>
    </div>
    <div class="dl-bar"><div class="dl-ctl" dir="ltr"><button id="dlRew">${t('dl_rewind')}</button><button id="dlPlay" class="primary">${t('dl_play')}</button><button id="dlFwd">${t('dl_forward')}</button></div>
    <div class="dl-vol"><label for="dlVol">${t('s_rvol')}</label><input type="range" id="dlVol" min="10" max="100" step="10" value="${settings.rvol}" aria-valuetext="${num(settings.rvol)}٪"></div></div>`;
    $('#dlBack').onclick=()=>{qStop();S.dlPlay=null;renderDownloads().then(()=>focus('#dlRecH'))};
    $('#dlShow').onclick=()=>{settings.dlShow=settings.dlShow===false;saveSettings();const sh=settings.dlShow!==false;$('#dlText').hidden=!sh;const b=$('#dlShow');b.textContent=sh?t('dl_hide'):t('dl_show')};
    $('#dlRew').onclick=()=>{if(qrun&&!qrun.ended)qJumpTo(-1);else qPlay(Math.max(0,qCur-1))};
    $('#dlFwd').onclick=()=>{if(qrun&&!qrun.ended)qJumpTo(1);else qPlay(Math.min(n-1,qCur+1))};
    $('#dlPlay').onclick=()=>{if(qrun&&!qrun.ended)qTogglePause();else qPlay(qCur)};
    syncTabsA11y();
    $('#dlGrid').onclick=e=>{const b=e.target.closest('button[data-v]');if(b)qPlay(+b.dataset.v-1)};
    $('#dlVol').oninput=e=>{settings.rvol=+e.target.value;e.target.setAttribute('aria-valuetext',num(settings.rvol)+'%');saveSettings();setGain(rvolNow())};
    dlMark(Math.min(qCur,n-1));dlUi();
    return;
  }
  let body;
  if(!list.length)body=`<p>${t('dl_none')}</p>`;
  else if(!S.dlRec)body=`<ul class="dl-list">${recs.map(r=>{const k=list.filter(x=>x.rec===r).length;return `<li><button data-rec="${esc(r)}">${esc(t('dl_rec_item',rn(r),num(k)))}</button></li>`}).join('')}</ul>`;
  else{
    const items=list.filter(x=>x.rec===S.dlRec);
    body=`<div class="row"><button id="dlBack">${t('dl_back')}</button></div><h3 id="dlRecH" tabindex="-1">${esc(rn(S.dlRec))}</h3>
    <ol class="dl-list" lang="ar" dir="rtl">${items.map(x=>`<li><button data-s="${x.s}">${esc(t('dl_sitem',num(x.s),sName(x.s)))}</button></li>`).join('')}</ol>`;
  }
  P.innerHTML=`<h2 id="h-downloads" tabindex="-1">${t('tab_dl')}</h2>`+body;
  syncTabsA11y();
  const bk=$('#dlBack');if(bk)bk.onclick=()=>{S.dlRec=null;renderDownloads().then(()=>focus('#h-downloads'))};
  P.querySelectorAll('button[data-rec]').forEach(b=>b.onclick=()=>{S.dlRec=b.dataset.rec;renderDownloads().then(()=>focus('#dlRecH'))});
  P.querySelectorAll('button[data-s]').forEach(b=>b.onclick=()=>{
    const x=+b.dataset.s;qStop();settings.reciter=S.dlRec;settings.qSurah=x;saveSettings();S.dlPlay=x;qCur=0;
    renderDownloads().then(()=>{focus('#h-downloads');qPlay(0)});
  });
}

/* ---------- lock-screen / headset controls ---------- */
function setMediaSession(){
  if(!('mediaSession' in navigator))return;
  const ms=navigator.mediaSession;
  try{
    ms.setActionHandler('play',()=>{if(S.run&&S.paused)togglePause();else if(qrun&&qrun.paused)qTogglePause()});
    ms.setActionHandler('pause',()=>{if(S.run&&!S.paused)togglePause();else if(qrun&&!qrun.paused)qTogglePause()});
    ms.setActionHandler('nexttrack',()=>{if(S.run)act('next');else qJumpTo(1)});
    ms.setActionHandler('previoustrack',()=>{if(S.run)act('repeat');else qJumpTo(-1)});
  }catch(e){}
}

/* ---------- settings tab ---------- */
function renderAbout(P){
  const li=a=>a.map(x=>`<p>${esc(x)}</p>`).join('');
  P.innerHTML=`
  <div class="row"><button id="abBack">${t('about_back')}</button></div>
  <h2 id="h-about" tabindex="-1">${t('about_title')}</h2>
  <section class="card" aria-labelledby="ab1"><h3 id="ab1">${t('about_app_h')}</h3>${li(t('about_app'))}</section>
  <section class="card" aria-labelledby="ab2"><h3 id="ab2">${t('about_dev_h')}</h3><p>${t('about_dev_label')}: <strong>${esc(t('about_dev_name'))}</strong></p></section>
  <section class="card" aria-labelledby="ab3"><h3 id="ab3">${t('about_contact_h')}</h3>
   <p><a href="https://github.com/MohammadAliKamal" target="_blank" rel="noopener">${t('about_github')}: github.com/MohammadAliKamal</a></p>
   <p><a href="mailto:dr.mohammad.ali.kamal@gmail.com">${t('about_email')}: dr.mohammad.ali.kamal@gmail.com</a></p>
   <p><a href="https://t.me/Dr_Mohammad_Kamal" target="_blank" rel="noopener">${t('about_telegram')}: t.me/Dr_Mohammad_Kamal</a></p></section>
  <section class="card" aria-labelledby="ab4"><h3 id="ab4">${t('about_priv_h')}</h3><p>${t('about_priv')}</p>
   <p><a href="https://mohammadalikamal.github.io/hafiz/privacy.html" target="_blank" rel="noopener">${t('about_priv_link')}</a></p></section>
  <section class="card" aria-labelledby="ab5"><h3 id="ab5">${t('about_src_h')}</h3><p>${t('about_src')}</p>
   <p><a href="https://everyayah.com" target="_blank" rel="noopener">${t('about_src_link')}</a></p>
   <p><a href="https://creativecommons.org/licenses/by-nc/2.5/ca/" target="_blank" rel="noopener">${t('about_src_license')}</a></p></section>
`;
  const back=()=>{S.about=false;renderSettings();const h=$('#h-settings');h&&h.focus()};
  $('#abBack').onclick=back;
}
function renderSettings(){
  const P=$('#panel-settings');
  const voices=coachVoices.map(v=>`<option value="${v.id}"${settings.coach===v.id?' selected':''}>${esc(lang()==='ar'?v.ar:v.en)}</option>`).join('');
  const dv=((window.speechSynthesis&&speechSynthesis.getVoices())||[]).filter(v=>v.lang&&v.lang.toLowerCase().startsWith(lang()==='ar'?'ar':'en'));
  const verses=Object.entries(stats.verses);
  const att=verses.reduce((n,[k,v])=>n+v.att,0),fails=verses.reduce((n,[k,v])=>n+v.fails,0);
  const topWords=Object.entries(stats.words).sort((a,b)=>b[1]-a[1]).slice(0,8);
  const weak=verses.filter(([k,v])=>v.fails>0).sort((a,b)=>b[1].fails-a[1].fails).slice(0,8);
  if(S.about){renderAbout(P);syncTabsA11y();return}
  const disc=(k,title,inner,tag='h3')=>`<${tag} class="dh"><button type="button" class="disc" id="d-${k}" data-k="${k}" aria-expanded="${S.open[k]?'true':'false'}" aria-controls="p-${k}">${title}</button></${tag}><div id="p-${k}" role="group" aria-labelledby="d-${k}"${S.open[k]?'':' hidden'}>${inner}</div>`;
  const tvs=Object.entries(stats.tverses),tfails=tvs.reduce((n,[k,v])=>n+v.fails,0);
  const tw=Object.entries(stats.twords).sort((a,b)=>b[1]-a[1]).slice(0,8);
  const tweak=tvs.filter(([k,v])=>v.fails>0).sort((a,b)=>b[1].fails-a[1].fails).slice(0,8);
  const passed=stats.tests.filter(x=>x.pass).length;
  const recStats=`${verses.length?`<p>${t('s_stats_total',num(verses.length),num(fails))}</p>
   ${topWords.length?`<h4>${t('s_stats_words')}</h4><ul lang="ar">${topWords.map(([w,n])=>`<li>${t('s_stats_word_row',esc(w),num(n))}</li>`).join('')}</ul>`:''}
   ${weak.length?`<h4>${t('s_stats_verses')}</h4><ul>${weak.map(([k,v])=>{const [s,a]=k.split(':').map(Number);return `<li>${t('s_stats_verse_row',esc(sName(s)),num(a),num(v.fails))}</li>`}).join('')}</ul>`:''}`:`<p>${t('s_stats_none')}</p>`}`;
  const tstStats=stats.tests.length?`<p>${t('s_tstats_total',num(stats.tests.length),num(passed),num(tfails))}</p>
   ${tw.length?`<h4>${t('s_stats_words')}</h4><ul lang="ar">${tw.map(([w,n])=>`<li>${t('s_stats_word_row',esc(w),num(n))}</li>`).join('')}</ul>`:''}
   ${tweak.length?`<h4>${t('s_stats_verses')}</h4><ul>${tweak.map(([k,v])=>{const [s,a]=k.split(':').map(Number);return `<li>${t('s_stats_verse_row',esc(sName(s)),num(a),num(v.fails))}</li>`}).join('')}</ul>`:''}`:`<p>${t('s_stats_none')}</p>`;
  const lvl=['lenient','normal','strict'].includes(settings.strict)?settings.strict:'normal';
  P.innerHTML=`
  <h2 id="h-settings" tabindex="-1">${t('tab_settings')}</h2>
  <div class="card">
   <label for="sRec">${t('s_reciter')}</label><select id="sRec">${reciterOptions(settings.reciter)}</select>
  </div>
  <div class="card">
   <label for="sStrict">${t('s_strict')}</label><select id="sStrict" aria-describedby="sStrictNote">${['lenient','normal','strict'].map(x=>`<option value="${x}"${settings.strict===x?' selected':''}>${t('s_strict_'+x)}</option>`).join('')}</select>
   <p id="sStrictNote">${t('s_lv_'+lvl)}</p>
   <p class="small">${t('s_lv_warn')}</p>
  </div>
  <div class="card">
   <label for="sTestOpt">${t('s_testbtn')}</label><select id="sTestOpt"><option value="1"${settings.testOffer?' selected':''}>${t('s_on')}</option><option value="0"${settings.testOffer?'':' selected'}>${t('s_off')}</option></select>
   <p class="small">${t('s_testbtn_note')}</p>
  </div>
  <div class="card">${disc('gen',t('s_general'),`
   <label for="sSlow">${t('s_slow')}</label><select id="sSlow">${[0.4,0.5,0.6,0.7,0.8].map(x=>`<option value="${x}"${x===settings.slow?' selected':''}>${num(x)}×</option>`).join('')}</select>
   <label for="sSil">${t('s_silence')}</label><select id="sSil">${[1,1.5,2,3,4].map(x=>`<option value="${x}"${x===settings.silence?' selected':''}>${num(x)}</option>`).join('')}</select>
   <h4>${t('s_engine')}</h4><p class="small">${t('s_engine_note')}</p>
   <div class="row"><button id="sEngine">${t('s_engine_dl')}</button></div><div id="sEngSt" class="small" role="status"></div>`)}</div>
  <div class="card">${disc('fx',t('s_effects'),`
   <label for="sCoach">${t('s_coach')}</label><select id="sCoach">${voices}<option value="device"${settings.coach==='device'?' selected':''}>${t('s_coach_device')}</option><option value="off"${settings.coach==='off'?' selected':''}>${t('s_coach_off')}</option></select>
   ${dv.length>1?`<label for="sDev">${t('s_coach_device')}</label><select id="sDev">${dv.map(v=>`<option value="${esc(v.name)}"${settings.deviceVoice===v.name?' selected':''}>${esc(v.name)}</option>`).join('')}</select>`:''}
   <h4>${t('s_smart_h')}</h4>
   <label for="sVRate">${t('s_vrate')}</label><input type="range" id="sVRate" min="0.5" max="1.6" step="0.1" value="${settings.vrate}" aria-valuetext="${num(settings.vrate)}×">
   <label for="sVVol">${t('s_vvol')}</label><input type="range" id="sVVol" min="10" max="100" step="10" value="${settings.vvol}" aria-valuetext="${num(settings.vvol)}٪">
   <h4>${t('s_rec_h')}</h4>
   <label for="sRSpeed">${t('s_rspeed')}</label><input type="range" id="sRSpeed" min="0.5" max="1.5" step="0.25" value="${settings.speed}" aria-valuetext="${num(settings.speed)}×">
   <label for="sRVol">${t('s_rvol')}</label><input type="range" id="sRVol" min="10" max="100" step="10" value="${settings.rvol}" aria-valuetext="${num(settings.rvol)}٪">
   <div class="row"><button id="sRTest">${t('s_rtest')}</button></div>
   <div class="row"><button id="sTest">${t('s_coach_test')}</button></div>
   <label for="sCtl">${t('s_control')}</label><select id="sCtl"><option value="touch"${settings.control==='touch'?' selected':''}>${t('s_ctl_touch')}</option><option value="voice"${settings.control==='voice'?' selected':''}>${t('s_ctl_voice')}</option></select>
   <div class="small">${t('s_ctl_note')}</div>
   <label for="sSnd">${t('s_sounds')}</label><select id="sSnd"><option value="1"${settings.sounds?' selected':''}>${t('s_on')}</option><option value="0"${settings.sounds?'':' selected'}>${t('s_off')}</option></select>
   <label for="sBtn">${t('s_btn')}</label><select id="sBtn"><option value="none"${settings.btn==='none'?' selected':''}>${t('s_btn_none')}</option>${Object.keys(BTN).map(k=>`<option value="${k}"${settings.btn===k?' selected':''}>${t('s_btn_'+k)}</option>`).join('')}</select>
   <label for="sVol">${t('s_vol')}</label><input type="range" id="sVol" min="0" max="100" step="5" value="${settings.vol}" aria-valuetext="${num(settings.vol)}٪">`)}</div>
  <div class="card">
   <label for="sLang">${t('s_lang')}</label><select id="sLang"><option value="auto"${settings.lang==='auto'?' selected':''}>${t('s_lang_auto')}</option><option value="ar"${settings.lang==='ar'?' selected':''}>العربية</option><option value="en"${settings.lang==='en'?' selected':''}>English</option></select>
  </div>
  <div class="card">${disc('st',t('s_stats'),`
   ${disc('str',t('s_stats_rec'),recStats,'h4')}
   ${disc('stt',t('s_stats_test'),tstStats,'h4')}
   <div class="row"><button class="danger" id="sReset">${t('s_stats_reset')}</button></div>`)}</div>
  <div class="card"><div class="row"><button id="sAbout">${t('about_btn')}</button></div></div>
  <p class="small">${t('s_version')} ${num(VERSION)}</p>`;
  P.querySelectorAll('.disc').forEach(b=>b.onclick=()=>{const o=b.getAttribute('aria-expanded')!=='true';S.open[b.dataset.k]=o;b.setAttribute('aria-expanded',o?'true':'false');document.getElementById(b.getAttribute('aria-controls')).hidden=!o});
  $('#sAbout').onclick=()=>{S.about=true;renderSettings();const h=$('#h-about');h&&h.focus()};
  syncTabsA11y();
  const on=(id,f)=>{const n=$(id);if(n)n.onchange=e=>{f(e.target.value);saveSettings()}};
  on('#sLang',v=>{settings.lang=v;applyLang();renderAll()});
  on('#sCoach',v=>settings.coach=v);on('#sDev',v=>settings.deviceVoice=v);on('#sCtl',v=>settings.control=v);on('#sStrict',v=>{settings.strict=v;$('#sStrictNote').textContent=t('s_lv_'+v);announce(t('s_lv_'+v))});on('#sTestOpt',v=>settings.testOffer=v==='1');
  on('#sSlow',v=>settings.slow=+v);on('#sSil',v=>settings.silence=+v);on('#sSnd',v=>settings.sounds=v==='1');on('#sBtn',v=>{settings.btn=v;if(v!=='none')btnSound(v,true)});
  $('#sVol').oninput=e=>{settings.vol=+e.target.value;e.target.setAttribute('aria-valuetext',num(settings.vol)+'%');saveSettings()};$('#sVol').onchange=()=>btnSound(settings.btn==='none'?'drop':settings.btn,true);on('#sRec',v=>settings.reciter=v);
  $('#sVRate').oninput=e=>{settings.vrate=+e.target.value;e.target.setAttribute('aria-valuetext',num(settings.vrate)+'×');saveSettings()};
  $('#sVVol').oninput=e=>{settings.vvol=+e.target.value;e.target.setAttribute('aria-valuetext',num(settings.vvol)+'%');saveSettings()};
  $('#sVRate').onchange=$('#sVVol').onchange=async()=>{ttsStop();await ttsSay(t('s_vsample'))};
  $('#sRSpeed').oninput=e=>{settings.speed=+e.target.value;e.target.setAttribute('aria-valuetext',num(settings.speed)+'×');saveSettings()};
  $('#sRVol').oninput=e=>{settings.rvol=+e.target.value;e.target.setAttribute('aria-valuetext',num(settings.rvol)+'%');saveSettings()};
  const rSample=async()=>{audioCtx();stopAudio();const src=await srcFor(audioUrl(settings.reciter,1,2));await playSrc(src,+settings.speed||1,rvolNow())};
  $('#sRSpeed').onchange=$('#sRVol').onchange=rSample;$('#sRTest').onclick=rSample;
  $('#sTest').onclick=async()=>{audioCtx();await loadCoachIndex();await coachSay('correct',false)};
  updateSettingsEngine();
  $('#sEngine').onclick=()=>{
    if(modelState==='loading')retryModel();
    else ensureModel().catch(()=>{});
  };
  $('#sReset').onclick=()=>{stats={verses:{},words:{},sessions:[],tests:[],tverses:{},twords:{}};saveStats();announce(t('s_stats_confirm'));renderSettings()};
}

function updateSettingsEngine(){
  const st=$('#sEngSt'),b=$('#sEngine');if(!st||!b)return;
  st.textContent=modelState==='ready'?t('st_model_ready'):modelState==='error'?t('err_model'):modelState==='loading'?t('st_model_pct',num(modelPct)):'';
  b.textContent=modelState==='loading'?t('b_model_retry'):t('s_engine_dl');
}
modelListeners.add(updateSettingsEngine);

/* ---------- shell ---------- */
function applyLang(){
  const l=lang();document.documentElement.lang=l;document.documentElement.dir=l==='ar'?'rtl':'ltr';
  document.title=t('app');$('#appTitle').textContent=t('app');
  $('#tab-tasmii').textContent=t('tab_tasmii');$('#tab-quran').textContent=t('tab_quran');$('#tab-downloads').textContent=t('tab_dl');$('#tab-settings').textContent=t('tab_settings');
  $('#tabs').setAttribute('aria-label',t('tabs'));
}
function renderAll(){
  if(!S.run)renderTasmiiSetup();
  renderQuran();renderSettings();renderDownloads();
}
function showTab(name,focus){
  if(name!=='tasmii'&&S.tab==='tasmii'&&S.run&&!S.paused)togglePause();
  $('#live').textContent='';$('#alert').textContent='';
  S.tab=name;S.about=false;
  const tp=document.querySelector('header.top');if(tp)tp.classList.toggle('nb',name!=='tasmii');
  for(const b of document.querySelectorAll('#tabs [role=tab]')){const on=b.dataset.tab===name;b.setAttribute('aria-selected',on);b.tabIndex=on?0:-1}
  for(const p of ['tasmii','quran','downloads','settings'])$('#panel-'+p).hidden=p!==name;
  if(name==='settings')renderSettings();
  if(name==='downloads')renderDownloads();
  if(focus){const h=$('#panel-'+name+' h2')||$('#main');if(h){h.tabIndex=-1;h.focus()}}
  syncTabsA11y();
}
function syncTabsA11y(){
  const n=$('#tabs');if(!n)return;
  const inner=S.about||(S.tab==='downloads'&&(S.dlRec||S.dlPlay));
  if(inner){n.setAttribute('aria-hidden','true');n.setAttribute('inert','')}
  else{n.removeAttribute('aria-hidden');n.removeAttribute('inert')}
}
window.__goBack=function(){
  try{
    if(S.about){S.about=false;renderSettings();const h=$('#h-settings');h&&h.focus();return true}
    if(S.tab==='tasmii'){
      if(S.run){act('end');return true}
      const c=$('#hzClose')||$('#sumClose')||$('#tsClose');if(c){c.click();return true}
      return false;
    }
    if(S.tab==='downloads'&&S.dlPlay){qStop();S.dlPlay=null;renderDownloads().then(()=>{const h=$('#dlRecH');h&&h.focus()});return true}
    if(S.tab==='downloads'&&S.dlRec){S.dlRec=null;renderDownloads().then(()=>{const h=$('#h-downloads');h&&h.focus()});return true}
    if(S.tab!=='tasmii')return true; // each tab is standalone: back never switches tabs
  }catch(e){}
  return false;
};
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&window.__goBack())e.preventDefault()});
$('#tabs').addEventListener('click',e=>{const b=e.target.closest('[role=tab]');if(b)showTab(b.dataset.tab,true)});
$('#tabs').addEventListener('keydown',e=>{
  const tabs=[...document.querySelectorAll('#tabs [role=tab]')];let i=tabs.indexOf(document.activeElement);if(i<0)return;
  const rtl=document.documentElement.dir==='rtl';
  let d=0;if(e.key==='ArrowRight')d=rtl?-1:1;else if(e.key==='ArrowLeft')d=rtl?1:-1;else if(e.key==='Home')i=-1,d=1;else if(e.key==='End')i=tabs.length,d=-1;else return;
  e.preventDefault();const n=tabs[(i+d+tabs.length)%tabs.length];n.focus();showTab(n.dataset.tab,false);
});
if(window.speechSynthesis)speechSynthesis.onvoiceschanged=()=>{if(S.tab==='settings')renderSettings()};

(async function init(){
  applyLang();
  await loadQuran();await loadCoachIndex();
  if(settings.coach!=='off'&&settings.coach!=='device'&&!coachVoices.find(v=>v.id===settings.coach))settings.coach='device';
  renderAll();showTab('tasmii',false);
  if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js').catch(()=>{});
  if(localStorage.getItem('hafiz.model')==='1')ensureModel().catch(()=>{}); // warm up when already downloaded
  window.__hafiz={buildQueue,settings,judge,transcribe,capture,ensureModel,get modelState(){return modelState},startSession,Q:()=>Q};
})();
