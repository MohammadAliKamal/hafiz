export const L2Q='https://listen2quraan.pages.dev';
const archive='https://huggingface.co/datasets/TheGreatQuran/Listen2Quran/resolve/main/Restored-Audios/';
const pad3=n=>String(n).padStart(3,'0');
export const audioFor=(slug,s)=>`${L2Q}/audio/${slug}/${pad3(s)}`;
export const timingFor=(slug,s)=>`${L2Q}/timing/${slug}/${pad3(s)}`;
export const timingBackup=(slug,s)=>`${archive}${slug}/timing/${pad3(s)}.json`;
export function verseRanges(data,s,n){
 const rows=Array.from({length:n},()=>[]);
 function push(a,w,start,end){
  if(!Number.isInteger(a)||a<1||a>n||!Number.isInteger(w)||w<1||!Number.isFinite(start)||!Number.isFinite(end)||start<0||end<=start)return;
  rows[a-1].push([w,start,end]);
 }
 if(data?.surah===s&&Array.isArray(data.words)){
  for(const row of data.words){if(Array.isArray(row))push(...row)}
 }else if(Array.isArray(data?.surahs)){
  const block=data.surahs.find(b=>b?.s===s);
  for(const row of block?.a??[]){
   if(!Array.isArray(row))continue;
   const [a,ticks,words]=row;
   if(!Number.isInteger(ticks)||!Array.isArray(words))continue;
   for(const item of words){if(!Array.isArray(item))continue;const [w,d,dur]=item; if(Number.isInteger(d)&&Number.isInteger(dur))push(a,w,(ticks+d)*10,(ticks+d+dur)*10)}
  }
 }else throw Error('Unsupported ayah timing');
 const ranges=rows.map(xs=>{
  if(!xs.some(([w])=>w===1))throw Error('Incomplete ayah timing');
  const last=Math.max(...xs.map(([w])=>w));
  if(new Set(xs.map(([w])=>w)).size!==last)throw Error('Incomplete words in timing');
  return [Math.min(...xs.map(x=>x[1]))/1000,Math.max(...xs.map(x=>x[2]))/1000];
 });
 for(let i=0;i<ranges.length-1;i++){
  const [a,b]=ranges[i], next=ranges[i+1][0];
  if(next<=a||b-next>.1)throw Error('Overlapping or unordered ayah timing');
  if(b>next)ranges[i][1]=next;
 }
 return ranges;
}
