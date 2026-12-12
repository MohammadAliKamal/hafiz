export function durationTimeline(durations){
 let at=0;
 return durations.map(d=>{
  if(!Number.isFinite(d)||d<=0)throw Error('Unknown verse duration');
  const interval=[at,at+d];at+=d;return interval;
 });
}
export function locateSurahTime(ranges,seconds){
 const s=Math.max(0,Number(seconds)||0);
 let lo=0,hi=ranges.length-1;
 while(lo<hi){const m=(lo+hi)>>1;if(s>=ranges[m][1])lo=m+1;else hi=m}
 const [a,b]=ranges[lo];return [lo,Math.max(0,Math.min(s-a,b-a-.07))];
}
