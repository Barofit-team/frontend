const assert=require('node:assert/strict');
const fs=require('node:fs');
const ts=require('typescript');
const {test}=require('node:test');
const output=ts.transpileModule(fs.readFileSync(require('node:path').join(__dirname,'../src/services/planPostpone.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;
const mod={exports:{}};new Function('module','exports',output)(mod,mod.exports);const {previewPostpone}=mod.exports;
function days(assigned){return Array.from({length:7},(_,i)=>({date:`2026-12-${String(7+i).padStart(2,'0')}`,planId:assigned.includes(i)?`plan-${i}`:null,version:0,routine:assigned.includes(i)?{id:`routine-${i}`,name:`routine ${i}`}:null}));}
test('cascades until the first empty date without mutation',()=>{
 const input=days([0,1,2,4]);const original=JSON.stringify(input);const changes=previewPostpone(input,'2026-12-07',[]);
 assert.deepEqual(changes.map(c=>[c.beforeDate,c.afterDate,c.routineId]),[['2026-12-07','2026-12-08','routine-0'],['2026-12-08','2026-12-09','routine-1'],['2026-12-09','2026-12-10','routine-2']]);assert.equal(JSON.stringify(input),original);assert.equal(changes[0].version,0);
});
test('never crosses Sunday or moves completed source/target dates',()=>{
 assert.deepEqual(previewPostpone(days([6]),'2026-12-13',[]),[]);assert.deepEqual(previewPostpone(days([0,1,2,3,4,5,6]),'2026-12-07',[]),[]);assert.deepEqual(previewPostpone(days([0,1]),'2026-12-07',['2026-12-08']),[]);assert.deepEqual(previewPostpone(days([0]),'2026-12-07',['2026-12-08']),[]);
});
test('missing plan/date/version cannot be saved',()=>{
 assert.deepEqual(previewPostpone(days([]),'2026-12-07',[]),[]);assert.deepEqual(previewPostpone(days([0]),'2026-12-06',[]),[]);const input=days([0]);delete input[0].version;assert.deepEqual(previewPostpone(input,'2026-12-07',[]),[]);
});
