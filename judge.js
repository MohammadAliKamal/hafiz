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

// Range construction in the order used by the Quran data, including across surahs.
const cmp=([s,a],[t,b])=>s-t||a-b;
export function nextVerse(q,s,a){return a<q[s-1]?.a.length?[s,a+1]:s<q.length?[s+1,1]:null}
function until(q,from,end){const out=[];for(let v=from;v&&(!end||cmp(v,end)<0);v=nextVerse(q,...v))out.push(v);return out}
export function pageIndex(q,map){
  if(!Array.isArray(map)||map.length!==q.length)return [];
  const pages=Array.from({length:604},()=>[]);let prev=1;
  for(let s=0;s<q.length;s++){
    if(!Array.isArray(map[s])||map[s].length!==q[s].a.length)return [];
    for(let a=0;a<map[s].length;a++){const p=map[s][a];if(!Number.isInteger(p)||p<prev||p>604)return [];pages[p-1].push([s+1,a+1]);prev=p}
  }
  return pages.every(p=>p.length)?pages:[];
}
export function selectedRange(q,rub,pages,{mode,surah,from,len,hlen,page,plen}){
  if(mode==='p'){
    if(!Number.isInteger(page)||!Number.isInteger(plen)||page<1||plen<1||plen>5||page+plen-1>pages.length)return [];
    return pages.slice(page-1,page+plen-1).flat();
  }
  const n=q[surah-1]?.a.length;if(!n)return [];
  const a=Math.min(Math.max(1,from),n);
  if(mode==='h'){
    const k=+String(hlen).slice(1);if(![1,2,3,4].includes(k)||rub?.length!==241)return [];
    const i=rub.findIndex(boundary=>cmp([surah,a],boundary)<0);
    if(i<0)return [];
    return until(q,[surah,a],rub[Math.min(i+k-1,rub.length-1)]);
  }
  const count=len==='surah'?n:+String(len).slice(1);if(!Number.isInteger(count)||count<1)return [];
  return Array.from({length:Math.min(n-a+1,count)},(_,i)=>[surah,a+i]);
}


// Keep one microphone stream; save short chunks privately so a long surah does not grow the JS heap.
export async function examSpool(){
  let db;
  await new Promise((resolve,reject)=>{
    const r=indexedDB.open('hafiz-exam-temp',1);
    r.onupgradeneeded=()=>r.result.createObjectStore('chunks');
    r.onerror=()=>reject(r.error);r.onsuccess=()=>{db=r.result;resolve()};
  });
  function action(mode,fn){return new Promise((resolve,reject)=>{
    const tx=db.transaction('chunks',mode);const r=fn(tx.objectStore('chunks'));
    tx.oncomplete=()=>resolve(r.result);tx.onabort=()=>reject(tx.error||new Error('exam storage'));tx.onerror=()=>reject(tx.error||new Error('exam storage'));
  })}
  try{await action('readwrite',o=>o.clear())}catch(error){db.close();throw error}
  let next=0,queued=0,bad=false,chain=Promise.resolve();
  return {
    add(chunk){
      // If writes are not draining, stop safely rather than retaining an unbounded queue.
      if(bad||queued>=8){bad=true;return false}
      const index=next++;queued++;
      chain=chain.then(()=>bad?undefined:action('readwrite',o=>o.put(chunk,index))).catch(()=>{bad=true}).finally(()=>{queued--});
      return true;
    },
    async ready(){await chain;return !bad},
    get count(){return next},
    async take(i){const chunk=await action('readonly',o=>o.get(i));await action('readwrite',o=>o.delete(i));return chunk},
    async close(){try{await chain;await action('readwrite',o=>o.clear())}finally{db.close()}}
  };
}

// Align a transcript against the selected range without allocating a full word-by-word matrix.
// Unmatched trailing reference words are reported separately, not scored as recited words.
export function examReport(reference,heardText,level='normal'){
  const r=reference.words,h=norm(heardText).split(' ').filter(Boolean),m=r.length,n=h.length;
  if(!m||!n)return null;
  const band=Math.max(32,Math.min(240,Math.ceil(Math.max(m,n)*0.04))),inf=1e9,thr=STRICT[level]||STRICT.normal;
  const low=new Int32Array(m+1),traces=new Array(m+1);
  const cache=new Map();
  function similarity(x,y){if(x===y)return 1;const key=x+' '+y;let v=cache.get(key);if(v!==undefined)return v;v=sim(x,y);if(cache.size<30000)cache.set(key,v);return v}
  let prev=new Float32Array(n+1),cur=new Float32Array(n+1);
  const center=i=>n>=m?Math.round(i*n/m):i;
  let prevLo=0,prevHi=Math.min(n,band),best=inf,bestI=0;
  traces[0]=new Uint8Array(prevHi+1);
  for(let j=1;j<=prevHi;j++){prev[j]=j;traces[0][j]=3}
  for(let i=1;i<=m;i++){
    const c=center(i),lo=Math.max(0,c-band),hi=Math.min(n,c+band);
    if(lo>hi)break;
    const row=new Uint8Array(hi-lo+1);traces[i]=row;low[i]=lo;
    for(let j=lo;j<=hi;j++){
      if(j===0){cur[j]=i;row[j-lo]=2;continue}
      const sub=j-1>=prevLo&&j-1<=prevHi?prev[j-1]+1-similarity(r[i-1],h[j-1]):inf;
      const del=j>=prevLo&&j<=prevHi?prev[j]+1:inf;
      const ins=j>lo?cur[j-1]+1:inf;
      if(sub<=del&&sub<=ins){cur[j]=sub;row[j-lo]=1}else if(del<=ins){cur[j]=del;row[j-lo]=2}else{cur[j]=ins;row[j-lo]=3}
    }
    if(n>=lo&&n<=hi&&cur[n]<best){best=cur[n];bestI=i}
    [prev,cur]=[cur,prev];prevLo=lo;prevHi=hi;
  }
  if(!bestI||best>=inf)return null;
  const words=new Array(m);let i=bestI,j=n,extra=0,lastMatched=-1;
  while(i||j){
    const op=traces[i]?.[j-low[i]];
    if(op===1){const ok=similarity(r[i-1],h[j-1])>=thr;if(ok&&lastMatched<0)lastMatched=i-1;words[i-1]={ref:r[i-1],heard:h[j-1],kind:ok?'ok':'wrong'};i--;j--}
    else if(op===2){words[i-1]={ref:r[i-1],kind:'missing'};i--}
    else if(op===3){extra++;j--}
    else return null;
  }
  const result=[],byVerse=new Map();
  for(let k=0;k<m;k++){
    const [s,a]=reference.verseOf[k],key=s+':'+a;
    if(!byVerse.has(key)){const row={s,a,wrong:[],missing:[],unread:0,ok:true};byVerse.set(key,row);result.push(row)}
    const row=byVerse.get(key),w=words[k];
    if(!w){row.unread++;row.ok=false}
    else if(w.kind!=='ok'){row[w.kind].push(w.ref);row.ok=false}
  }
  return {result,extra,complete:bestI===m&&lastMatched>=0,unread:m-bestI};
}
