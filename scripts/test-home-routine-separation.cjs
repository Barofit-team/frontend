const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const { test } = require('node:test');
const memory = new Map();
const storage = {
  getItem: async key => memory.get(key) ?? null,
  setItem: async (key, value) => { memory.set(key, value); },
};
function load(file, deps = {}) {
  const module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  new Function('require', 'module', 'exports', code)(id => {
    if (!(id in deps)) throw Error(`Unexpected dependency: ${id}`);
    return deps[id];
  }, module, module.exports);
  return module.exports;
}
const freshStorage = () => load('src/services/editedRoutineStorage.ts', {
  '@react-native-async-storage/async-storage': { __esModule: true, default: storage },
});
const api = freshStorage();
const { homeRoutineTarget } = load('src/components/home/homeRoutineState.ts');
const routine = (id, templateId = null, type = templateId ? 'USER' : 'TEMPLATE') => ({
  id, templateId, type, name: id, category: 'LOWER_BODY', difficulty: 'BEGINNER',
  description: null, createdAt: '2026-11-30T00:00:00Z', updatedAt: '2026-11-30T00:00:00Z',
  exercises: [{ id: `${id}-exercise`, exerciseId: 'squat', measurementType: 'REPS', sets: [{ targetReps: 10 }] }],
});
const ai = routine('ai');
const recommendation = { id: 'ai', title: 'AI 추천', routineSnapshot: ai };

test('main opens the AI snapshot unless there is a real resumable session', () => {
  assert.equal(homeRoutineTarget({ kind: 'main' }, recommendation, null).snapshot, ai);
  assert.equal(homeRoutineTarget({ kind: 'main' }, recommendation, null).origin, 'recommended');
  const paused = routine('paused', 'another-template');
  assert.equal(homeRoutineTarget({ kind: 'main' }, recommendation, paused).snapshot, paused);
});
test('edited and catalog cards open their own routine even when another workout is paused', () => {
  const edited = routine('edited', 'other');
  const paused = routine('paused', 'another');
  assert.equal(homeRoutineTarget({ kind: 'edited', routine: edited }, recommendation, paused).snapshot, edited);
  assert.equal(homeRoutineTarget({ kind: 'edited', routine: edited }, recommendation, paused).origin, 'assigned');
  const selected = { id: 'catalog', routineSnapshot: routine('catalog') };
  assert.equal(homeRoutineTarget({ kind: 'catalog', item: selected }, recommendation, paused).snapshot, selected.routineSnapshot);
  assert.equal(homeRoutineTarget({ kind: 'catalog', item: selected }, recommendation, paused).origin, 'selected');
});
test('a missing recommendation remains missing; no saved/catalog fallback is substituted', () => {
  const empty = homeRoutineTarget({ kind: 'main' }, undefined, null);
  assert.equal(empty.snapshot, undefined);
  assert.equal(empty.templateId, undefined);
  const lazy = homeRoutineTarget({ kind: 'main' }, { id: 'rec', templateId: 'template-rec' }, null);
  assert.equal(lazy.templateId, 'template-rec');
});
test('saved edits survive app restart and stay scoped to the account and selected date', async () => {
  const source = routine('template');
  const edited = routine('saved', source.id);
  await api.rememberEditedRoutine('alice', '2026-11-30', source, edited, true, { durationMinutes: 20, calories: 150 });
  const restarted = freshStorage();
  const list = await restarted.loadEditedRoutines('alice', '2026-11-30');
  assert.equal(list.length, 1);
  assert.equal(list[0].routine.id, 'saved');
  assert.equal(list[0].metrics.calories, 150);
  assert.equal((await restarted.loadEditedRoutines('bob', '2026-11-30')).length, 0);
  assert.equal((await restarted.loadEditedRoutines('alice', '2026-12-01')).length, 0);
});
test('editing a second routine preserves the first despite the single server plan/day', async () => {
  const a = routine('a'), b = routine('b');
  const ea = routine('edited-a', a.id), eb = routine('edited-b', b.id);
  await api.rememberEditedRoutine('multi', '2026-11-30', a, ea, true);
  await api.rememberEditedRoutine('multi', '2026-11-30', b, eb, true);
  assert.deepEqual((await api.loadEditedRoutines('multi', '2026-11-30', eb)).map(x => x.routine.id), ['edited-b', 'edited-a']);
  // Starting the AI routine does not erase either edit.
  await api.rememberEditedRoutine('multi', '2026-11-30', ai, ai, false);
  assert.equal((await api.loadEditedRoutines('multi', '2026-11-30', ai)).length, 2);
});
test('re-editing updates the same lineage instead of duplicating its card', async () => {
  const a = routine('a'), first = routine('a-first', 'a'), next = routine('a-next', 'a');
  await api.rememberEditedRoutine('update', '2026-11-30', a, first, true);
  await api.rememberEditedRoutine('update', '2026-11-30', first, next, true);
  const list = await api.loadEditedRoutines('update', '2026-11-30', next);
  assert.equal(list.length, 1);
  assert.equal(list[0].routine.id, 'a-next');
  assert.equal(list[0].sourceId, 'a');
});
test('catalog selection without edits is not mislabeled as an edited routine', async () => {
  const a = routine('a'), plainCopy = routine('plain-copy', 'a');
  await api.rememberEditedRoutine('plain', '2026-11-30', a, plainCopy, false);
  assert.equal((await api.loadEditedRoutines('plain', '2026-11-30', plainCopy)).length, 0);
});
test('legacy server copy can be recovered; same ID is deduplicated and server metrics are preserved', async () => {
  const edited = routine('legacy-copy', 'legacy');
  const list = await api.loadEditedRoutines('legacy-owner', '2026-11-30', edited, { durationMinutes: 12, calories: 99 });
  assert.equal(list.length, 1);
  assert.equal(list[0].metrics.calories, 99);
  await api.rememberEditedRoutine('legacy-owner', '2026-11-30', routine('legacy'), edited, true);
  assert.equal((await api.loadEditedRoutines('legacy-owner', '2026-11-30', edited)).length, 1);
});
test('concurrent successful saves cannot drop a different edited routine', async () => {
  await Promise.all(['a', 'b', 'c'].map(id => api.rememberEditedRoutine('parallel', '2026-11-30', routine(id), routine(`${id}-edit`, id), true)));
  assert.equal((await api.loadEditedRoutines('parallel', '2026-11-30')).length, 3);
});
test('corrupt local storage reports an error rather than silently erasing saved edits', async () => {
  memory.set('barofit.edited-routines.v1.corrupt.2026-11-30', '{invalid');
  await assert.rejects(() => api.loadEditedRoutines('corrupt', '2026-11-30'));
});

// Render the actual home screen with read-only hook fixtures, then exercise its card callbacks.
function renderHome({ assigned, edited = [], session = null, rec = recommendation, completed = false, completedRecord = null, stopFails = false, focused = true, pickerOpen = false } = {}) {
  const React = require('react');
  const current = { user: { id: 'viewer' } };
  const captured = [];
  const pickerChanges = [];
  const plan = assigned ? { date: '2026-11-30', routineSnapshot: assigned, title: assigned.name, exerciseCount: 99, durationMinutes: 99, calories: 999 } : null;
  const state = [null, completed, false, session, false, pickerOpen, false,
    { scope: 'viewer:2026-11-30', items: edited.map(r => ({ sourceId: r.templateId ?? r.id, routine: r })), error: false },
    { scope: 'viewer:2026-11-30', record: completedRecord, error: false }];
  let index = 0;
  const auth = Object.assign(selector => selector(current), { getState: () => current });
  const week = () => ({ weekDays: [], selectedDate: '2026-11-30', planItems: plan ? [plan] : [],
    recommendedRoutines: rec ? [rec] : [], availableRoutines: [], isLoading: false, hasLoaded: true,
    error: null, recommendationError: null, setSelectedDate() {}, loadWeeklyPlan() {} });
  const mocks = {
    react: { __esModule: true, default: React, useCallback: f => f, useEffect() {}, useRef: current => ({ current }),
      useState: initial => { const slot = index++; return [state[slot] ?? (typeof initial === 'function' ? initial() : initial), value => { if (slot === 5) pickerChanges.push(value); }]; } },
    'react/jsx-runtime': require('react/jsx-runtime'),
    'react-native': { ActivityIndicator: 'ActivityIndicator', Alert: { alert() {} }, Pressable: 'Pressable', ScrollView: 'ScrollView', Text: 'Text', View: 'View', StyleSheet: { create: s => s } },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' },
    'expo-router': { router: { push: (...args) => captured.push(['push', ...args]) }, useFocusEffect() {}, useIsFocused: () => focused },
    'expo-status-bar': { StatusBar: 'StatusBar' },
    'expo-font': { useFonts: () => [true] },
    '@/hooks/useTodayDate': { useTodayDate: () => '2026-11-30' },
    '@/constants/designTokens': load('src/constants/designTokens.ts'),
    '@/components/home/homeRoutineState': { homeRoutineTarget },
    '@/services/editedRoutineStorage': api,
    '@/services/offlineWorkout': {abandonLocalWorkout:async(...args)=>{if(stopFails)throw Error('disk unavailable');captured.push(['abandon',...args])},flushWorkoutQueue:async()=>captured.push(['flush'])},
    '@/services/routineService': { getRoutineTemplateDetail: async id => routine(id) },
    '@/services/weeklyPlanService': { estimateRoutineMetrics: () => ({ durationMinutes: 1, calories: null }) },
    '@/services/workoutSessionService': {},
    '@/services/workoutRecordService': {},
    '@/stores/useAuthStore': { useAuthStore: auth },
    '@/stores/useWeeklyPlanStore': { useWeeklyPlanStore: week },
    '@/stores/useTodayRoutineStore': { useTodayRoutineStore: { getState: () => ({ resetAllSessions:()=>captured.push(['reset']),setPlan: (...args) => captured.push(['plan', ...args]) }) } },
    '@/stores/useWorkoutDraftStore': { useWorkoutDraftStore: Object.assign(selector => selector({ draft: session ? { routineId: session.id, sessionId:'paused-session' } : null }), {getState:()=>({draft:{sessionId:'paused-session'},clearDraft:()=>captured.push(['clearDraft'])})}) },
    '@/stores/useWorkoutResultStore': { useWorkoutResultStore: { getState: () => ({ openApiSession: (...args) => captured.push(['openApiSession', ...args]) }) } },
  };
  for (const name of ['RecommendationCard', 'RoutineBrowseSection', 'RoutinePickerSheet', 'WeeklyGoalIndicator', 'WeeklyGoalNotice', 'StopWorkoutSheet']) {
    mocks[`@/components/home/${name}`] = { [name]: name };
  }
  const module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync('src/app/(tabs)/home.tsx', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  new Function('require', 'module', 'exports', code)(id => {
    if (id.startsWith('@/assets/')) return id;
    if (!(id in mocks)) throw Error(`Unexpected home dependency: ${id}`);
    return mocks[id];
  }, module, module.exports);
  const tree = module.exports.default();
  function nodes(node) {
    if (!node || typeof node !== 'object') return [];
    return Array.isArray(node) ? node.flatMap(nodes) : [node, ...nodes(node.props?.children)];
  }
  const all = nodes(tree);
  return { picker: all.find(n => n.type === 'RoutinePickerSheet').props, pickerChanges, main: all.find(n => n.type === 'RecommendationCard').props,
    stop:all.find(n=>n.type==='StopWorkoutSheet').props,browse: all.find(n => n.type === 'RoutineBrowseSection').props, captured };
}

test('actual home: an assigned USER copy never replaces the AI title, metrics or destination', async () => {
  const saved = routine('saved-custom', 'custom');
  const view = renderHome({ assigned: saved, edited: [saved], rec: { ...recommendation, exerciseCount: 3, durationMinutes: 9, calories: 30 } });
  assert.equal(view.main.heading, 'AI 추천 루틴');
  assert.equal(view.main.title, 'AI 추천');
  assert.equal(view.main.count, 3);
  assert.equal(view.main.minutes, 9);
  assert.equal(view.browse.routines.length, 1);
  view.main.onPress();
  assert.equal(view.captured[0][1], ai);
  assert.equal(view.captured[0][3], 'recommended');
  assert.deepEqual(view.captured[0][4], { durationMinutes: 9, calories: 30 });
  view.browse.onOpen(saved);
  assert.equal(view.captured[2][1], saved);
  assert.equal(view.captured[2][3], 'assigned');
});
test('actual home: a real session replaces the main card; other saved edits remain reachable', () => {
  const paused = routine('paused-user', 'paused-source'), other = routine('other-edit', 'other-source');
  const view = renderHome({ session: paused, edited: [paused, other] });
  assert.equal(view.main.heading, '사용자 지정 루틴');
  assert.equal(view.main.title, 'paused-user');
  assert.equal(view.main.badge, '진행 중');
  assert.equal(view.main.action, '운동 재개하기');
  assert.equal(view.browse.routines.length, 1);
  assert.equal(view.browse.routines[0].routine.id, other.id);
  view.main.onPress();
  assert.equal(view.captured[0][1], paused);
});
test('actual home: completion is integrated into the main card and opens the selected date record; a missing recommendation is not filled by an edit', () => {
  const saved = routine('saved', 'template');
  const completed = renderHome({ assigned: saved, edited: [saved], completed: true, completedRecord: { routineName: '실제 완료 루틴', exerciseCount: 1, durationSeconds: 45, estimatedKcal: 1 } });
  assert.equal(completed.main.heading, '오늘의 운동');
  assert.equal(completed.main.completed, true);
  assert.equal(completed.main.badge, '운동 완료');
  assert.equal(completed.main.title, '실제 완료 루틴');
  assert.equal(completed.main.count, 1);
  assert.equal(completed.main.minutes, 1);
  assert.equal(completed.main.calories, 1);
  assert.equal(completed.main.action, '리포트 보기');
  completed.main.onPress();
  assert.deepEqual(completed.captured[0], ['push', { pathname: '/record', params: { date: '2026-11-30' } }]);
  assert.equal(completed.captured.some(event => event[0] === 'plan'), false);
  const pendingRecord = renderHome({ completed: true });
  assert.equal(pendingRecord.main.title, undefined);
  assert.equal(pendingRecord.main.completed, true);
  pendingRecord.main.onPress();
  assert.equal(pendingRecord.captured[0][1].pathname, '/record');
  // When the record's sessionId is already known, "리포트 보기" opens the report directly
  // instead of only navigating to the records calendar.
  const withSession = renderHome({ assigned: saved, edited: [saved], completed: true,
    completedRecord: { routineName: '실제 완료 루틴', exerciseCount: 1, durationSeconds: 45, estimatedKcal: 1, sessionId: 'session-42', date: '2026-11-30' } });
  withSession.main.onPress();
  assert.deepEqual(withSession.captured[0], ['openApiSession', 'session-42', 'record', '2026-11-30']);
  assert.deepEqual(withSession.captured[1], ['push', '/workout-result', { dangerouslySingular: true }]);
  const missing = renderHome({ assigned: saved, edited: [saved], rec: null });
  assert.equal(missing.main.title, undefined);
  assert.equal(missing.browse.routines.length, 1);
});

// Exercise the actual persist/startSelectedRoutine functions without hooks or a real API.
function routineEntryHarness({ owner, source, draft, failSave = false }) {
  const screen = fs.readFileSync('src/app/today-routine.tsx', 'utf8');
  const persist = screen.slice(screen.indexOf('  const persist = async ('), screen.indexOf('  const startSelectedRoutine = async () =>'));
  const start = screen.slice(screen.indexOf('  const startSelectedRoutine = async () =>'), screen.indexOf('  const [replaceVisible,setReplaceVisible]'));
  const editing = load('src/components/home/routineEditing.ts');
  const result = { ...draft, id: `${source.id}-saved`, type: 'USER', templateId: source.id };
  const day = { date: '2026-11-30', routine: result, estimatedMinutes: 10, estimatedKcal: 50 };
  const events = [];
  const env = {
    owner, source, draft, date: day.date, today: day.date, origin: 'selected', expectedId: null,
    loading: false, error: null, savedWorkout: null, savingLock: { current: false },
    setGuidesVisible: visible => { if (visible) events.push('guides'); },
    setSaving() {}, setServerDay() {}, setDraft() {}, setExpectedId() {}, setLeaving() {}, disableRemovalPrevention() {},
    editableRoutine: editing.editableRoutine,
    saveDailyRoutine: async () => { events.push('server-save'); if (failSave) throw Error('server rejected'); return day; },
    assignWorkoutPlan: async () => { throw Error('unexpected assignment'); },
    getWorkoutPlanDate: async () => { throw Error('unexpected read'); },
    useAuthStore: { getState: () => ({ user: { id: owner } }) },
    useTodayRoutineStore: { getState: () => ({ setPlan() {} }) },
    useWeeklyPlanStore: { getState: () => ({ loadWeeklyPlan() {} }) },
    cachePlan: async () => {},
    estimateRoutineMetrics: () => ({ durationMinutes: 10 }),
    rememberEditedRoutine: async (...args) => { events.push('remember'); return api.rememberEditedRoutine(...args); },
    Alert: { alert() {} }, showError: error => events.push(error.message),
    router: { push: () => events.push('preparation') },
  };
  const code = ts.transpileModule(`function make(env) { const { ${Object.keys(env).join(', ')} } = env; ${persist} ${start} return { persist, startSelectedRoutine }; } module.exports = make;`, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} };
  new Function('module', code)(module);
  return { ...module.exports(env), events, result };
}

test('actual save/start: an edit is remembered after server success, before entering preparation; AI still opens independently', async () => {
  const source = routine('flow-source');
  const draft = { ...source, exercises: source.exercises.map(e => ({ ...e, sets: e.sets.map(s => ({ ...s, targetReps: 20 })) })) };
  const flow = routineEntryHarness({ owner: 'flow-owner', source, draft });
  await flow.startSelectedRoutine();
  assert.deepEqual(flow.events, ['server-save', 'remember', 'guides']);
  const saved = await api.loadEditedRoutines('flow-owner', '2026-11-30', flow.result);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].metrics.calories, 50);
  const home = renderHome({ assigned: flow.result, edited: saved.map(e => e.routine) });
  assert.equal(home.main.heading, 'AI 추천 루틴');
  home.main.onPress();
  assert.equal(home.captured[0][1], ai);
});
test('actual save: a failed API request cannot create a saved card or enter preparation', async () => {
  const source = routine('failed-source');
  const flow = routineEntryHarness({ owner: 'failure-owner', source, draft: source, failSave: true });
  await flow.startSelectedRoutine();
  assert.deepEqual(flow.events, ['server-save', 'server rejected']);
  assert.equal((await api.loadEditedRoutines('failure-owner', '2026-11-30')).length, 0);
});

test('an older saved copy stays in the list after preparation is entered without further edits', async () => {
  const legacy = routine('legacy-resume-copy', 'legacy-source');
  assert.equal((await api.loadEditedRoutines('legacy-resume-owner', '2026-11-30', legacy)).length, 1);
  await api.rememberEditedRoutine('legacy-resume-owner', '2026-11-30', legacy, legacy, false);
  assert.equal((await api.loadEditedRoutines('legacy-resume-owner', '2026-11-30', legacy)).length, 1);
  const plain = routine('known-unmodified', 'plain-source');
  await api.rememberEditedRoutine('known-plain-owner', '2026-11-30', routine('plain-source'), plain, false);
  await api.rememberEditedRoutine('known-plain-owner', '2026-11-30', plain, plain, false);
  assert.equal((await api.loadEditedRoutines('known-plain-owner', '2026-11-30', plain)).length, 0);
});

 test('home stop terminates the paused session before clearing resume state; no completion is fabricated',async()=>{
 const home=renderHome({session:routine('paused','template')});
 assert.equal(home.main.paused,true);
 await home.stop.onStop();
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(home.captured.filter(c=>['abandon','clearDraft','reset'].includes(c[0])),[['abandon','viewer','paused-session'],['clearDraft'],['reset']]);
 });

test('failed home stop keeps resume state intact',async()=>{
 const home=renderHome({session:routine('paused','template'),stopFails:true});
 home.stop.onStop();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(home.captured.some(c=>['clearDraft','reset','flush'].includes(c[0])),false);
});

function replacementHarness({confirm=true,same=false,failStop=false,changed=false}={}){
 const screen=fs.readFileSync('src/app/today-routine.tsx','utf8');
 const code=screen.slice(screen.indexOf('  const start = async () =>'),screen.indexOf('  const toggleReorder ='));
 const events=[];let reads=0;
 const env={startingLock:{current:false},savingLock:{current:false},date:'2026-11-30',today:'2026-11-30',owner:'viewer',source:{id:'new'},savedWorkout:null,
 settleStaleWorkout:async()=>null,getLocalWorkout:async()=>({sessionId:changed&&reads++?'changed':'old-session',session:{routineId:same?'new':'old'}}),
 assertDailyWorkoutAvailable:async()=>events.push('availability'),confirmReplacement:async()=>{events.push('confirm');return confirm},
 useAuthStore:{getState:()=>({user:{id:'viewer'}})},abandonLocalWorkout:async()=>{events.push('abandon');if(failStop)throw Error('stop failed')},
 useWorkoutDraftStore:{getState:()=>({clearDraft:()=>events.push('clear')})},flushWorkoutQueue:async()=>events.push('flush'),
 startSelectedRoutine:async()=>events.push('start-new'),showError:()=>events.push('error'),Alert:{alert(){}},};
 const js=ts.transpileModule(`function make(env){const {${Object.keys(env).join(',')}}=env;${code};return start;}module.exports=make;`,{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;
 const module={exports:{}};new Function('module',js)(module);return {start:module.exports(env),events};
}
test('replacement confirms before abandoning, then synchronizes before starting new routine',async()=>{
 const f=replacementHarness();await f.start();assert.deepEqual(f.events,['availability','confirm','abandon','clear','flush','start-new']);
});
test('replacement cancel preserves paused session',async()=>{
 const f=replacementHarness({confirm:false});await f.start();assert.deepEqual(f.events,['availability','confirm']);
});
test('replacement stop failure or session change prevents new workout',async()=>{
 for(const input of [{failStop:true},{changed:true}]){const f=replacementHarness(input);await f.start();assert.equal(f.events.includes('start-new'),false);assert.equal(f.events.includes('clear'),false);}
});
test('same routine resumes without replacement confirmation',async()=>{
 const f=replacementHarness({same:true});await f.start();assert.deepEqual(f.events,['availability','start-new']);
});

test('catalog details retain the picker; saved details return to home; unfocused picker stays hidden', async () => {
  const home = renderHome();
  await home.picker.onSelect({ id: 'catalog', routineSnapshot: routine('catalog') });
  assert.deepEqual(home.pickerChanges, [true]);
  assert.equal(renderHome({ pickerOpen: true, focused: false }).picker.visible, false);
  assert.equal(renderHome({ pickerOpen: true, focused: true }).picker.visible, true);
  const saved = routine('saved-custom', 'custom');
  const edited = renderHome({ edited: [saved] });
  await edited.browse.onOpen(saved);
  assert.deepEqual(edited.pickerChanges, [false]);
});
