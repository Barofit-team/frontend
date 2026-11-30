const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const source = fs.readFileSync('src/app/workout-session.tsx', 'utf8');
const start = source.indexOf('  // Persist completion');
const end = source.indexOf('  // 앱이 백그라운드로 가면', start);
const code = ts.transpileModule(source.slice(start, end), {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
function harness({uploaded=true, hasResult=true, status='ready', failSave=false}={}) {
  const events=[]; let effect; let queued=uploaded?0:1; let saveFails=failSave;
  const completionPromise={current:null}, completedResult={current:null}, exitingRef={current:false};
  const serverSession={current:{sessionId:'actual-session',session:{status:'ACTIVE',endedAt:'2026-11-29T15:05:00Z',sets:hasResult?[{actualReps:10}]:[]}}};
  const deps={phase:{kind:'completed'},sessionReady:true,completionStatus:status,completionAttempt:0,completionPromise,completedResult,exitingRef,serverSession,owner:'owner',
    useEffect:fn=>effect=fn,useCallback:fn=>fn,
    updateServerStatus:async s=>{events.push(['save',s]);if(saveFails)throw Error('disk');serverSession.current.session.status=s},
    useTtsStore:{getState:()=>({sendCoachEvent:()=>events.push(['tts'])})},
    useAuthStore:{getState:()=>({user:{id:'owner'}})},
    clearLocalWorkout:async()=>events.push(['clear']),useWorkoutDraftStore:{getState:()=>({clearDraft:()=>events.push(['draft'])})},
    flushWorkoutQueue:async()=>events.push(['flush']),pendingCount:async()=>queued,
    kstDateOfIso:s=>new Date(Date.parse(s)+9*3600000).toISOString().slice(0,10),
    setCompletionStatus:s=>events.push(['state',s]),setCompletionAttempt:()=>events.push(['retry']),setOpeningReport:()=>{},
    useWorkoutResultStore:{getState:()=>({openApiSession:(...args)=>events.push(['open',...args])})},
    router:{replace:path=>events.push(['navigate',path]),dismissTo:path=>events.push(['home',path])},Alert:{alert:()=>events.push(['alert'])},
  };
  const open = new Function(...Object.keys(deps),code+'\nreturn openCompletedReport;')(...Object.values(deps));
  return {events,open,effect:()=>effect(),done:()=>completionPromise.current,upload:()=>queued=0,recover:()=>saveFails=false};
}
(async()=>{
  const success=harness();const cleanup=success.effect();cleanup();success.effect();await success.done();await Promise.resolve();
  assert.equal(success.events.filter(e=>e[0]==='save').length,1,'Strict Mode does not complete twice');
  assert.equal(success.events.some(e=>e[0]==='navigate'),false,'Saving does not navigate');
  await success.open();await success.open();
  assert.deepEqual(success.events.find(e=>e[0]==='open'),['open','actual-session','workout','2026-11-30']);
  assert.equal(success.events.filter(e=>e[0]==='navigate').length,1,'Double tap opens once');
  const pending=harness({uploaded:false,status:'pending'});pending.effect();await pending.done();await Promise.resolve();
  await pending.open();assert.equal(pending.events.some(e=>e[0]==='open'),false);
  pending.upload();await pending.open();assert.equal(pending.events.filter(e=>e[0]==='open').length,1);
  const empty=harness({hasResult:false,status:'empty'});empty.effect();await empty.done();await Promise.resolve();await empty.open();
  assert.equal(empty.events.some(e=>e[0]==='open'),false);assert.ok(empty.events.some(e=>e[0]==='home'));
  const failure=harness({failSave:true,status:'error'});failure.effect();await failure.done().catch(()=>{});await Promise.resolve();
  assert.equal(failure.events.some(e=>e[0]==='clear'),false,'Failed save keeps local workout');
  await failure.open();assert.ok(failure.events.some(e=>e[0]==='retry'));
  failure.recover();failure.effect();await failure.done();await Promise.resolve();assert.ok(failure.events.some(e=>e[0]==='clear'));
  const animation=fs.readFileSync('src/components/workout-session/confettiDocument.ts','utf8');
  assert.equal(animation.includes('indefinite'),false);
  assert.equal((animation.match(/repeatCount=\\"1\\"/g)||[]).length,126);
  assert.equal(animation.includes('3734'),true);
  assert.equal(source.includes('RESULT_ENTRY_DELAY_MS'),false);
  console.log('PASS: explicit report entry, single completion/save, double tap, KST date, offline retry, failed save preservation, empty measurement, one-shot SVG');
})().catch(e=>{console.error(e);process.exitCode=1});
