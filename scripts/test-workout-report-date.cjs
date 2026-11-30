const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
function load(file, deps = {}) {
  const module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(`src/${file}`, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  new Function('require', 'module', 'exports', code)(id => {
    if (!(id in deps)) throw Error(`Unexpected dependency ${id}`);
    return deps[id];
  }, module, module.exports);
  return module.exports;
}
const { workoutReportTitle, reportWeekStart } = load('services/workoutReportDate.ts');
const { kstDateOfIso } = load('services/kstDate.ts');
const posture = load('services/postureScoreService.ts', {
  '@/services/reportService': {}, '@/services/workoutRecordService': {},
});
const { useWorkoutResultStore: store } = load('stores/useWorkoutResultStore.ts', { zustand: require('zustand') });
for (const tz of ['Asia/Seoul', 'UTC', 'America/Los_Angeles']) {
  process.env.TZ = tz;
  assert.equal(reportWeekStart('2026-11-29'), '2026-11-23');
  assert.equal(reportWeekStart('2026-11-30'), '2026-11-30');
  assert.equal(reportWeekStart('2027-01-01'), '2026-12-28');
  assert.equal(reportWeekStart('2026-02-30'), null);
  for (const [instant, date] of [
    ['2026-11-29T14:59:59.999Z', '2026-11-29'],
    ['2026-11-29T15:00:00Z', '2026-11-30'],
    ['2026-11-30T00:05:00+09:00', '2026-11-30'],
    ['2026-11-30T15:00:00Z', '2026-12-01'],
    ['2026-12-31T15:00:00Z', '2027-01-01'],
  ]) {
    assert.equal(kstDateOfIso(instant), date);
    assert.equal(posture.toKstDateString(instant), date);
    store.getState().openApiSession('completed-session', 'workout', kstDateOfIso(instant));
    assert.equal(store.getState().result.reportDate, date);
  }
  store.getState().openApiSession('nov30-ai', 'record', '2026-11-30');
  assert.equal(workoutReportTitle(store.getState().result.reportDate), '11월 30일 운동 리포트');
  store.getState().openApiSession('older-edited', 'record', '2026-10-03');
  assert.equal(store.getState().result.sessionId, 'older-edited');
  assert.equal(workoutReportTitle(store.getState().result.reportDate), '10월 3일 운동 리포트');
  store.getState().openApiSession('unknown-date');
  assert.equal(workoutReportTitle(store.getState().result.reportDate), '운동 리포트');
  for (const invalid of [null, undefined, '', 'broken', '2026-02-30', '2026-13-01']) {
    assert.equal(workoutReportTitle(invalid), '운동 리포트');
  }
  assert.equal(workoutReportTitle('2028-02-29'), '2월 29일 운동 리포트');
  // Exercise the real result hook with account-wide scores from another session.
  let stateIndex = 0;
  const { useWorkoutResultReport } = load('hooks/useWorkoutResultReport.ts', {
    react: { useEffect: () => {}, useMemo: fn => fn(), useState: initial => [stateIndex++ === 0 ? {
      weeklyWorkoutCount: 1,
      recentScores: [{ sessionId: 'different-session', completedAt: '2026-11-29T15:05:00.123456789Z', score: 80 },
        { sessionId: 'invalid', completedAt: 'not-a-timestamp', score: 60 }],
    } : initial, () => {}] },
    '@/services/postureScoreService': posture,
    '@/hooks/useExerciseScoreHistory': { useExerciseScoreHistory: () => ({}) },
    '@/hooks/useGeneratedReport': { useGeneratedReport: () => ({ screenParts: null }) },
    '@/hooks/useWorkoutSessionResult': { useWorkoutSessionResult: () => ({ result: null,
      screenParts: { summary: { completedSets: 1, totalReps: 10 }, exercises: [] } }) },
    '@/services/reportService': {}, '@/services/workoutRecordService': {},
  });
  assert.deepEqual(useWorkoutResultReport('selected-session').view.recentScores, [{date: '2026-11-30', score: 80}]);
}
// Verify both entry points supply their own date, and the screen never derives its title from scores/current time.
const record = fs.readFileSync('src/app/(tabs)/record.tsx', 'utf8');
assert.match(record, /openApiSession\(record.sessionId, 'record', record.date\)/);
const completion = fs.readFileSync('src/app/workout-session.tsx', 'utf8');
assert.match(completion, /reportDate: kstDateOfIso\(current.session.endedAt\)/);
assert.match(completion, /openApiSession\(result.sessionId, 'workout', result.reportDate\)/);
const screen = fs.readFileSync('src/app/workout-result.tsx', 'utf8');
assert.match(screen, /workoutReportTitle\(storeResult/);
assert.doesNotMatch(screen, /recentScores\?\.at|const now = new Date/);
console.log('PASS: report date/session pairing, missing/invalid dates, KST midnight/month/year boundaries, 3 device timezones, recent-score conversion and entry-point wiring');
