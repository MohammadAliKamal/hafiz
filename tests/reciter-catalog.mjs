import assert from 'node:assert/strict';
import {RECITERS, compareReciters, reciterName, sortedReciters} from '../i18n.js';
const oldIds=['Minshawy_Murattal_128kbps','Minshawy_Mujawwad_192kbps','Husary_Muallim_128kbps','Husary_128kbps','Alafasy_128kbps','Abdul_Basit_Murattal_192kbps','Abdurrahmaan_As-Sudais_192kbps','Saood_ash-Shuraym_128kbps','Abu_Bakr_Ash-Shaatree_128kbps','Hudhaify_128kbps','Ghamadi_40kbps'];
const ids=new Set(RECITERS.map(r=>r[0]));
assert.equal(ids.size,RECITERS.length);
assert.ok(oldIds.every(id=>ids.has(id)), 'Existing selections and download IDs must still work');
for(const id of ['Abdul_Basit_Mujawwad_128kbps','mahmoud_ali_al_banna_32kbps','ahmed_ibn_ali_al_ajamy_128kbps','MaherAlMuaiqly128kbps'])assert.ok(ids.has(id),id);
for(const [id,ar,en] of RECITERS){assert.match(id,/^[A-Za-z0-9_.-]+$/);assert.match(ar,/\p{Script=Arabic}/u);assert.match(en,/[A-Za-z]/);assert.equal(reciterName(id,'ar'),ar);assert.equal(reciterName(id,'en'),en)}
for(const locale of ['ar','en']){
 const sort=new Intl.Collator(locale,{usage:'sort',sensitivity:'base'});
 const vals=sortedReciters(locale).map(r=>r[0]);
 assert.equal(vals.length,RECITERS.length);
 assert.ok(vals.every((id,i)=>i===0||sort.compare(reciterName(vals[i-1],locale),reciterName(id,locale))<=0));
 assert.deepEqual([...ids].sort((a,b)=>compareReciters(a,b,locale)),vals);
}
console.log(`PASS ${ids.size} recitations, distinct and localized, preserving all old IDs`);
