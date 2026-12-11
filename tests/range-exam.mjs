import assert from 'node:assert/strict';
import fs from 'node:fs';
import {pageIndex,selectedRange,nextVerse,buildSegRef,makeChunker,examReport} from '../judge.js';
const read=k=>JSON.parse(fs.readFileSync(new URL(`../data/${k}.json`,import.meta.url)));
const Q=read('quran'),P=pageIndex(Q,read('pages')),R=read('rub');
const range=(s)=>selectedRange(Q,R,P,{mode:'v',surah:2,from:1,len:'v5',hlen:'h1',page:1,plen:1,...s});
assert.equal(P.length,604);assert.equal(P.flat().length,6236);
for(let p=1;p<=604;p++)for(let n=1;n<=5;n++){
 const r=range({mode:'p',page:p,plen:n});
 if(p+n>605){assert.deepEqual(r,[]);continue}
 assert.deepEqual(r,P.slice(p-1,p+n-1).flat());
 for(let i=1;i<r.length;i++)assert.deepEqual(nextVerse(Q,...r[i-1]),r[i]);
}
assert.deepEqual(range({mode:'p',page:604}).map(([s])=>s),[112,112,112,112,113,113,113,113,113,114,114,114,114,114,114]);
for(let i=0;i<240;i++)for(let k=1;k<=4;k++){
 const [surah,from]=R[i], r=range({mode:'h',surah,from,hlen:`h${k}`});
 assert.deepEqual(r[0],R[i]);assert.deepEqual(nextVerse(Q,...r.at(-1)),R[i+k>239?240:i+k][0]===115?null:R[i+k]);
}
for(const n of [5,10,15,20])assert.equal(range({len:`v${n}`}).length,n);
assert.equal(range({surah:2,len:'surah'}).length,286);
let longest;
for(let p=1;p<=600;p++){const ref=buildSegRef(Q,range({mode:'p',page:p,plen:5}));if(!longest||ref.words.length>longest.words.length)longest=ref}
for(const ref of [longest,buildSegRef(Q,range({len:'surah'}))]){
 const correct=examReport(ref,ref.text);assert.equal(correct.complete,true);assert.ok(correct.result.every(x=>x.ok));
 const partial=examReport(ref,ref.words.slice(0,Math.floor(ref.words.length*.41)).join(' '));assert.equal(partial.complete,false);assert.equal(partial.unread,ref.words.length-Math.floor(ref.words.length*.41));
 const edit=ref.words.slice();edit[21]='مرحبا';edit.splice(39,1);const wrong=examReport(ref,edit.join(' '));assert.equal(wrong.complete,true);assert.ok(wrong.result.some(v=>v.wrong.length));assert.ok(wrong.result.some(v=>v.missing.length));
 console.log(`Aligned ${ref.words.length} words: exact, mixed errors, and incomplete`);
}
const chunker=makeChunker({endSilence:7,maxSec:Infinity});let count=0,end;
const samples=new Float32Array(1600); // 0.1s frames, streamed rather than accumulated
for(let i=0;i<60*60*10;i++){
 const r=chunker.push(samples,i%300>=10&&i%300<280?0.07:0);assert.equal(r.end,null);if(r.chunk)count++;
}
for(let i=0;i<80;i++){end=chunker.push(samples,0).end;if(end)break}
assert.equal(end,'silence');assert.ok(count>100);console.log(`60-minute continuous synthetic input, natural 3s pauses, ${count} internal chunks, final silence ended recording`);
