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
  const D=Array.from({length:m+1},()=>Array(n+1).fill(0));
  const B=Array.from({length:m+1},()=>Array(n+1).fill(0));
  for(let i=1;i<=m;i++){D[i][0]=i;B[i][0]=1;}
  for(let j=1;j<=n;j++){D[0][j]=j;B[0][j]=2;}
  for(let i=1;i<=m;i++)for(let j=1;j<=n;j++){
    const s=sim(R[i-1],H[j-1]); const sub=D[i-1][j-1]+(1-s);
    const del=D[i-1][j]+1, ins=D[i][j-1]+1;
    if(sub<=del&&sub<=ins){D[i][j]=sub;B[i][j]=0}else if(del<=ins){D[i][j]=del;B[i][j]=1}else{D[i][j]=ins;B[i][j]=2}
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
