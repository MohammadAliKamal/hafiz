import {T,reciterName,compareReciters,sortedReciters,DIGITS} from './i18n.js';
import {audioFor,timingFor,timingBackup,verseRanges} from './data/listen-timing.js';
import {durationTimeline,locateSurahTime} from './data/playback-timeline.js';
import {bundledAyahDurations} from './data/ayah-durations.js';
import {judge,matchCommand,norm,buildSegRef,makeChunker,pageIndex,selectedRange,nextVerse,examSpool,examReport} from './judge.js';

export const VERSION=1;
const $=(s,r=document)=>r.querySelector(s);
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const pad3=n=>String(n).padStart(3,'0');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

/* ---------- settings & stats ---------- */
const DEF={lang:'auto',coach:'m',deviceVoice:'',control:'touch',strict:'normal',slow:0.6,silence:1.5,sounds:true,btn:'drop',vol:40,perSession:7,reciter:'Minshawy_Murattal_128kbps',display:'both',speed:1,repeat:1,hide:false,surah:1,from:1,count:7,qSurah:1,testOffer:true,len:'v5',mode:'v',page:0,plen:1,hlen:'h1',vrate:1,vvol:100,rvol:100,showVolume:true,showSeek:true};
let settings=Object.assign({},DEF,JSON.parse(localStorage.getItem('hafiz.settings')||'{}'));
if(!settings.len){const c=settings.count;settings.len=c===0?'surah':[5,10,15,20].includes(c)?'v'+c:c===3?'v5':c===7?'v5':'v5'}
const saveSettings=()=>localStorage.setItem('hafiz.settings',JSON.stringify(settings));
// older versions kept verse counts and hizb sizes in one list
if(/^h\d$/.test(settings.len)){settings.mode='h';settings.hlen='h'+Math.min(4,Math.max(1,+settings.len[1]));settings.len='v5'}
if(!/^(v\d+|surah)$/.test(settings.len))settings.len='v5';
if(!/^h[1-4]$/.test(settings.hlen))settings.hlen='h1';
if(!['v','h','p'].includes(settings.mode))settings.mode='v';
if(!Number.isInteger(settings.plen)||settings.plen<1||settings.plen>5)settings.plen=1;
let stats=JSON.parse(localStorage.getItem('hafiz.stats')||'{"verses":{},"words":{},"sessions":[]}');
stats.tests=stats.tests||[];stats.tverses=stats.tverses||{};stats.twords=stats.twords||{};
const saveStats=()=>localStorage.setItem('hafiz.stats',JSON.stringify(stats));
const lang=()=>settings.lang==='auto'?((navigator.language||'ar').toLowerCase().startsWith('en')?'en':'ar'):settings.lang;
const t=(k,...a)=>{const v=(T[lang()][k]!==undefined?T[lang()][k]:T.ar[k]);return typeof v==='function'?v(...a):v};
const num=n=>lang()==='ar'?DIGITS(n):String(n);

/* ---------- data ---------- */
let Q=null;
let RUB=null;
let PAGES=null,PAGE_INDEX=[];
async function loadQuran(){if(!Q){Q=await (await fetch('data/quran.json')).json()}if(!RUB){try{RUB=await (await fetch('data/rub.json')).json()}catch(e){RUB=[]}}if(!PAGES){try{PAGES=await (await fetch('data/pages.json')).json()}catch(e){PAGES=[]}PAGE_INDEX=pageIndex(Q,PAGES)}return Q}
const sName=s=>lang()==='ar'?Q[s-1].ar:Q[s-1].en;
const audioUrl=(rec,s,a)=>`https://everyayah.com/data/${rec}/${pad3(s)}${pad3(a)}.mp3`;
const AUDIO_CACHE='hafiz-audio';
const L2Q_CACHE='hafiz-listen2quran-v1';
const restored=id=>id?.startsWith('l2q-');
const l2qUrl=(id,s)=>audioFor(id.slice(4),s);
const l2qTiming=(id,s)=>timingFor(id.slice(4),s);
let lastTiming=null,lastRestoredAudio=null;
async function timedRanges(id,s,offline){
  const n=Q[s-1].a.length,key=l2qTiming(id,s),c=await caches.open(L2Q_CACHE);
  const cached=await c.match(key);
  if(cached){if(lastTiming?.key===key)return lastTiming.ranges;const ranges=verseRanges(await cached.json(),s,n);lastTiming={key,ranges};return ranges}
  if(offline)throw Error('missing offline timing');
  if(lastTiming?.key===key)return lastTiming.ranges;
  for(const url of [key,timingBackup(id.slice(4),s)]){
    try{const r=await fetch(url);if(!r.ok)continue;const ranges=verseRanges(await r.json(),s,n);lastTiming={key,ranges};return ranges}catch(e){}
  }
  throw Error('unavailable verse timing');
}
async function verseMedia(id,s,a,offline=false){
  if(!restored(id)){
    const url=audioUrl(id,s,a);const local=await cachedAudio(url);
    if(!local&&offline)throw Error('missing offline audio');
    return {src:local||url,cleanup:()=>{if(local)URL.revokeObjectURL(local)}};
  }
  const url=l2qUrl(id,s),c=await caches.open(L2Q_CACHE),r=await c.match(url);
  if(offline&&!r)throw Error('missing offline surah');
  const range=(await timedRanges(id,s,offline))[a-1];
  if(!range)throw Error('missing verse range');
  if(!r)return {src:url,range,cleanup:()=>{}};
  if(lastRestoredAudio?.url!==url){
    const blob=URL.createObjectURL(new Blob([await r.blob()],{type:'audio/mp4'}));
    if(lastRestoredAudio)URL.revokeObjectURL(lastRestoredAudio.blob);
    lastRestoredAudio={url,blob};
  }
  return {src:lastRestoredAudio.blob,range,cleanup:()=>{}};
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
function stopAudio(){progAt=performance.now();userPaused=true;try{A.pause()}catch(e){}userPaused=false;gainIdle();if(pending){const p=pending;pending=null;clearTimeout(p.timer);p.res('aborted')}}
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
function playSrc(src,rate=1,vol=1,offset=0,range=null){
  toSpeaker(true);stopAudio();progAt=performance.now();setGain(vol);
  return new Promise(res=>{
    const request={res,range,ready:!range,timer:0};pending=request;
    const done=(state)=>{if(pending!==request)return;pending=null;clearTimeout(request.timer);
      if(range){progAt=performance.now();A.pause()}gainIdle();res(state)};
    request.done=done;
    const play=()=>{const p=A.play();if(p?.catch)p.catch(()=>done('error'))};
    A.onloadedmetadata=()=>{
      if(pending!==request)return;
      if(range){
        if(!Number.isFinite(A.duration)||range[1]>A.duration+.1){done('error');return}
        const to=range[0]+Math.min(Math.max(0,offset),Math.max(0,range[1]-range[0]-.08));
        try{A.currentTime=to}catch(e){done('error');return}
        if(!A.seeking){request.ready=true;if(!qrun?.paused)play()}
      }else if(offset>0&&Number.isFinite(A.duration))try{A.currentTime=Math.min(offset,Math.max(0,A.duration-.1))}catch(e){}
    };
    A.onseeked=range?()=>{if(pending!==request||request.ready)return; request.ready=true;if(!qrun?.paused)play()}:null;
    A.src=src;A.defaultPlaybackRate=rate;A.playbackRate=rate;
    A.preservesPitch=true;A.webkitPreservesPitch=true;
    A.onended=()=>done('ended');A.onerror=()=>done('error');
    if(!range)play();
  });
}
function watchRange(){
  const p=pending;if(!p?.range||!p.ready)return;
  clearTimeout(p.timer);
  if(A.paused||A.seeking)return;
  const left=p.range[1]-A.currentTime;
  if(left<=.02){p.done('ended');return}
  p.timer=setTimeout(watchRange,Math.min(150,Math.max(12,(left-.01)*1000/A.playbackRate)));
}
for(const ev of ['playing','timeupdate','seeked','ratechange','pause','waiting'])A.addEventListener(ev,watchRange);
const mediaStart=()=>pending?.range?.[0]??0;
const mediaDuration=()=>pending?.range?pending.range[1]-pending.range[0]:A.duration;
const mediaPosition=()=>Math.max(0,Math.min(mediaDuration()||0,(A.currentTime||0)-mediaStart()));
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
const S={open:{},tab:'quran',paused:false,waiters:[],run:null,q:null};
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
function reciterOptions(sel){return sortedReciters(lang()).map(r=>`<option value="${r[0]}"${r[0]===sel?' selected':''}>${esc(lang()==='ar'?r[1]:r[2])}</option>`).join('')}
function verseOptions(s,sel){let h='';for(let i=1;i<=Q[s-1].a.length;i++)h+=`<option value="${i}"${i===sel?' selected':''}>${num(i)}</option>`;return h}
const LEN_V=[5,10,15,20];
function verseLenOptions(sel){
  return LEN_V.map(n=>`<option value="v${n}"${sel==='v'+n?' selected':''}>${t('len_verses',num(n))}</option>`).join('')+`<option value="surah"${sel==='surah'?' selected':''}>${t('all_surah')}</option>`;
}
function hizbLenOptions(sel){
  return [1,2,3,4].map(n=>`<option value="h${n}"${sel==='h'+n?' selected':''}>${t('len_h'+n)}</option>`).join('');
}
const nextPos=(s,a)=>nextVerse(Q,s,a);
const posName=([s,a])=>`${sName(s)}، ${t("verse")} ${num(a)}`;
function startPage(){const p=settings.page||PAGES?.[settings.surah-1]?.[settings.from-1]||1;return Math.min(604,Math.max(1,p))}
const maxPages=()=>Math.min(5,605-startPage());
function scope(){return {...settings,page:startPage(),plen:Math.min(settings.plen,maxPages())}}
const rangeFor=(selection=scope())=>selectedRange(Q,RUB,PAGE_INDEX,selection);
function pageOptions(){return PAGE_INDEX.map((_,i)=>`<option value="${i+1}"${i+1===startPage()?' selected':''}>${num(i+1)}</option>`).join('')}
function countOptions(){
  if(settings.mode==='h')return hizbLenOptions(settings.hlen);
  if(settings.mode==='p')return Array.from({length:maxPages()},(_,i)=>`<option value="${i+1}"${i+1===scope().plen?' selected':''}>${num(i+1)}</option>`).join('');
  return verseLenOptions(settings.len);
}
const reviewCap=()=>/^v\d+$/.test(settings.len)?+settings.len.slice(1):20;
function continueQueue(last,selection){
  const nx=nextPos(...last);if(!nx)return [];
  const next={...selection,surah:nx[0],from:nx[1]};
  if(next.mode==='p'){next.page=PAGES[nx[0]-1][nx[1]-1];next.plen=Math.min(next.plen,605-next.page)}
  Object.assign(settings,next);saveSettings();return rangeFor(next);
}

function renderTasmiiSetup(){
  const P=$('#panel-tasmii'),due=dueList().length;
  if(settings.mode==='p'&&!PAGE_INDEX.length)settings.mode='v';
  P.innerHTML=`
  <h2 id="h-tasmii" tabindex="-1">${t('tab_tasmii')}</h2>
  <div class="card">
   <label for="tMode">${t('mode_label')}</label><select id="tMode">${['v','h','p'].map(m=>`<option value="${m}"${settings.mode===m?' selected':''}${m==='p'&&!PAGE_INDEX.length?' disabled':''}>${t('mode_'+m)}</option>`).join('')}</select>
   <div id="tVerseScope"${settings.mode==='p'?' hidden':''}>
    <label for="tSurah">${t('surah')}</label><select id="tSurah">${surahOptions(settings.surah)}</select>
    <label for="tFrom">${t('from_verse')}</label><select id="tFrom">${verseOptions(settings.surah,settings.from)}</select>
   </div>
   <div id="tPageScope"${settings.mode!=='p'?' hidden':''}>
    <label for="tPage">${t('start_page')}</label><select id="tPage">${pageOptions()}</select>
   </div>
   <label for="tCount" id="tCountL"></label><select id="tCount"></select>
   <p id="tRange" role="status"></p>
   <label for="tRec">${t('reciter')}</label><select id="tRec">${reciterOptions(settings.reciter)}</select>
   <div class="row"><button class="primary" id="tStart">${t('start')}</button></div>
   <div class="row"><button id="tReview" ${due?'':'disabled'}>${due?t('review_n',num(due)):t('review_none')}</button></div>
   <div id="tModel" class="small" aria-live="off"></div>
  </div>
  <section class="card" aria-labelledby="h-test">
   <h3 id="h-test" tabindex="-1">${t('test_h')}</h3>
   <p class="small">${t('test_note')}</p>
   <div class="row"><button class="primary" id="tTest" aria-describedby="tRange">${t('test_start_btn')}</button></div>
  </section>`;
  const summary=()=>{const q=rangeFor();$('#tStart').disabled=$('#tTest').disabled=!q.length;$('#tRange').textContent=q.length?t('selected_range',posName(q[0]),posName(q.at(-1)),num(q.length)):t('range_unavailable')};
  const changeMode=()=>{
    $('#tVerseScope').hidden=settings.mode==='p';$('#tPageScope').hidden=settings.mode!=='p';
    $('#tCountL').textContent=t(settings.mode==='p'?'page_count':settings.mode==='h'?'seg_size':'per_session');
    $('#tCount').innerHTML=countOptions();summary();
  };
  $('#tSurah').onchange=e=>{settings.surah=+e.target.value;settings.from=1;saveSettings();$('#tFrom').innerHTML=verseOptions(settings.surah,1);$('#tPage').value=startPage();summary()};
  $('#tFrom').onchange=e=>{settings.from=+e.target.value;saveSettings();$('#tPage').value=startPage();summary()};
  $('#tPage').onchange=e=>{settings.page=+e.target.value;saveSettings();changeMode()};
  $('#tMode').onchange=e=>{settings.mode=e.target.value;saveSettings();changeMode()};
  $('#tCount').onchange=e=>{if(settings.mode==='h')settings.hlen=e.target.value;else if(settings.mode==='p')settings.plen=+e.target.value;else settings.len=e.target.value;saveSettings();summary()};
  $('#tRec').onchange=e=>{settings.reciter=e.target.value;saveSettings()};
  $('#tStart').onclick=()=>{const sel=scope(),q=rangeFor(sel);if(q.length)startSession(q,sel)};
  $('#tTest').onclick=()=>{const sel=scope(),q=rangeFor(sel);if(q.length)startTest(q,sel)};
  $('#tReview').onclick=()=>{const l=dueList().slice(0,reviewCap());if(l.length)startSession(l,null)};
  changeMode();updateModelNote();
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
  const r=S.run;if(!r||r.test&&a!=='end')return;
  if(a==='end'){if(r.ended)r.mute=true;r.ended=true;r.act='end';S.paused=false;r.examAbort?.();if(r.initializing){endStartingSession(r);return}S.waiters.splice(0).forEach(f=>f())}else r.act=a;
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
  if(S.run&&!S.paused&&!S.run.test)togglePause();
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
async function startSession(queue,selection=scope()){
  if(S.run||!queue.length)return;
  if(qrun)qStop();
  // unlock audio + speech in this user gesture; draw the session screen at once, load the rest after
  audioCtx();try{if(window.speechSynthesis){const u=new SpeechSynthesisUtterance(' ');u.volume=0;speechSynthesis.speak(u)}}catch(e){}
  S.paused=false;
  const run={id:Date.now(),ended:false,act:null,queue,selection,results:[]};S.run=run;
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
  let r='error',m;
  try{m=await verseMedia(settings.reciter,s,a);await gate(run);if(run.ended||run.act)return 'act';r=await playSrc(m.src,rate>=1?rate*(+settings.speed||1):rate,rvolNow(),0,m.range)}catch(e){}finally{m?.cleanup()}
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
  const canContinue=run.selection&&last&&!!nextPos(...last);
  P.innerHTML=`<div class="row"><button id="sumCancel">${t('sum_cancel')}</button></div><h2 id="sumHead" tabindex="-1">${t('sum_title')}</h2>
  <div class="card"><p>${t('sum_verses',num(run.results.length))}<br>${t('sum_first',num(first))}</p>
  <h3>${t('sum_weak')}</h3>${weak.length?'<ul>'+weak.map(w=>`<li>${esc(sName(w.s))} ${t('verse')} ${num(w.a)}</li>`).join('')+'</ul>':`<p>${t('sum_none')}</p>`}
  <div class="row">${canContinue?`<button class="primary" id="sumCont">${t('continue_next')}</button>`:''}<button id="sumNew">${t('new_session')}</button><button id="sumClose">${t('close')}</button></div></div>`;
  $('#sumNew').onclick=renderTasmiiSetup;
  $('#sumCancel').onclick=()=>{renderTasmiiSetup();const h=$('#h-tasmii');h&&h.focus()};
  $('#sumClose').onclick=()=>{renderTasmiiSetup();const h=$('#panel-tasmii h2,#panel-tasmii h1');h&&(h.tabIndex=-1,h.focus())};
  if(canContinue)$('#sumCont').onclick=()=>{const q=continueQueue(last,run.selection);if(q.length)startSession(q)};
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
async function startTest(queue,selection){
  if(S.run||!queue.length)return;
  if(qrun)qStop();
  audioCtx();S.paused=false;
  const run={id:Date.now(),ended:false,act:null,queue,selection,test:true};S.run=run;
  renderSessionShell();
  for(const id of ['bRepeat','bHide','bNext','bPause'])$('#'+id).hidden=true;
  $('#bEnd').textContent=t('test_cancel');
  if(!await initSession(run))return;
  const visible=()=>S.run===run&&!run.ended;
  const cancelled=new Promise(resolve=>{run.examAbort=()=>resolve(null)});
  let spool,results=null,issue=null;
  try{
    spool=await examSpool();if(!visible())return;
    const head=$('#sessHead');head.textContent=t('test_h');
    setStatus(t('test_wait_listening'),true);
    // Announce only before opening the microphone. No spoken prompts while recording.
    await ttsSay(t('test_wait_listening'));if(!visible())return;
    const seg={voiced:false,add:chunk=>spool.add(chunk),done:()=>false};
    const ended=await captureLive(seg,{endSilence:7,waitSec:30,maxSec:Infinity,active:visible,onOpen:()=>{
      const b=$('#bStopRec');b.hidden=false;head.textContent=t('test_listening');setStatus(t('test_listening'),true);if(S.tab==='tasmii')head.focus();
    }});
    if(!visible())return;
    const finish=$('#bStopRec'),hadFocus=document.activeElement===finish;
    finish.hidden=true;if(S.tab==='tasmii'&&hadFocus)head.focus();
    if(ended.err==='mic'){issue='st_mic_denied';return}
    if(ended.reason==='stalled'||ended.reason==='storage'){issue='test_interrupted';return}
    if(!seg.voiced||!spool.count){issue='test_no_audio';return}
    if(!await spool.ready()){issue='test_interrupted';return}
    head.textContent=t('st_judging');setStatus(t('st_judging'),true);if(S.tab==='tasmii')announce(t('st_judging'));
    const texts=[];let nextProgress=Date.now()+20000;
    for(let i=0;i<spool.count&&visible();i++){
      const chunk=await spool.take(i);if(!visible())return;
      if(!chunk)throw new Error('missing exam chunk');
      const out=await Promise.race([transcribe(chunk),cancelled]);if(!visible()||!out)return;
      texts.push(out.text||'');
      if(Date.now()>=nextProgress&&i+1<spool.count){const status=t('test_processing',num(Math.floor(100*(i+1)/spool.count)));setStatus(status,true);if(S.tab==='tasmii')announce(status);nextProgress=Date.now()+20000}
    }
    results=examReport(buildSegRef(Q,queue),texts.join(' '),settings.strict);
    if(!results)issue='test_no_audio';
  }catch(e){issue='test_interrupted'}
  finally{
    if(spool)try{await spool.close()}catch(e){}
    run.examAbort=null;
    if(S.run===run){
      S.run=null;S.paused=false;stopAudio();
      if(results&&!run.ended)endContinuousTest(run,results);
      else{renderTasmiiSetup();if(S.tab==='tasmii'){$('#h-tasmii').focus();if(issue&&!run.ended)announce(t(issue),true)}}
    }
  }
}
function endContinuousTest(run,report){
  const rows=report.result,n=rows.length,good=rows.filter(r=>r.ok).length,need=n<=4?n:Math.ceil(n*0.8),pass=report.complete&&good>=need;
  if(report.complete){
    for(const r of rows){const k=key(r.s,r.a),v=stats.tverses[k]||{att:0,fails:0};v.att++;if(!r.ok)v.fails++;stats.tverses[k]=v;for(const w of r.wrong.concat(r.missing))stats.twords[w]=(stats.twords[w]||0)+1}
    stats.tests.push({ts:Date.now(),n,ok:good,pass});saveStats();
  }
  const label=!report.complete?'test_partial':pass?'test_res_pass':'test_res_fail';
  const details=rows.filter(r=>!r.ok&&(r.wrong.length||r.missing.length));
  const P=$('#panel-tasmii');
  P.innerHTML=`<h2 id="tsHead" tabindex="-1">${t(label)}</h2>
   <div class="card"><p>${t('test_score',num(good),num(n),num(need))}</p>
   ${report.unread?`<p>${t('test_unread',num(report.unread))}</p>`:''}
   ${report.extra?`<p>${t('test_extra',num(report.extra))}</p>`:''}
   ${details.length?`<h3>${t('test_wrong_h')}</h3><ul>${details.map(r=>`<li>${esc(posName([r.s,r.a]))}${r.wrong.length?`; ${t('say_wrong')}: ${esc(r.wrong.join('، '))}`:''}${r.missing.length?`; ${t('say_missing')}: ${esc(r.missing.join('، '))}`:''}</li>`).join('')}</ul>`:''}
   <div class="row"><button id="tsRev">${t('test_back_review')}</button><button id="tsClose">${t('close')}</button></div></div>`;
  $('#tsClose').onclick=()=>{renderTasmiiSetup();$('#h-tasmii').focus()};
  $('#tsRev').onclick=()=>startSession(run.queue,run.selection);
  if(S.tab==='tasmii')$('#tsHead').focus();
}

async function captureLive(seg,{endSilence=7,waitSec=20,maxSec=1800,active=()=>true,onOpen=()=>{}}={}){
  prepRec();await sleep(250);
  if(!active()){toSpeaker();return {reason:'act'}}
  let stream;
  try{stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}})}catch(e){toSpeaker();return {err:'mic'}}
  if(!active()){stream.getTracks().forEach(x=>x.stop());toSpeaker();return {reason:'act'}}
  const C=window.AudioContext||window.webkitAudioContext;const ctx=new C();if(ctx.state==='suspended')try{await ctx.resume()}catch(e){}
  if(!active()){stream.getTracks().forEach(x=>x.stop());ctx.close();toSpeaker();return {reason:'act'}}
  const src=ctx.createMediaStreamSource(stream),proc=ctx.createScriptProcessor(4096,1,1),mute=ctx.createGain();mute.gain.value=0;
  src.connect(proc);proc.connect(mute);mute.connect(ctx.destination);
  const sr=ctx.sampleRate,ck=makeChunker({endSilence,waitSec,maxSec,done:()=>seg.done()});
  const dg=seg.diag||(seg.diag={sr,sec:0,peak:0,blocks:0,chunks:0});dg.sr=sr;
  return new Promise(res=>{
    let done=false;
    const finish=reason=>{
      if(done)return;done=true;cap=null;
      try{proc.disconnect();src.disconnect();stream.getTracks().forEach(x=>x.stop());ctx.close()}catch(e){}toSpeaker();
      const c=ck.flush();if(c&&c.length>8000&&reason!=='act'&&!seg.add(c))reason='storage';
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
      if(r.chunk&&!seg.add(r.chunk)){finish('storage');return}
      if(r.end)finish(r.end);
    };
    cap={stop:r=>finish(r||'manual')};onOpen();
    // if the microphone stops delivering sound (call, route change), do not wait forever
    let lastCb=Date.now();const wd=setInterval(()=>{if(done)return clearInterval(wd);if(Date.now()-lastCb>6000)finish('stalled')},1000);
    const prev=proc.onaudioprocess;proc.onaudioprocess=e=>{lastCb=Date.now();prev(e)};
  });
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
    <div class="row"><button id="qDl">${t('q_dl')}</button></div>
    <div id="qDlState" class="small"></div>
    <div class="meter" aria-hidden="true"><i id="qMeter"></i></div>
   </div>
   <div id="qNow" class="status"></div>
  </div>
  <h3>${t('q_verses')}</h3>
  <ol class="verses" id="qList" ${d==='audio'?'hidden':''} lang="ar" dir="rtl">${Q[s-1].a.map((v,i)=>`<li><button data-v="${i+1}" aria-label="${t('verse')} ${num(i+1)}: ${esc(v)}"${d==='text'?' disabled':''}><span class="num" aria-hidden="true">${num(i+1)}</span> ${esc(v)}</button></li>`).join('')}</ol>${d==='text'?'':playerBar('quran',s)}`;
  $('#qSurah').onchange=e=>{qStop();settings.qSurah=+e.target.value;saveSettings();renderQuran()};
  $('#qRec').onchange=e=>switchQuranReciter(e.target.value);
  $('#qDisp').onchange=e=>{settings.display=e.target.value;saveSettings();if(e.target.value==='text')qStop();renderQuran()};
  $('#qSpeed').onchange=e=>{settings.speed=+e.target.value;saveSettings();if(pending){A.playbackRate=settings.speed;A.defaultPlaybackRate=settings.speed}};
  $('#qRep').onchange=e=>{settings.repeat=+e.target.value;saveSettings()};
  wirePlayer('quran');
  $('#qDl').onclick=qDownload;
  $('#qList').onclick=e=>{const b=e.target.closest('button[data-v]');if(b&&d!=='text')qPlay('quran',+b.dataset.v-1)};
  if(d!=='text'){updateDlState();const p=position('quran');if(p.i||p.sec||matching('quran'))qMark('quran',s,p.i,false)}
}
let qrun=null,qdl=null,dlEpoch=0,dlList=[];
const playPos=(()=>{try{return JSON.parse(localStorage.getItem('hafiz.playback'))||{}}catch(e){return {}}})();
const target=mode=>mode==='downloads'?[S.dlRec,S.dlPlay]:[settings.reciter,settings.qSurah];
function position(mode){const [rec,s]=target(mode),p=playPos[mode];return p?.rec===rec&&p.s===s&&Number.isInteger(p.i)&&p.i>=0&&p.i<Q[s-1]?.a.length?p:{i:0,sec:0}}
function remember(mode,rec,s,i,sec){if(s&&i<Q[s-1].a.length)playPos[mode]={rec,s,i,sec};savePlayback()}
function savePlayback(){try{localStorage.setItem('hafiz.playback',JSON.stringify(playPos))}catch(e){}}
const matching=mode=>{const [rec,s]=target(mode);return qrun?.mode===mode&&qrun.rec===rec&&qrun.s===s?qrun:null};
function neighbor(mode,rec,s,d,list=dlList){
  if(!s)return null;
  if(mode==='quran')return Q[s+d-1]?s+d:null;
  const eligible=list.filter(x=>x.rec===rec&&x.n===x.tot);
  return (d>0?eligible.find(x=>x.s>s):eligible.reverse().find(x=>x.s<s))?.s??null;
}
const controls=[['NextSurah','play_next_surah','surah-nav'],['Next','dl_forward','verse-nav','q_next'],['Play','dl_play','primary play-toggle'],['Prev','dl_rewind','verse-nav','q_prev'],['PrevSurah','play_prev_surah','surah-nav']];
const compact=matchMedia('(max-width:340px)');
const prefix=mode=>mode==='downloads'?'dl':'q';
let timelineRequest=null;
const timelineKey=(mode,rec,s)=>`${mode}:${rec}:${s}`;
function invalidateTimeline(){timelineRequest?.controller.abort();timelineRequest=null}
let mediaDurationId=0;
const nativeDurationCallbacks=new Map();
window.__hafizNativeDuration=(id,value)=>nativeDurationCallbacks.get(id)?.(value);
function nativeDuration(src,signal){
  const handler=window.webkit?.messageHandlers?.duration;
  if(!handler||!src.startsWith('https://everyayah.com/data/'))return null;
  return new Promise((resolve,reject)=>{
    if(signal.aborted){reject(Error('cancelled'));return}
    const id=++mediaDurationId;
    const finish=(v)=>{clearTimeout(timer);nativeDurationCallbacks.delete(id);signal.removeEventListener('abort',abort);
      if(Number.isFinite(v)&&v>0)resolve(v);else reject(Error('No native duration'))};
    const abort=()=>{try{handler.postMessage({id,cancel:true})}catch(e){}finish(null)};
    const timer=setTimeout(abort,8000);
    nativeDurationCallbacks.set(id,finish);signal.addEventListener('abort',abort,{once:true});
    try{handler.postMessage({id,url:src})}catch(e){abort()}
  });
}
async function getDuration(src,signal){
  const native=nativeDuration(src,signal);if(native)try{return await native}catch(e){}
  return new Promise((resolve,reject)=>{
    if(signal.aborted){reject(Error('cancelled'));return}
    const probe=new Audio();probe.preload='metadata';
    let timer,finished=false;
    const done=(value)=>{if(finished)return;finished=true;clearTimeout(timer);signal.removeEventListener('abort',abort);
      probe.onloadedmetadata=probe.ondurationchange=probe.onerror=null;probe.removeAttribute('src');probe.load();
      if(Number.isFinite(value)&&value>0)resolve(value);else reject(Error('No audio duration'))};
    const abort=()=>done();signal.addEventListener('abort',abort,{once:true});timer=setTimeout(abort,10000);
    const loaded=()=>{if(Number.isFinite(probe.duration)&&probe.duration>0)done(probe.duration)};
    probe.onloadedmetadata=probe.ondurationchange=loaded;probe.onerror=abort;probe.src=src;probe.load();
  });
}
const partialDurations=new Map();
async function makeTimeline(mode,rec,s,signal,progress){
  const offline=mode==='downloads';
  if(restored(rec)){
    const ranges=await timedRanges(rec,s,offline),m=await verseMedia(rec,s,1,offline);
    try{const total=await getDuration(m.src,signal);if(total+.10<ranges.at(-1)[1])throw Error('Timing extends beyond recording');return {ranges,total}}
    finally{m.cleanup()}
  }
  const storageKey=`hafiz.duration-v1.${rec}.${s}`,n=Q[s-1].a.length;
  const fast=bundledAyahDurations[s]?.[rec];
  if(fast?.length===n){const ranges=durationTimeline(fast.map(ms=>ms/1000));return {ranges,total:ranges.at(-1)[1]}}
  try{const ds=JSON.parse(localStorage.getItem(storageKey));if(ds?.length===n){const ranges=durationTimeline(ds);return {ranges,total:ranges.at(-1)[1]}}}catch(e){}
  let ds=partialDurations.get(storageKey);
  if(!ds){if(partialDurations.size>=8)partialDurations.delete(partialDurations.keys().next().value);ds=new Array(n);partialDurations.set(storageKey,ds)}
  const jobs=Array.from({length:n},(_,j)=>j).filter(j=>!(ds[j]>0));
  let cursor=0,complete=n-jobs.length;
  progress(complete,n);
  const scan=async()=>{while(cursor<jobs.length&&!signal.aborted){
    const j=jobs[cursor++];
    for(let attempt=0;attempt<3&&!signal.aborted;attempt++){
      let m;
      try{m=await verseMedia(rec,s,j+1,offline);if(signal.aborted)break;
        const d=await getDuration(m.src,signal);if(signal.aborted)break;
        if(!(ds[j]>0))ds[j]=d;complete++;progress(complete,n);break;
      }catch(e){if(attempt<2&&!signal.aborted)await sleep(250*(attempt+1))}
      finally{m?.cleanup()}
    }
  }};
  await Promise.all(Array.from({length:offline?3:4},scan));
  if(signal.aborted||complete!==n)throw Error('Incomplete timeline');
  partialDurations.delete(storageKey);
  try{localStorage.setItem(storageKey,JSON.stringify(ds))}catch(e){}
  const ranges=durationTimeline(ds);return {ranges,total:ranges.at(-1)[1]};
}
function ensureTimeline(mode,retry=false){
  if(!settings.showSeek||S.tab!==mode||!$('#'+prefix(mode)+'Seek'))return;
  const [rec,s]=target(mode);if(!rec||!s)return;
  const key=timelineKey(mode,rec,s);if(timelineRequest?.key===key&&!retry)return;
  invalidateTimeline();const state={key,controller:new AbortController(),timeline:null,status:'loading',done:0,n:Q[s-1].a.length};timelineRequest=state;
  makeTimeline(mode,rec,s,state.controller.signal,(done,n)=>{state.done=done;state.n=n;if(timelineRequest===state)updateSeek(mode)})
    .then(t=>{if(timelineRequest!==state)return;state.timeline=t;state.status='ready';updateSeek(mode)})
    .catch(()=>{if(timelineRequest!==state)return;state.controller.abort();state.status='error';updateSeek(mode)});
}

function orderControls(row){const n=row.querySelector('[id$=NextSurah]'),p=row.querySelector('[id$=PrevSurah]');if(!n||!p)return;if(compact.matches){if(n.nextElementSibling!==p)n.after(p)}else if(row.lastElementChild!==p)row.append(p)}
compact.addEventListener?.('change',()=>document.querySelectorAll('.player-bar .dl-ctl').forEach(orderControls));
function playerBar(mode,s){const p=prefix(mode);return `<section class="player-bar" aria-label="${t('play_controls')}">
  <div class="jump-row"><label for="${p}Jump">${t('play_jump')}</label><select id="${p}Jump">${verseOptions(s,1)}</select><button id="${p}Go">${t('play_go')}</button></div>
  <div id="${p}SeekWrap"${settings.showSeek?'':' hidden'}><label for="${p}Seek">${t('play_seek')}</label><input id="${p}Seek" type="range" min="0" max="1" step="1" value="0" aria-describedby="${p}SeekStatus" disabled>
  <span id="${p}SeekStatus" class="small"></span><button type="button" id="${p}SeekRetry" hidden>${t('play_seek_retry')}</button></div>
  <div class="dl-ctl" dir="ltr">${controls.map(([id,key,cls,alt])=>`<button id="${p}${id}" class="${cls}"${alt?` aria-label="${t(alt)}"`:''}>${t(key)}</button>`).join('')}</div>
  <div id="${p}VolWrap"${settings.showVolume?'':' hidden'}><label for="${p}Vol">${t('s_rvol')}</label><input id="${p}Vol" type="range" min="10" max="100" step="10" value="${settings.rvol}" aria-valuetext="${num(settings.rvol)}٪"></div>
  </section>`}
function updateSeek(mode){const p=prefix(mode),x=$('#'+p+'Seek');if(!x)return;
  const [rec,s]=target(mode),job=timelineRequest?.key===timelineKey(mode,rec,s)?timelineRequest:null;
  const time=job?.timeline,st=$('#'+p+'SeekStatus');
  const msg=job?.status==='error'?t('play_seek_unavailable'):time?'':job?.done?t('play_seek_progress',num(job.done),num(job.n)):t('play_seek_loading');
  if(st.textContent!==msg)st.textContent=msg;
  $('#'+p+'SeekRetry').hidden=job?.status!=='error';
  x.disabled=!settings.showSeek||!time;if(!time){x.removeAttribute('aria-valuetext');return}
  const run=matching(mode),pos=position(mode),i=run?.i??pos.i;
  const sec=Math.min(time.total,(time.ranges[i]?.[0]||0)+(run?.media&&pending?.ready?mediaPosition():pos.sec||0));
  x.max=Math.ceil(time.total);if(!x.dataset.adjusting)x.value=Math.round(sec);
  const chosen=x.dataset.adjusting?+x.value:sec;
  x.setAttribute('aria-valuetext',t('play_seconds',num(Math.round(chosen)),num(Math.round(time.total))));
}
function seekWhole(mode,seconds){
  const [rec,s]=target(mode),job=timelineRequest;
  if(job?.key!==timelineKey(mode,rec,s)||!job.timeline)return;
  const [i,sec]=locateSurahTime(job.timeline.ranges,seconds),run=matching(mode);
  if(run&&!run.paused){qPlay(mode,i,sec);return}
  if(run)qStop();remember(mode,rec,s,i,sec);qMark(mode,s,i,false);qUi();
}
function playerState(mode){const p=prefix(mode),b=$('#'+p+'Play');if(!b)return;
  const run=matching(mode),[rec,s]=target(mode),i=run?.i??position(mode).i;
  b.textContent=t(run?(run.paused?'q_resume':'q_pause'):'dl_play');
  const jump=$('#'+p+'Jump');if(!jump.dataset.chosen&&document.activeElement!==jump)jump.value=Math.min(Q[s-1].a.length,i+1);
  for(const [id,d] of [['Next',1],['Prev',-1]])$('#'+p+id).disabled=i+d<0||i+d>=Q[s-1].a.length;
  for(const [id,d] of [['NextSurah',1],['PrevSurah',-1]])$('#'+p+id).disabled=!neighbor(mode,rec,s,d);
  updateSeek(mode);
}
function playerFocus(mode,id){if(!id||S.tab!==mode)return;const control=document.getElementById(id);(control&&!control.disabled?control:$('#'+prefix(mode)+'Play'))?.focus({preventScroll:true})}
async function setPlaybackSurah(mode,s){if(mode==='quran'){settings.qSurah=s;saveSettings();renderQuran()}else{S.dlPlay=s;await renderDownloads()}}
async function jumpSurah(mode,d,id){
  const [rec,s]=target(mode),next=neighbor(mode,rec,s,d);if(!next)return;
  const run=matching(mode),playing=run&&!run.paused;
  if(run)qStop();remember(mode,rec,next,0,0);await setPlaybackSurah(mode,next);
  if(S.tab!==mode||target(mode)[1]!==next)return;
  if(playing)qPlay(mode,0);playerFocus(mode,id);announce(sName(next));
}
function wirePlayer(mode){const p=prefix(mode),get=id=>$('#'+p+id),play=get('Play');if(!play)return;
  orderControls(play.parentElement);
  play.onclick=()=>matching(mode)?qTogglePause():qPlay(mode);
  get('Next').onclick=()=>qJumpTo(1,mode);get('Prev').onclick=()=>qJumpTo(-1,mode);
  get('NextSurah').onclick=e=>jumpSurah(mode,1,e.currentTarget.id);get('PrevSurah').onclick=e=>jumpSurah(mode,-1,e.currentTarget.id);
  const jump=get('Jump');jump.onchange=()=>{jump.dataset.chosen='1'};get('Go').onclick=()=>{const i=+jump.value-1;delete jump.dataset.chosen;qPlay(mode,i)};
  get('SeekRetry').onclick=()=>{ensureTimeline(mode,true);updateSeek(mode);get('Play').focus({preventScroll:true})};
  get('Seek').oninput=e=>{e.target.dataset.adjusting='yes';updateSeek(mode)};
  get('Seek').onchange=e=>{delete e.target.dataset.adjusting;seekWhole(mode,+e.target.value)};
  get('Seek').onblur=e=>{delete e.target.dataset.adjusting;updateSeek(mode)};
  get('Vol').oninput=e=>{settings.rvol=+e.target.value;saveSettings();if(qrun?.media)setGain(rvolNow());for(const id of ['qVol','dlVol']){const n=$('#'+id);if(n){n.value=settings.rvol;n.setAttribute('aria-valuetext',num(settings.rvol)+'٪')}}};
  playerState(mode);ensureTimeline(mode);
}
function qUi(){playerState('quran');playerState('downloads')}
const defaultInterrupt=onInterrupt;
function checkpointPlayback(){if(qrun?.media&&pending?.ready)remember(qrun.mode,qrun.rec,qrun.s,qrun.i,mediaPosition())}
function qStop(){if(qrun){checkpointPlayback();qrun.ended=true;qrun.wake?.()}stopAudio();qrun=null;qUi();if(onInterrupt===qInterrupt)onInterrupt=defaultInterrupt}
function qInterrupt(){if(qrun&&!qrun.paused)qTogglePause()}
function qTogglePause(){const run=qrun;if(!run)return;run.paused=!run.paused;progAt=performance.now();
  if(run.paused){checkpointPlayback();userPaused=true;try{A.pause()}finally{userPaused=false}}
  else{run.wake?.();if(run.media&&pending?.ready&&A.paused)A.play().catch(()=>{})}
  qUi();announce(t(run.paused?'q_pause':'q_resume'));
}
function qMark(mode,s,i,scroll=true){if(mode==='downloads'){dlMark(i,scroll);return}
  document.querySelectorAll('#qList [aria-current]').forEach(x=>x.removeAttribute('aria-current'));
  const b=$(`#qList button[data-v="${i+1}"]`);if(b){b.setAttribute('aria-current','true');if(scroll&&S.tab==='quran'){
    b.scrollIntoView({block:'center'});const bar=$('#panel-quran .player-bar');if(bar&&getComputedStyle(bar).position==='sticky'){
      const r=b.getBoundingClientRect(),end=bar.getBoundingClientRect().top-8;
      const shift=r.height>end-16?r.top-16:r.bottom-end;if(shift>0)window.scrollBy(0,Math.ceil(shift));
    }
  }}
  const n=$('#qNow');if(n)n.textContent=t('q_now',num(i+1));const meter=$('#qMeter');if(meter)meter.style.width=(100*(i+1)/Q[s-1].a.length)+'%';
  if(scroll&&'mediaSession' in navigator)try{navigator.mediaSession.metadata=new MediaMetadata({title:`${sName(s)} - ${i+1}`,artist:'حافظ'})}catch(e){}
}
async function cachedAudio(url){try{const r=await(await caches.open(AUDIO_CACHE)).match(url);if(r)return URL.createObjectURL(new Blob([await r.blob()],{type:'audio/mpeg'}))}catch(e){}return null}
async function playGate(run){while(run.paused&&!run.ended)await new Promise(resolve=>{run.wake=resolve});run.wake=null}
async function qPlay(mode,start,offset=0){const [rec,s]=target(mode);if(!rec||!s)return;
  const p=position(mode);qStop();audioCtx();stopSessionAudio();
  const run={mode,rec,s,i:start??p.i,sec:start==null?p.sec:offset,ended:false,paused:false,media:false,lastAt:0};qrun=run;onInterrupt=qInterrupt;setMediaSession();qUi();
  try{for(;;){
    while(run.i<Q[run.s-1].a.length){await playGate(run);if(run.ended)return;
      qMark(mode,run.s,run.i);remember(mode,rec,run.s,run.i,run.sec||0);qUi();
      for(let r=0;r<settings.repeat;r++){
        await playGate(run);if(run.ended)return;
        const m=await verseMedia(rec,run.s,run.i+1,mode==='downloads');
        try{await playGate(run);if(run.ended)return;
          run.media=true;const result=await playSrc(m.src,settings.speed,rvolNow(),run.sec||0,m.range);run.media=false;
          if(run.ended)return;if(result!=='ended')throw Error('playback');run.sec=0;
        }finally{m.cleanup()}
      }run.i++;
    }
    const next=neighbor(mode,rec,run.s,1,mode==='downloads'?await downloadedList():dlList);if(run.ended)return;
    if(!next){delete playPos[mode];savePlayback();qStop();announce(t(mode==='downloads'?'play_downloads_end':'q_ended'));return}
    const focused=document.activeElement,id=focused?.closest('#panel-'+mode)?focused.id:null;
    run.s=next;run.i=0;run.sec=0;remember(mode,rec,next,0,0);await setPlaybackSurah(mode,next);
    if(!run.ended){if(document.activeElement===document.body)playerFocus(mode,id);announce(sName(next))}
  }}catch(e){if(qrun===run){qStop();announce(t(mode==='downloads'?'play_missing':'play_error'),true)}}
}
function switchQuranReciter(rec){
  if(!rec||rec===settings.reciter)return;
  const run=matching('quran'),previous=position('quran'),s=settings.qSurah,i=run?.i??previous.i;
  const wasPlaying=!!run&&!run.paused,hadBookmark=!!run||playPos.quran?.rec===settings.reciter&&playPos.quran?.s===s;
  const fromPicker=document.activeElement?.id==='qRec';
  invalidateTimeline();qStop();settings.reciter=rec;saveSettings();
  // Relative seconds vary by reader. Start the same ayah at its beginning in the new recording.
  if(hadBookmark)remember('quran',rec,s,i,0);
  renderQuran();if(fromPicker)$('#qRec')?.focus({preventScroll:true});
  if(wasPlaying)qPlay('quran',i);
}
function qJumpTo(d,mode=qrun?.mode||'quran'){const [,s]=target(mode);if(!s)return;qPlay(mode,Math.max(0,Math.min(Q[s-1].a.length-1,(matching(mode)?.i??position(mode).i)+d)))}
for(const ev of ['playing','timeupdate','loadedmetadata','seeked'])A.addEventListener(ev,()=>{if(!qrun?.media||!pending)return;updateSeek(qrun.mode);const now=Date.now();if(ev==='seeked'||ev==='timeupdate'&&now-qrun.lastAt>=1000){qrun.lastAt=now;checkpointPlayback()}});
window.addEventListener('pagehide',checkpointPlayback);
document.addEventListener('visibilitychange',()=>{if(document.hidden)checkpointPlayback()});
function stopSessionAudio(){if(S.run){const r=S.run;r.ended=true;if(r.test){act('end');return}if(r.initializing){endStartingSession(r);return}S.run=null;S.paused=false;S.waiters.splice(0).forEach(f=>f())}}
async function cachedCount(s){
  if(restored(settings.reciter)){const c=await caches.open(L2Q_CACHE);return (await c.match(l2qTiming(settings.reciter,s)))&&(await c.match(l2qUrl(settings.reciter,s)))?Q[s-1].a.length:0}
  const c=await caches.open(AUDIO_CACHE);let k=0;
  for(let a=1;a<=Q[s-1].a.length;a++)if(await c.match(audioUrl(settings.reciter,s,a)))k++;
  return k;
}
async function updateDlState(){
  const n=$('#qDlState');if(!n)return;
  try{const s=settings.qSurah,k=await cachedCount(s);n.textContent=t('q_dl_state',num(k),num(Q[s-1].a.length))}catch(e){}
}
async function qDownload(){
  if(qdl)return;
  const s=settings.qSurah,n=Q[s-1].a.length,rec=settings.reciter;qdl={s,rec};
  if(restored(rec)){
    const key=l2qTiming(rec,s),url=l2qUrl(rec,s);
    try{
      const c=await caches.open(L2Q_CACHE);
      if(!(await c.match(key))||!(await c.match(url))){
        const ranges=await timedRanges(rec,s,false);
        const response=await fetch(url);
        if(response.status!==200||!/^audio\//.test(response.headers.get('content-type')||''))throw Error('download unavailable');
        const words=ranges.map(([a,b],i)=>[i+1,1,a*1000,b*1000]);
        await c.put(url,response);
        try{await c.put(key,new Response(JSON.stringify({surah:s,words}),{headers:{'Content-Type':'application/json'}}))}catch(e){await c.delete(url);throw e}
      }
      announce(t('q_dl_done'));
    }catch(e){announce(t('play_error'),true)}
    finally{qdl=null;updateDlState();if(S.tab==='downloads')renderDownloads()}
    return;
  }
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
/* ---------- Downloads tab ---------- */
function dlMark(i,scroll=true){
  const big=$('#dlBig');if(!big)return;
  const s=S.dlPlay,n=Q[s-1].a.length;
  big.textContent=num(i+1);
  const info=$('#dlInfo');if(info)info.textContent=t('dl_verse',num(i+1),num(n));
  const vt=$('#dlText');if(vt)vt.textContent=Q[s-1].a[i];
  const pg=$('#dlPage');if(pg){const p=PAGES&&PAGES[s-1]&&PAGES[s-1][i];pg.textContent=p?t('dl_page',num(p),num(604)):''}
  document.querySelectorAll('#dlGrid button[aria-current]').forEach(b=>b.removeAttribute('aria-current'));
  const b=$(`#dlGrid button[data-v="${i+1}"]`);if(b){b.setAttribute('aria-current','true');if(scroll&&S.tab==='downloads')b.scrollIntoView({block:'nearest'})}
  if(scroll&&'mediaSession' in navigator)try{navigator.mediaSession.metadata=new MediaMetadata({title:`${sName(s)} - ${i+1}`,artist:'حافظ'})}catch(e){}
}
async function downloadedList(){
  const c=await caches.open(AUDIO_CACHE),ks=await c.keys(),by={};
  for(const r of ks){const m=/\/data\/([^/]+)\/(\d{3})(\d{3})\.mp3$/.exec(r.url);if(!m)continue;const k=m[1]+'|'+(+m[2]);by[k]=(by[k]||0)+1}
  try{const restoredCache=await caches.open(L2Q_CACHE), urls=new Set((await restoredCache.keys()).map(r=>r.url));
    for(const url of urls){const m=/^https:\/\/listen2quraan\.pages\.dev\/audio\/([a-z0-9-]+)\/(\d{3})$/.exec(url);if(!m)continue;
      const rec='l2q-'+m[1],sn=+m[2];if(Q?.[sn-1]&&urls.has(l2qTiming(rec,sn)))by[rec+'|'+sn]=Q[sn-1].a.length;
    }
  }catch(e){}
  const out=[];
  for(const k of Object.keys(by)){const [rec,s]=k.split('|'),sn=+s;if(!Q||!Q[sn-1])continue;out.push({rec,s:sn,n:by[k],tot:Q[sn-1].a.length})}
  out.sort((a,b)=>a.s-b.s||a.rec.localeCompare(b.rec));
  return out;
}
function focusDownloads(id){if(S.tab==='downloads')$(id)?.focus()}
function dlBack(label){return `<div class="download-back"><button id="dlBack" aria-label="${t(label)}"><span class="back-glyph" aria-hidden="true">←</span> ${t(label)}</button></div>`}
function backDownloads(){
  if(!S.dlRec)return false;
  if(S.dlPlay){invalidateTimeline();if(qrun?.mode==='downloads')qStop();S.dlPlay=null;renderDownloads().then(()=>focusDownloads('#dlRecH'))}
  else{S.dlRec=null;renderDownloads().then(()=>focusDownloads('#h-downloads'))}return true;
}
function deleteDialog(rec,s,origin){
  const dlg=$('#dlConfirm');if(!dlg||dlg.open)return;
  dlg.innerHTML=`<h3 id="dlConfirmText">${esc(t('play_delete_question',sName(s)))}</h3><div class="row"><button id="dlKeep">${t('sum_cancel')}</button><button class="danger" id="dlDeleteYes">${t('q_dl_rm')}</button></div>`;
  const close=()=>{if(dlg.open)dlg.close();origin.focus()};$('#dlKeep').onclick=close;dlg.oncancel=e=>{e.preventDefault();close()};
  $('#dlDeleteYes').onclick=async e=>{
    if(qdl?.rec===rec&&qdl.s===s){close();announce(t('play_download_busy'),true);return}
    e.currentTarget.disabled=true;
    try{if(qrun?.mode==='downloads'&&qrun.s===s&&qrun.rec===rec)qStop();const c=await caches.open(AUDIO_CACHE);
      if(restored(rec)){const l=await caches.open(L2Q_CACHE),url=l2qUrl(rec,s);await l.delete(l2qTiming(rec,s));await l.delete(url);
        if(lastRestoredAudio?.url===url){URL.revokeObjectURL(lastRestoredAudio.blob);lastRestoredAudio=null}}
      else for(let i=1;i<=Q[s-1].a.length;i++)await c.delete(audioUrl(rec,s,i));
      if(playPos.downloads?.rec===rec&&playPos.downloads.s===s){delete playPos.downloads;savePlayback()}
      if(dlg.open)dlg.close();await renderDownloads();focusDownloads(S.dlRec?'#dlRecH':'#h-downloads');announce(t('q_dl_rm_done'));updateDlState();
    }catch(e){close();announce(t('play_delete_error'),true)}
  };
  if(dlg.showModal){dlg.showModal();$('#dlKeep').focus()}else if(confirm(t('play_delete_question',sName(s))))$('#dlDeleteYes').click();
}
async function renderDownloads(){
  const P=$('#panel-downloads'),epoch=++dlEpoch;if(!P)return;
  let list=[];try{list=await downloadedList()}catch(e){}if(epoch!==dlEpoch)return;dlList=list;
  const rn=id=>reciterName(id,lang());
  const recs=[...new Set(list.map(x=>x.rec))].sort((a,b)=>compareReciters(a,b,lang())),saved=playPos.downloads;
  if(!recs.includes(S.dlRec)){S.dlRec=null;S.dlPlay=null}
  if(S.dlPlay&&!list.some(x=>x.rec===S.dlRec&&x.s===S.dlPlay))S.dlPlay=null;
  if(S.dlPlay&&S.dlRec){
    const s=S.dlPlay,n=Q[s-1].a.length,show=settings.dlShow!==false;
    P.innerHTML=`${dlBack('dl_back_s')}<h2 id="h-downloads" tabindex="-1" class="dl-title">${esc(rn(S.dlRec))}، ${esc(sName(s))}</h2>
    <div class="row"><button id="dlShow">${show?t('dl_hide'):t('dl_show')}</button></div>
    <div class="card dl-stage"><div id="dlBig" class="dl-big" aria-hidden="true"></div><div id="dlInfo" class="dl-info" role="status"></div>
    <div id="dlText" class="dl-text" lang="ar" dir="rtl"${show?'':' hidden'}></div>
    <div id="dlGrid" class="dl-grid" role="group" aria-label="${t('verses_nums')}" dir="rtl">${Array.from({length:n},(_,i)=>`<button data-v="${i+1}" aria-label="${t('verse')} ${num(i+1)}">${num(i+1)}</button>`).join('')}</div><div id="dlPage" class="dl-page"></div></div>${playerBar('downloads',s)}`;
    $('#dlBack').onclick=backDownloads;
    $('#dlShow').onclick=()=>{settings.dlShow=settings.dlShow===false;saveSettings();$('#dlText').hidden=!settings.dlShow;$('#dlShow').textContent=t(settings.dlShow?'dl_hide':'dl_show')};
    $('#dlGrid').onclick=e=>{const b=e.target.closest('button[data-v]');if(b)qPlay('downloads',+b.dataset.v-1)};
    dlMark(matching('downloads')?.i??position('downloads').i,false);wirePlayer('downloads');return;
  }
  let body;
  if(!list.length)body=`<p>${t('dl_none')}</p>`;
  else if(!S.dlRec)body=`${saved&&list.some(x=>x.rec===saved.rec&&x.s===saved.s)?`<div class="row"><button id="dlResume">${esc(t('play_resume_at',sName(saved.s),num(saved.i+1)))}</button></div>`:''}<ul class="dl-list">${recs.map(r=>`<li><button data-rec="${esc(r)}">${esc(t('dl_rec_item',rn(r),num(list.filter(x=>x.rec===r).length)))}</button></li>`).join('')}</ul>`;
  else body=`${dlBack('dl_back')}<h3 id="dlRecH" tabindex="-1">${esc(rn(S.dlRec))}</h3><ol class="dl-list" lang="ar" dir="rtl">${list.filter(x=>x.rec===S.dlRec).map(x=>`<li class="download-row"><button data-s="${x.s}">${esc(t('dl_item',num(x.s),sName(x.s),num(x.n),num(x.tot)))}</button><button class="danger download-delete" data-del="${x.s}" aria-label="${esc(t('play_delete_label',sName(x.s)))}">${t('play_delete_short')}</button></li>`).join('')}</ol><dialog id="dlConfirm" aria-labelledby="dlConfirmText"></dialog>`;
  P.innerHTML=`<h2 id="h-downloads" tabindex="-1">${t('tab_dl')}</h2>`+body;
  if($('#dlBack'))$('#dlBack').onclick=backDownloads;
  async function open(s){if(qrun?.mode==='downloads')qStop();S.dlPlay=s;await renderDownloads();if(S.tab==='downloads'&&S.dlPlay===s){focusDownloads('#h-downloads');qPlay('downloads')}}
  if($('#dlResume'))$('#dlResume').onclick=()=>{S.dlRec=saved.rec;open(saved.s)};
  P.querySelectorAll('[data-rec]').forEach(b=>b.onclick=()=>{S.dlRec=b.dataset.rec;renderDownloads().then(()=>focusDownloads('#dlRecH'))});
  P.querySelectorAll('[data-s]').forEach(b=>b.onclick=()=>open(+b.dataset.s));
  P.querySelectorAll('[data-del]').forEach(b=>{const row=b.parentElement,rec=S.dlRec,s=+b.dataset.del;let start;
    b.onclick=()=>deleteDialog(rec,s,b);
    row.addEventListener('touchstart',e=>{start=e.touches[0]},{passive:true});
    row.addEventListener('touchend',e=>{if(!start)return;const end=e.changedTouches[0],dx=end.clientX-start.clientX,dy=end.clientY-start.clientY;start=null;if(Math.abs(dx)>60&&Math.abs(dx)>2*Math.abs(dy)){row.classList.add('show-delete');b.focus()}},{passive:true});
  });
}

/* ---------- lock-screen / headset controls ---------- */
function setMediaSession(){
  if(!('mediaSession' in navigator))return;
  const ms=navigator.mediaSession;
  try{
    ms.setActionHandler('play',()=>{if(S.run&&S.paused)togglePause();else if(qrun&&qrun.paused)qTogglePause()});
    ms.setActionHandler('pause',()=>{if(S.run&&!S.paused&&!S.run.test)togglePause();else if(qrun&&!qrun.paused)qTogglePause()});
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
   <p><a href="https://creativecommons.org/licenses/by-nc/2.5/ca/" target="_blank" rel="noopener">${t('about_src_license')}</a></p><p>${lang()==='ar'?'التلاوات المُرمّمة من Listen2Quran. التوقيت يحدّد بداية ونهاية كل آية داخل تسجيل السورة.':'Restored recordings are from Listen2Quran. Timing data sets verse boundaries within each surah recording.'}</p>
   <p><a href="https://listen2quran.app/" target="_blank" rel="noopener">Listen2Quran</a></p>
   <p><a href="https://quranlab.ai/" target="_blank" rel="noopener" lang="en">Restored with SAWT by Quran-Lab</a></p>
   <p><a href="https://huggingface.co/Quran-Lab/sawt-v6-pro/blob/main/LICENSE" target="_blank" rel="noopener">SAWT-NC-2.1</a></p></section>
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
   <div class="row"><label for="sShowSeek"><input id="sShowSeek" class="player-option" type="checkbox" role="switch"${settings.showSeek?' checked':''}> ${t('s_show_seek')}</label></div>
   <div class="row"><label for="sShowVolume"><input id="sShowVolume" class="player-option" type="checkbox" role="switch"${settings.showVolume?' checked':''}> ${t('s_show_volume')}</label></div>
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
  for(const [id,key,field] of [['sShowSeek','showSeek','Seek'],['sShowVolume','showVolume','Vol']])$('#'+id).onchange=e=>{
    settings[key]=e.target.checked;saveSettings();
    for(const mode of ['quran','downloads']){const wrap=$('#'+prefix(mode)+field+'Wrap');if(wrap)wrap.hidden=!settings[key]}
    if(key==='showSeek'&&!settings.showSeek)invalidateTimeline();qUi();
  };
  on('#sLang',v=>{settings.lang=v;applyLang();renderAll()});
  on('#sCoach',v=>settings.coach=v);on('#sDev',v=>settings.deviceVoice=v);on('#sCtl',v=>settings.control=v);on('#sStrict',v=>{settings.strict=v;$('#sStrictNote').textContent=t('s_lv_'+v);announce(t('s_lv_'+v))});on('#sTestOpt',v=>settings.testOffer=v==='1');
  on('#sSlow',v=>settings.slow=+v);on('#sSil',v=>settings.silence=+v);on('#sSnd',v=>settings.sounds=v==='1');on('#sBtn',v=>{settings.btn=v;if(v!=='none')btnSound(v,true)});
  $('#sVol').oninput=e=>{settings.vol=+e.target.value;e.target.setAttribute('aria-valuetext',num(settings.vol)+'%');saveSettings()};$('#sVol').onchange=()=>btnSound(settings.btn==='none'?'drop':settings.btn,true);on('#sRec',v=>settings.reciter=v);
  $('#sVRate').oninput=e=>{settings.vrate=+e.target.value;e.target.setAttribute('aria-valuetext',num(settings.vrate)+'×');saveSettings()};
  $('#sVVol').oninput=e=>{settings.vvol=+e.target.value;e.target.setAttribute('aria-valuetext',num(settings.vvol)+'%');saveSettings()};
  $('#sVRate').onchange=$('#sVVol').onchange=async()=>{ttsStop();await ttsSay(t('s_vsample'))};
  $('#sRSpeed').oninput=e=>{settings.speed=+e.target.value;e.target.setAttribute('aria-valuetext',num(settings.speed)+'×');saveSettings()};
  $('#sRVol').oninput=e=>{settings.rvol=+e.target.value;e.target.setAttribute('aria-valuetext',num(settings.rvol)+'%');saveSettings()};
  const rSample=async()=>{audioCtx();stopAudio();let m;try{m=await verseMedia(settings.reciter,1,2);await playSrc(m.src,+settings.speed||1,rvolNow(),0,m.range)}catch(e){announce(t('play_error'),true)}finally{m?.cleanup()}};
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
  if(name!=='tasmii'&&S.tab==='tasmii'&&S.run&&!S.paused){if(S.run.test)act('end');else togglePause()}
  $('#live').textContent='';$('#alert').textContent='';
  if(S.tab!==name)invalidateTimeline();S.tab=name;S.about=false;
  const tp=document.querySelector('header.top');if(tp)tp.classList.toggle('nb',name!=='tasmii');
  for(const b of document.querySelectorAll('#tabs [role=tab]')){const on=b.dataset.tab===name;b.setAttribute('aria-selected',on);b.tabIndex=on?0:-1}
  for(const p of ['tasmii','quran','downloads','settings'])$('#panel-'+p).hidden=p!==name;
  if(name==='settings')renderSettings();
  if(name==='downloads')renderDownloads().then(()=>{if(focus)focusDownloads('#h-downloads')});
  if(name==='quran'){if($('#qRec')?.value!==settings.reciter)renderQuran();ensureTimeline(name);updateSeek(name)}
  if(focus){const h=$('#panel-'+name+' h2')||$('#main');if(h){h.tabIndex=-1;h.focus()}}
  syncTabsA11y();
}
function syncTabsA11y(){
  const n=$('#tabs');if(!n)return;
  const inner=S.about;
  if(inner){n.setAttribute('aria-hidden','true');n.setAttribute('inert','')}
  else{n.removeAttribute('aria-hidden');n.removeAttribute('inert')}
}
window.__goBack=function(){
  try{
    if(S.about){S.about=false;renderSettings();const h=$('#h-settings');h&&h.focus();return true}
    if(S.tab==='tasmii'){
      if(S.run){act('end');return true}
      const c=$('#sumClose')||$('#tsClose');if(c){c.click();return true}
      return false;
    }
    if(S.tab==='downloads'&&$('#dlConfirm')?.open){$('#dlKeep').click();return true}
    if(S.tab==='downloads'&&backDownloads())return true;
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
  if(window.ResizeObserver)new ResizeObserver(()=>document.documentElement.style.setProperty('--tabs-height',$('#tabs').offsetHeight+'px')).observe($('#tabs'));
  await loadQuran();await loadCoachIndex();
  if(settings.coach!=='off'&&settings.coach!=='device'&&!coachVoices.find(v=>v.id===settings.coach))settings.coach='device';
  renderAll();showTab('quran',false);
  if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js').catch(()=>{});
  if(localStorage.getItem('hafiz.model')==='1')ensureModel().catch(()=>{}); // warm up when already downloaded
  window.__hafiz={rangeFor,settings,judge,transcribe,capture,ensureModel,get modelState(){return modelState},startSession,Q:()=>Q};
})();
