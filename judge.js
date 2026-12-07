// Pure logic: normalization, word alignment, verdict. Used in browser and in node tests.
export function norm(s){
  return (s||'')
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640\u200c\u200d\ufeff]/g,'')
    .replace(/[أإآٱ]/g,'ا').replace(/ى/g,'ي').replace(/ة/g,'ه').replace(/ؤ/g,'و').replace(/ئ/g,'ي')
    .replace(/[^\u0621-\u064A ]/g,' ').replace(/\s+/g,' ').trim();
}
export function lev(a,b){
  const m=a.length,n=b.length; if(!m) return n; if(!n) return m;
  let prev=Array.from({length:n+1},(_,j)=>j);
  for(let i=1;i<=m;i++){const cur=[i];for(let j=1;j<=n;j++)cur[j]=Math.min(prev[j]+1,cur[j-1]+1,prev[j-1]+(a[i-1]===b[j-1]?0:1));prev=cur;}
  return prev[n];
}
export function sim(a,b){const L=Math.max(a.length,b.length);return L?1-lev(a,b)/L:1;}
export const STRICT={strict:0.9,normal:0.75,lenient:0.6};
// Levels: weak(lenient) forgives small slips, medium(normal) is the standard, strong(strict) tolerates no wrong, missing or extra word.
const ALLOW=(level,m)=>level==='lenient'?{bad:m>=12?2:(m>=5?1:0),extra:2}:level==='strict'?{bad:0,extra:0}:{bad:0,extra:1};
// Align reference words to heard words. Returns per-ref-word status.
export function judge(refText,heardText,level='normal'){
  const thr=STRICT[level]||0.75;
  const R=norm(refText).split(' ').filter(Boolean), H=norm(heardText).split(' ').filter(Boolean);
  const m=R.length,n=H.length;
  // Long texts (continuous hizb recitation): only fill a band around the diagonal so it stays fast.
  const big=m*n>160000,band=Math.max(40,Math.ceil(0.12*Math.max(m,n))),INF=1e9;
  const D=Array.from({length:m+1},()=>new Float64Array(n+1).fill(big?INF:0));
  const B=Array.from({length:m+1},()=>new Int8Array(n+1));
  D[0][0]=0;
  for(let i=1;i<=m;i++){D[i][0]=i;B[i][0]=1;}
  for(let j=1;j<=n;j++){D[0][j]=j;B[0][j]=2;}
  for(let i=1;i<=m;i++){
    const c=big?Math.round(i*n/m):0,jlo=big?Math.max(1,c-band):1,jhi=big?Math.min(n,c+band):n;
    for(let j=jlo;j<=jhi;j++){
      const s=sim(R[i-1],H[j-1]); const sub=D[i-1][j-1]+(1-s);
      const del=D[i-1][j]+1, ins=D[i][j-1]+1;
      if(sub<=del&&sub<=ins){D[i][j]=sub;B[i][j]=0}else if(del<=ins){D[i][j]=del;B[i][j]=1}else{D[i][j]=ins;B[i][j]=2}
    }
  }
  const words=new Array(m);let extra=0;let i=m,j=n;
  while(i>0||j>0){
    const b=B[i][j];
    if(i>0&&j>0&&b===0){const s=sim(R[i-1],H[j-1]);words[i-1]={ref:R[i-1],heard:H[j-1],ok:s>=thr,kind:s>=thr?'ok':'wrong'};i--;j--;}
    else if(i>0&&(j===0||b===1)){words[i-1]={ref:R[i-1],heard:null,ok:false,kind:'missing'};i--;}
    else{extra++;j--;}
  }
  const bad=words.filter(w=>!w.ok).length;
  const al=ALLOW(level,m);
  const correct = n>0 && bad<=al.bad && extra<=al.extra;
  return {correct,words,extra,bad,refWords:R,heardWords:H,score:m?1-bad/m:0};
}
// Voice commands (only used when the heard text is short)
export const COMMANDS={
  repeat:['عيد','اعد','اعيد','عيدها','كرر'],
  next:['التالي','التاليه','الي بعده','كمل','تخطي','بعده'],
  stop:['وقف','قف','توقف','ايقاف','استراحه','بس'],
  resume:['كمل','استمر','تابع','كمل الاستماع'],
  slow:['ببطء','بطيء','ابطء'],
};
export function matchCommand(heard,allowed){
  const h=norm(heard); if(!h||h.split(' ').length>3) return null;
  let best=null,bs=0;
  for(const c of allowed||Object.keys(COMMANDS))for(const w of COMMANDS[c]){const s=sim(h,w);if(s>bs){bs=s;best=c}}
  return bs>=0.8?best:null;
}

// ---- Continuous recitation (hizb mode) helpers ----
// Reference text of a segment plus the verse each normalized word belongs to.
export function buildSegRef(Q,queue){
  const words=[],verseOf=[];
  for(const [s,a] of queue){
    for(const w of norm(Q[s-1].a[a-1]).split(' ').filter(Boolean)){words.push(w);verseOf.push([s,a])}
  }
  return {text:words.join(' '),words,verseOf};
}
// Pass rule for a whole segment: share of wrong or missing words allowed by the strictness level.
export function segPass(j,level){
  const m=(j.refWords||[]).length,allow=level==='strict'?0:Math.ceil(m*(level==='lenient'?0.08:0.03));
  return j.bad<=allow&&j.extra<=Math.max(2,Math.ceil(m*0.05));
}
// Verses that contain wrong or missing words, in order, without repeats.
export function badVerses(j,verseOf){
  const out=[],seen=new Set();
  (j.words||[]).forEach((w,i)=>{if(w&&!w.ok&&verseOf[i]){const k=verseOf[i].join(':');if(!seen.has(k)){seen.add(k);out.push(verseOf[i])}}});
  return out;
}
// Cheap "has the reciter reached the end of the segment" test, run while recording (the full alignment runs once at the end).
export function reachedEnd(refWords,heardText){
  const H=norm(heardText).split(' ').filter(Boolean),m=refWords.length;
  if(!m||H.length<m*0.9)return false;
  const tail=Math.min(3,m);let ok=0;
  for(let k=1;k<=tail;k++){const r=refWords[m-k];if(H.slice(-(tail+2)).some(h=>sim(r,h)>=0.7))ok++}
  return ok>=Math.min(2,tail);
}
// Splits a live microphone stream (16 kHz mono frames) into chunks at natural pauses and tells when the reciter is done.
export function makeChunker({sr=16000,endSilence=7,waitSec=20,maxSec=1800,done=null}={}){
  let buf=[],bufLen=0,t=0,voicedAt=-1,lastVoice=0,floor=1,chunkVoiced=false;
  function take(){
    const all=new Float32Array(bufLen);let o=0;for(const f of buf){all.set(f,o);o+=f.length}
    buf=[];bufLen=0;chunkVoiced=false;return all;
  }
  return {
    push(frame,rms){
      t+=frame.length/sr;
      if(t<0.5)floor=Math.min(floor,rms);
      const thr=Math.max(0.015,Math.min(floor,0.03)*2.5);
      buf.push(frame);bufLen+=frame.length;
      if(rms>thr){if(voicedAt<0)voicedAt=t;lastVoice=t;chunkVoiced=true}
      if(!chunkVoiced){while(bufLen/sr>0.6&&buf.length>1)bufLen-=buf.shift().length}
      const sil=voicedAt>=0?t-lastVoice:0,len=bufLen/sr;
      let chunk=null,end=null;
      if(chunkVoiced&&((sil>=0.7&&len>=6)||(sil>=1.2&&len>=1.5)||len>=24))chunk=take();
      if(voicedAt>=0&&sil>=endSilence)end='silence';
      else if(voicedAt>=0&&sil>=1.5&&done&&done())end='complete';
      else if(voicedAt<0&&t>waitSec)end='nospeech';
      else if(t>maxSec)end='max';
      return {chunk,end,voiced:voicedAt>=0};
    },
    flush(){return chunkVoiced?take():null},
    get voiced(){return voicedAt>=0}
  };
}
