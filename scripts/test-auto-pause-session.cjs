/**
 * F04 자동 일시정지 2·3단계 통합 테스트
 *  - 2단계: 인식 이탈(LOST) 시 실제 세션 타이머 정지·남은 시간 보존
 *  - 3단계: Figma 자동 일시정지 화면(AutoPauseOverlay) → 재인식 → 복귀 5초(실제 SessionStage PhaseTimer) → 재개
 *
 * 하니스는 test-m10-session-stall.cjs 기반. 실제 코드로 실행:
 *  - workout-session.tsx, SessionStage.tsx(복귀 카운트다운 포함), PhaseTimer.tsx, useCountdown.ts, sessionFlow.ts,
 *    posePipeline.ts + @barofit/pose 실제 ExerciseSessionController·분석기, offlineWorkout.ts
 * 표시 전용 stub(props 기록): AutoPauseOverlay, SessionHud, SessionStatusPill, PauseView, StopConfirmSheet
 * 테스트 전용:
 *  - 07-A: 이탈·복귀 판정은 실제 ExerciseSessionController가 한다. 하니스는 카메라 프레임 내용만 바꾼다
 *    (testTracking.user 'lost' → 사람 미검출 landmarks [], 그 외 → 33관절이 보이는 프레임, feedFrames=false → 카메라 콜백 중단).
 *    프레임·watchdog 시각은 services/sessionClock 대신 mock.timers의 Date.now()를 쓴다. 상태 전환·타이머·복귀 카운트다운은 구현하지 않는다.
 *  - AppState 리스너 수집(백그라운드), AsyncStorage.setItem 대기 게이트(세트 완료 저장 경합 재현)
 */
'use strict';
const { describe, test, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const nodeCrypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const nm = (p) => path.join(ROOT, 'node_modules', p);
const ts = require(nm('typescript'));

// ---------- 네트워크 차단 ----------
const network = { attempts: [] };
global.fetch = async (url) => { network.attempts.push(String(url)); throw new Error('NETWORK_BLOCKED'); };
global.WebSocket = class { constructor(url) { network.attempts.push(String(url)); throw new Error('NETWORK_BLOCKED'); } };
global.__DEV__ = false;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const React = require(nm('react'));
const { createRoot } = require(nm('react-dom/client'));
const { create } = require(nm('zustand'));
const { act } = React;

// ---------- 호스트 요소 없는 최소 DOM 컨테이너 ----------
const fakeWindow = { HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {} };
const fakeDocument = {
  nodeType: 9, defaultView: fakeWindow, activeElement: null, documentElement: {},
  addEventListener() {}, removeEventListener() {},
  createElement() { throw new Error('HARNESS: 호스트 요소가 생성되면 안 됩니다'); },
  createTextNode() { throw new Error('HARNESS: 텍스트 노드가 생성되면 안 됩니다'); },
};
// react-dom이 이벤트 우선순위 계산에 window.event를 읽는다. document는 넣지 않아 canUseDOM=false 유지
global.window = fakeWindow;
function makeContainer() {
  return { nodeType: 1, tagName: 'DIV', nodeName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml',
    ownerDocument: fakeDocument, textContent: '', firstChild: null,
    addEventListener() {}, removeEventListener() {}, appendChild() {}, removeChild() {} };
}

// ---------- 기록용 mock ----------
const ui = { stage: null, camera: null, completeRenders: 0, view: null, overlay: null, hud: null };
/** TTS 호출 기록(8단계 TTS 테스트 전용). 기존 테스트는 읽지 않는다 */
const ttsLog = [];
const alerts = [];
const nav = [];
let routeParams = {};
const disk = new Map();
const appStateListeners = new Set();
/** 테스트 전용 카메라 프레임 내용. 'lost'면 사람 미검출 프레임(landmarks []), 그 외에는 관절이 보이는 프레임 (07-A: Controller가 판정) */
const testTracking = { user: null };
/** 설정되면 AsyncStorage.setItem이 해제될 때까지 대기 (세트 완료 저장 경합 재현용) */
let diskGate = null;
/** 08-3: 다음 N번의 기기 저장(setItem)을 실패시킨다(저장 공간 부족 등 로컬 저장 실패 재현) */
let diskFailures = 0;

const passthrough = ({ children }) => children ?? null;
const nothing = () => null;
const mocks = {
  '../../assets/audio/session_start.wav': 1,
  'react-native': {
    View: passthrough, Text: nothing, Pressable: nothing,
    StyleSheet: { create: (s) => s, absoluteFill: {} },
    Alert: { alert: (title, message, buttons) => { alerts.push({ title, message, buttons }); } },
    AppState: { addEventListener: (type, fn) => { appStateListeners.add(fn); return { remove() { appStateListeners.delete(fn); } }; } },
    BackHandler: { addEventListener: () => ({ remove() {} }) },
  },
  'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) },
  'expo-router': {
    router: { canGoBack: () => true, back: () => nav.push('back'), replace: (to) => nav.push(`replace:${to}`) },
    useLocalSearchParams: () => routeParams,
  },
  'expo-status-bar': { StatusBar: nothing },
  'expo-crypto': { randomUUID: () => nodeCrypto.randomUUID() },
  '@react-native-async-storage/async-storage': {
    __esModule: true,
    default: { getItem: async (k) => disk.get(k) ?? null, setItem: async (k, v) => { if (diskGate) await diskGate.promise; if (diskFailures > 0) { diskFailures -= 1; throw new Error('HARNESS: 기기 저장 실패'); } disk.set(k, v); } },
  },
};

class ApiError extends Error {
  constructor(status, code = 'NETWORK_ERROR', detail = 'offline') { super(detail); this.status = status; this.code = code; }
}
const stores = {
  auth: create(() => ({ user: { id: 'user-0' } })),
  tts: create(() => ({
    socketStatus: 'disconnected',
    feedbackMessages: {
      HIP_DROP: '골반이 내려가지 않도록 몸통을 곧게 유지해 주세요.',
      SQUAT_SHALLOW: '가능한 범위에서 조금 더 깊게 움직여 주세요.',
    },
    setFeedbackMessages: () => {},
    sendCoachEvent: () => false,
    playSpeech: () => {},
    stop: () => {},
    awaitReply: (type, limits, next) => next(),
  })),
  today: create(() => ({ sessions: [], routineSnapshot: null })),
  result: create(() => ({ openApiSession: () => {} })),
};
const sourceMocks = {
  'services/aiFailureTelemetry': { reportAiFailure() {}, flushAiFailures: async () => {}, clearAiFailures() {} },
  'utils/devLog': { devLog() {}, devWarn() {} },
  // 07-A: Controller 시간축. 실제 앱은 performance.now(), 테스트는 mock.timers가 제어하는 Date.now()로 프레임·watchdog을 같은 축에 둔다
  'services/sessionClock': { sessionNow: () => Date.now(), SESSION_WATCHDOG_MS: 100 },
  'components/workout-preparation/palette': { PrepColors: { cameraBackground: '#000' } },
  'components/workout-session/sessionPalette': { SessionColors: { base: '#000' } },
  // 실제 SessionStage(복귀 5초 PhaseTimer 포함)를 실행하고 props만 기록. 표시 전용 하위 컴포넌트만 기록용 stub
  'components/workout-session/SessionStage': {
    SessionStage: (props) => {
      ui.stage = props; ui.view = 'stage';
      return load(path.join(SRC, 'components/workout-session/SessionStage.tsx')).SessionStage(props);
    },
  },
  'components/workout-session/AutoPauseOverlay': { AutoPauseOverlay: (props) => { ui.overlay = props; ui.view = 'overlay'; return null; } },
  'components/workout-session/SessionHud': { SessionHud: (props) => { ui.hud = props.content; return null; } },
  'components/workout-session/SessionStatusPill': { SessionStatusPill: (props) => { ui.pill = props; return null; } },
  'components/workout-session/PauseView': { PauseView: () => null },
  'components/workout-session/StopConfirmSheet': { StopConfirmSheet: () => null },
  'components/workout-session/ExerciseCameraArea': { ExerciseCameraArea: (props) => { ui.camera = props; return null; } },
  'components/workout-session/WorkoutCompleteView': { WorkoutCompleteView: () => { ui.completeRenders += 1; return null; } },
  'services/api': { ApiError, apiFetch: async (p) => { network.attempts.push(`apiFetch:${p}`); throw new ApiError(0); } },
  'services/ttsService': { connectSessionCoach: async () => { throw new Error('offline'); }, playLocalMp3: async (asset, text, canPlay) => { ttsLog.push({ op: 'mp3', asset, text, canPlay }); } },
  'stores/useAuthStore': { useAuthStore: stores.auth },
  'stores/useTtsStore': { useTtsStore: stores.tts },
  'stores/useTodayRoutineStore': { useTodayRoutineStore: stores.today },
  'stores/useWorkoutResultStore': { useWorkoutResultStore: stores.result },
};
const realSources = new Set([
  'app/workout-session',
  'components/workout-session/PhaseTimer', 'components/workout-session/useCountdown',
  'components/workout-session/sessionFlow', 'components/workout-session/sessionConfig',
  'components/workout-session/sessionProgress',
  // 이슈 #96: 준비 안내 음성 선정 규칙
  'components/workout-session/sessionAnnouncement',
  'services/offlineWorkout', 'services/workoutSessionService', 'services/posePipeline',
  'services/poseCoaching', 'services/poseExerciseIds', 'stores/useWorkoutDraftStore',
  // 08-2: KST 날짜 경계·이어하기 위치
  'services/kstDate', 'components/workout-session/sessionResume',
  // 3-1a: 준비 화면 readiness 훅(실제 @barofit/pose CameraReadiness 사용)
  'hooks/useCameraReadiness',
]);
const realPackages = {
  react: () => require(nm('react')),
  'react/jsx-runtime': () => require(nm('react/jsx-runtime')),
  zustand: () => require(nm('zustand')),
  '@barofit/pose': () => poseModule,
};

// 실제 분석기. breakContinuity 호출 횟수만 기록하고 원래 동작을 그대로 실행
const poseModule = require(nm('@barofit/pose/runtime/index.js'));
// 07-A: Controller 인스턴스별 pushFrame·tick 호출 기록 (원래 동작 그대로). 분석기 이중 호출·잔존 watchdog 검증용
const controllerLog = { instances: [], frames: new Map(), ticks: new Map() };
{
  const proto = poseModule.ExerciseSessionController.prototype;
  const pushFrame = proto.pushFrame, tick = proto.tick;
  proto.pushFrame = function (...args) {
    if (!controllerLog.frames.has(this)) { controllerLog.instances.push(this); controllerLog.frames.set(this, 0); }
    controllerLog.frames.set(this, controllerLog.frames.get(this) + 1);
    return pushFrame.apply(this, args);
  };
  proto.tick = function (...args) { controllerLog.ticks.set(this, (controllerLog.ticks.get(this) ?? 0) + 1); return tick.apply(this, args); };
}
const analyzerCalls = { count: 0 };
const breakCalls = [];
for (const name of ['SquatAnalyzer', 'PlankAnalyzer']) {
  const proto = poseModule[name].prototype;
  const original = proto.breakContinuity;
  proto.breakContinuity = function (...args) { breakCalls.push(`${name}:${args[0]}`); return original.apply(this, args); };
}
/**
 * 3-1b 테스트 전용: 실제 분석기 출력의 count/holdSeconds만 지정한 값으로 덮어쓴다(null이면 실제 출력 그대로).
 * 측정 알고리즘을 흉내 내지 않으며, 화면·세트 종료가 두 값을 어떻게 쓰는지만 검증한다.
 */
const testMeasure = { value: null, summary: null };
for (const name of ['SquatAnalyzer', 'PlankAnalyzer', 'MountainClimberAnalyzer']) {
  const proto = poseModule[name].prototype;
  const original = proto.pushFrame;
  proto.pushFrame = function (...args) {
    analyzerCalls.count += 1;
    const output = original.apply(this, args);
    return testMeasure.value ? { ...output, ...testMeasure.value } : output;
  };
  // 3-1c 테스트 전용: 세트 종료 요약(set.completed summary)의 count/holdSeconds만 지정 (null이면 실제 요약 그대로)
  const originalFinish = proto.finish;
  proto.finish = function (...args) {
    const events = originalFinish.apply(this, args);
    if (!testMeasure.summary) return events;
    return events.map((e) => (e.type === 'set.completed' ? { ...e, summary: { ...e.summary, ...testMeasure.summary } } : e));
  };
}

// ---------- TypeScript 소스 로더 ----------
const cache = new Map();
function resolveSource(spec, from) {
  let base;
  if (spec.startsWith('@/')) base = path.join(SRC, spec.slice(2));
  else if (spec.startsWith('.')) base = path.resolve(path.dirname(from), spec);
  else return null;
  for (const ext of ['.ts', '.tsx', '/index.ts', '/index.tsx']) if (fs.existsSync(base + ext)) return base + ext;
  throw new Error(`HARNESS: 소스를 찾을 수 없음 ${spec}`);
}
function load(file) {
  if (cache.has(file)) return cache.get(file).exports;
  const output = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    fileName: file,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  const module = { exports: {} };
  cache.set(file, module);
  const localRequire = (spec) => {
    if (Object.prototype.hasOwnProperty.call(mocks, spec)) return mocks[spec];
    if (Object.prototype.hasOwnProperty.call(realPackages, spec)) return realPackages[spec]();
    const resolved = resolveSource(spec, file);
    if (!resolved) throw new Error(`HARNESS: 예상하지 못한 의존성 ${spec}`);
    const key = path.relative(SRC, resolved).replace(/\.(tsx|ts)$/, '').split(path.sep).join('/');
    if (Object.prototype.hasOwnProperty.call(sourceMocks, key)) return sourceMocks[key];
    if (!realSources.has(key)) throw new Error(`HARNESS: 허용하지 않은 소스 의존성 ${key}`);
    return load(resolved);
  };
  new Function('require', 'module', 'exports', output)(localRequire, module, module.exports);
  return module.exports;
}
const src = (rel) => load(path.join(SRC, rel));
const WorkoutSessionScreen = src('app/workout-session.tsx').default;
const offline = src('services/offlineWorkout.ts');
const { createExerciseAnalyzer } = src('services/posePipeline.ts');
const { useWorkoutDraftStore } = src('stores/useWorkoutDraftStore.ts');
const { START_COUNTDOWN_SECONDS, EXERCISE_DURATION_SECONDS, RESUME_COUNTDOWN_SECONDS } = src('components/workout-session/sessionConfig.ts');

// ---------- 시나리오 도구 ----------
let owner = 'user-0';
let ownerSeq = 0;
let frameClock = 0;
let feedFrames = false;

function routine({ exerciseId, measurementType, sets }) {
  const exercise = {
    id: nodeCrypto.randomUUID(), exerciseId, name: exerciseId, measurementType, order: 1,
    preparation: '', instructions: '', precautions: '', introTtsText: '',
    sets: sets.map((s, i) => ({ id: nodeCrypto.randomUUID(), order: i + 1, targetReps: s.reps ?? null,
      targetDurationSeconds: s.seconds ?? null, weightKg: 0, restSeconds: s.rest ?? 10 })),
  };
  const snapshot = { id: nodeCrypto.randomUUID(), name: 'M10', description: null, difficulty: 'BEGINNER', type: 'USER',
    templateId: null, category: null, exercises: [exercise], createdAt: '2026-11-23T00:00:00Z', updatedAt: '2026-11-23T00:00:00Z' };
  const first = exercise.sets[0];
  const sessions = [{ id: exercise.id, exerciseId, name: exerciseId, partAndLevel: '', sets: exercise.sets.length,
    defaultSets: exercise.sets.length, reps: (measurementType === 'DURATION' ? first.targetDurationSeconds : first.targetReps) ?? 0,
    defaultReps: 0, restSeconds: first.restSeconds, measurementType }];
  return { snapshot, sessions, exercise };
}

async function settle() {
  for (let i = 0; i < 6; i += 1) await act(async () => { await new Promise((r) => setImmediate(r)); });
}
/**
 * 07-A: 프레임 1개 주입. 기본은 33개 관절이 모두 보이는 프레임(Controller 관측 가능 → 300ms 안정 후 측정).
 * bodyVisible = false면 사람 미검출(landmarks [])로 Controller가 이탈로 판정한다. 측정값은 기존처럼 testMeasure로만 지정한다.
 */
const VISIBLE_BODY = () => Array.from({ length: 33 }, () => [0.5, 0.5, 0, 1, 1]);
let bodyVisible = true;
function pushEmptyFrame() {
  if (!feedFrames || !ui.camera?.onPoseFrame) return;
  frameClock += 100;
  ui.camera.onPoseFrame({ timestampMs: frameClock, width: 480, height: 640, landmarks: bodyVisible && testTracking.user !== 'lost' ? VISIBLE_BODY() : [] }, { frameId: frameClock, inferenceMs: 1 });
}
/** 가짜 시계를 250ms씩 진행. feedFrames면 단계마다 빈 관절 프레임(사람 미검출)을 넣는다. */
async function advance(ms) {
  for (let t = 0; t < ms; t += 250) {
    // 125ms 간격 프레임(Controller 프레임 공백 기준 400ms 미만). 시계 진행 총량은 기존과 같다
    await act(async () => { pushEmptyFrame(); mock.timers.tick(125); pushEmptyFrame(); mock.timers.tick(125); });
    await settle();
  }
}
async function mount(params = {}) {
  routeParams = params;
  ui.stage = null; ui.camera = null;
  const root = createRoot(makeContainer());
  liveRoots.add(root);
  await act(async () => { root.render(React.createElement(WorkoutSessionScreen)); });
  await settle();
  assert.ok(ui.stage, 'HARNESS: 세션 화면(SessionStage)이 준비되지 않았습니다');
  return root;
}
const liveRoots = new Set();
async function unmount(root) { liveRoots.delete(root); await act(async () => { root.unmount(); }); await settle(); }
async function startWith(fixture) {
  stores.today.setState({ sessions: fixture.sessions, routineSnapshot: fixture.snapshot });
  const root = await mount();
  assert.equal(ui.stage.phase.kind, 'countdown', 'HARNESS: 시작 카운트다운이 아닙니다');
  await advance(START_COUNTDOWN_SECONDS * 1000 + 250);
  assert.equal(ui.stage.phase.kind, 'exercising', 'HARNESS: 운동 단계로 넘어가지 않았습니다');
  return root;
}
const stallAlerts = () => alerts.filter((a) => a.title === '자세 측정 연결 대기');
/** 실제 SessionStage처럼: 탭 잠금(400ms) 이후 재개 → 5초 카운트다운 → onFinishResume */
async function resumeLikeUser() {
  await advance(500);
  await act(async () => { ui.stage.onPressResume(); });
  await settle();
  assert.equal(ui.stage.pause, 'resuming', 'HARNESS: 재개 카운트다운 상태가 아닙니다');
  await advance(RESUME_COUNTDOWN_SECONDS * 1000 + 250); // 실제 SessionStage의 복귀 PhaseTimer가 onFinishResume 호출
  assert.ok(!(ui.view === 'stage' && ui.stage.pause === 'resuming'), 'HARNESS: 재개 카운트다운이 끝나지 않았습니다');
}
/**
 * 07-A: Controller가 있는 세트의 수동 재개. 재개 버튼 → Controller resume(재인식 안정 300ms → 5초 countdown → active).
 * 그동안 카메라 프레임(같은 자세)을 계속 공급해야 재개된다. FE 5초 표시는 Controller countdown 진입 시점에 시작하고 확정 권한은 없다
 */
async function resumeWithFrames(make, width = 1000, height = 1000) {
  await advance(500);
  await act(async () => { ui.view = null; ui.stage.onPressResume(); });
  await settle();
  // Controller countdown 전에는 기존 이탈(재인식 대기) 화면, countdown부터 기존 5초 재개 화면
  assert.ok(ui.view === 'overlay' || (ui.view === 'stage' && ui.stage.pause === 'resuming'), 'HARNESS: 재개 상태가 아닙니다');
  await feedStatic(make, 300 + RESUME_COUNTDOWN_SECONDS * 1000 + 300, width, height);
  assert.ok(ui.view === 'stage' && ui.stage.pause === 'none', 'HARNESS: Controller active로 재개되지 않았습니다');
}
async function localSession() { return (await offline.getLocalWorkout(owner))?.session ?? null; }
async function storedQueue() { return JSON.parse(disk.get(`barofit.workout.v1.${owner}`) ?? '{"queue":[]}').queue; }


beforeEach(() => {
  mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'], now: Date.parse('2026-11-23T03:00:00Z') });
  ownerSeq += 1; owner = `ap-user-${ownerSeq}`;
  stores.auth.setState({ user: { id: owner } });
  useWorkoutDraftStore.setState({ draft: null });
  alerts.length = 0; nav.length = 0; ui.completeRenders = 0; feedFrames = false; frameClock = 0;
  ui.view = null; ui.overlay = null; ui.hud = null;
  testTracking.user = null; bodyVisible = true; warmedPhaseId = null; breakCalls.length = 0; diskGate = null; diskFailures = 0;
  controllerLog.instances.length = 0; controllerLog.frames.clear(); controllerLog.ticks.clear(); analyzerCalls.count = 0;
});
// 실패한 테스트가 화면을 남겨 다음 테스트에 영향 주지 않도록 정리
afterEach(async () => { for (const root of [...liveRoots]) await unmount(root); diskGate = null; mock.timers.reset(); });

const SQUAT_60 = () => routine({ exerciseId: 'squat', measurementType: 'REPS', sets: [{ reps: 12 }, { reps: 12 }] });
const PLANK_60 = () => routine({ exerciseId: 'plank', measurementType: 'DURATION', sets: [{ seconds: 60 }, { seconds: 60 }] });
const PLANK_20 = () => routine({ exerciseId: 'plank', measurementType: 'DURATION', sets: [{ seconds: 20 }, { seconds: 20 }] });
// 분석기를 연결하지 않는 종목(DURATION). 06 이후 23종 모두 supported이므로 V15 이전 DURATION 플러터킥 snapshot(계약 충돌)을 쓴다.
// conflict는 not_implemented와 같은 기존 M10 미지원 경로(분석기 미연결)를 탄다
const UNSUPPORTED = () => routine({ exerciseId: 'flutter-kick', measurementType: 'DURATION', sets: [{ seconds: 20 }] });

/** 현재 화면에 표시된 운동 타이머 남은 시간 (자동 일시정지 화면이면 그 화면의 운동 상태 값) */
const remaining = () => (ui.view === 'overlay' ? ui.overlay.alternate.seconds : ui.stage.remainingSeconds);
const isAutoPauseScreen = () => ui.view === 'overlay';
const isAutoResumeScreen = () => ui.view === 'stage' && ui.stage.pause === 'resuming' && ui.hud?.title === '복귀';
const position = () => ({ id: ui.stage.phase.id, kind: ui.stage.phase.kind, exerciseIndex: ui.stage.phase.exerciseIndex, set: ui.stage.phase.set });
/** 프레임 1개 주입 (시계는 진행하지 않음) */
/** 07-A: 세트의 첫 측정 전 Controller 안정화(300ms). 같은 자세 프레임 4개를 100ms 간격으로(생성기 시간은 고정, 시계·타이머만 진행) */
const WARM_FRAMES = 4;
let warmedPhaseId = null;
async function warmUpVisible() {
  const id = ui.stage?.phase?.id;
  if (id === undefined || id === warmedPhaseId || testTracking.user === 'lost' || !bodyVisible) return;
  warmedPhaseId = id;
  for (let i = 0; i < WARM_FRAMES; i += 1) {
    await act(async () => { const f = feedFrames; feedFrames = true; pushEmptyFrame(); feedFrames = f; mock.timers.tick(100); });
  }
  await settle();
}
/**
 * 프레임 1개 주입. 세트 첫 주입이면 Controller 안정화 프레임을 먼저 넣는다.
 * 07-A: FE가 콜백 시각(sessionNow)으로 프레임을 찍으므로 같은 시각 프레임은 Controller가 중복으로 무시한다 → 10ms 진행 후 주입
 */
async function pushOneFrame() { await warmUpVisible(); await act(async () => { mock.timers.tick(10); const f = feedFrames; feedFrames = true; pushEmptyFrame(); feedFrames = f; }); await settle(); }
async function signal(user) { testTracking.user = user; await pushOneFrame(); }
async function emitAppState(state) { await act(async () => { for (const fn of [...appStateListeners]) fn(state); }); await settle(); }
async function draftRemaining() { return (await offline.getLocalWorkout(owner)).draft.remainingSeconds; }

/**
 * 07-A: 60초 운동 시작 → 21초 정상 관측 → 사람 미검출 프레임 2초 → Controller auto_paused(2초 이탈 확정).
 * 2초 동안(recognition_lost)은 측정만 차단되고 타이머는 계속 흐르므로 자동 일시정지 시점은 23초(남은 37초)다
 */
async function loseAt23s(fixture = SQUAT_60()) {
  const root = await startWith(fixture);
  testTracking.user = 'present'; feedFrames = true;
  await advance(21 * 1000);
  assert.equal(remaining(), 39, 'HARNESS: 21초 진행 후 39초여야 합니다');
  assert.equal(breakCalls.length, 0, 'HARNESS: 정상 관측 중 측정이 끊기면 안 됩니다');
  const before = position();
  const revision = (await localSession()).revision;
  testTracking.user = 'lost';
  await advance(1750);
  assert.ok(!isAutoPauseScreen(), 'HARNESS: 2초 전에는 자동 일시정지가 아닙니다');
  await advance(250);
  assert.ok(isAutoPauseScreen(), 'HARNESS: 2초 이탈 확정 → 자동 일시정지');
  return { root, before, revision, frozen: remaining() };
}
/** 사람 재검출 → Controller 300ms 안정화 → countdown 진입(기존 복귀 화면 5초 표시 시작) */
async function recoverToCountdown() {
  testTracking.user = 'present'; feedFrames = true;
  await advance(500);
  assert.ok(isAutoResumeScreen(), 'HARNESS: Controller countdown → 기존 복귀 화면');
}

// ---------------------------------------------------------------------
// 07-A: 자동 일시정지 판정 주체 = ExerciseSessionController. 화면·타이머는 기존 UI에 상태만 매핑
//  - 사람 미검출 프레임(testTracking 'lost' → landmarks []) 또는 카메라 콜백 중단(watchdog)으로 실제 이탈을 만든다
// ---------------------------------------------------------------------
describe('2단계 — LOST 시 타이머 정지와 남은 시간 보존 (3단계 화면 반영)', () => {
  test('LOST(2초 이탈 확정): 타이머 정지, 37초 보존, 30초 경과에도 유지, 운동·세트·phase 유지, 체크포인트 37초', async () => {
    const { root, before, frozen } = await loseAt23s();
    assert.equal(frozen, 37);
    assert.deepEqual(breakCalls, ['SquatAnalyzer:measurement_unavailable'], '이탈 시 Controller가 AI 연속성 끊기 1회');
    await advance(30 * 1000); // 계속 미검출
    assert.equal(remaining(), 37, '30초가 지나도 37초 유지');
    assert.deepEqual(position(), before);
    assert.equal(breakCalls.length, 1, '이탈이 이어져도 중복 끊기 없음');
    const local = await offline.getLocalWorkout(owner);
    assert.equal(local.sessionId, local.draft.sessionId);
    assert.deepEqual([local.draft.phase, local.draft.exerciseIndex, local.draft.set, local.draft.remainingSeconds], ['exercising', 0, 1, 37]);
    assert.equal(alerts.length, 0);
    await unmount(root);
  });

  test('AI 결과·세트 결과를 만들지 않고, 서버 상태·revision을 바꾸지 않는다', async () => {
    const { root, revision } = await loseAt23s();
    await advance(60 * 1000);
    const session = await localSession();
    assert.equal(session.sets.length, 0);
    assert.equal((await storedQueue()).filter((i) => i.kind === 'pose').length, 0);
    assert.equal(session.status, 'ACTIVE');
    assert.equal(session.revision, revision);
    await unmount(root);
  });

  test('2초 미만 이탈: 측정 즉시 차단(이탈 중 값 반영 안 됨), 자동 일시정지·타이머 정지 없음, 재검출 후 측정 재개·누적 유지', async () => {
    const root = await startWith(SQUAT_60());
    testTracking.user = 'present'; feedFrames = true; testMeasure.value = { count: 3, holdSeconds: null };
    await advance(5 * 1000);
    assert.equal(ui.stage.currentReps, 3);
    const before = remaining();
    testTracking.user = 'lost'; testMeasure.value = { count: 4, holdSeconds: null };
    await advance(1500);
    assert.ok(!isAutoPauseScreen(), '2초 전 복구 → 자동 일시정지 없음');
    assert.equal(ui.stage.currentReps, 3, '이탈 중 프레임은 분석기로 가지 않음');
    assert.ok(remaining() < before, 'recognition_lost 동안 타이머는 계속');
    testTracking.user = 'present';
    await advance(1000);
    assert.equal(ui.stage.currentReps, 4, '재검출·안정화 후 같은 분석기로 측정 재개');
    assert.ok(!isAutoPauseScreen());
    assert.deepEqual(breakCalls, ['SquatAnalyzer:measurement_unavailable'], '미완료 동작만 끊고 완료 횟수는 분석기가 유지');
    testMeasure.value = null;
    await unmount(root);
  });

  test('카메라 콜백 중단(zero-frame): watchdog이 400ms 공백을 이탈로 보고 2초 후 자동 일시정지, 타이머 보존', async () => {
    const root = await startWith(SQUAT_60());
    testTracking.user = 'present'; feedFrames = true;
    await advance(10 * 1000);
    feedFrames = false; // 카메라 콜백 자체가 멈춤 (마지막 프레임은 125ms 전)
    await advance(1750);
    assert.ok(!isAutoPauseScreen(), '마지막 프레임 시각부터 2초 전');
    await advance(250);
    assert.ok(isAutoPauseScreen(), '마지막 프레임 시각부터 2초 → 자동 일시정지 (프레임 없이 watchdog만으로)');
    const frozen = remaining();
    await advance(20 * 1000);
    assert.equal(remaining(), frozen, '프레임이 없어도 타이머 정지 유지');
    assert.deepEqual(breakCalls, ['SquatAnalyzer:measurement_unavailable']);
    assert.equal(alerts.length, 0, 'M10 안내가 아님');
    await unmount(root);
  });

  test('세트 시작부터 프레임 0개: Controller가 시작 전이라 자동 일시정지 없음, 타이머 진행(기존 M10 경로)', async () => {
    const root = await startWith(SQUAT_60());
    await advance(30 * 1000);
    assert.equal(breakCalls.length, 0);
    assert.equal(remaining(), 30);
    assert.ok(!isAutoPauseScreen());
    await unmount(root);
  });

  test('분석기 미연결 종목(계약 충돌): 사람이 사라져도 Controller가 없어 자동 일시정지 대상이 아니다 (M10 기존 동작 유지)', async () => {
    const root = await startWith(UNSUPPORTED());
    testTracking.user = 'lost'; feedFrames = true;
    await advance(10 * 1000);
    assert.equal(remaining(), 10);
    assert.ok(!isAutoPauseScreen());
    await unmount(root);
  });
});

// ---------------------------------------------------------------------
describe('07-A — ExerciseSessionController lifecycle · 프레임당 측정 1회 · watchdog 정리', () => {
  test('L1. 세트당 Controller 1개, 분석기는 Controller만 호출: active 프레임마다 정확히 1회(이중 측정 없음)', async () => {
    const root = await startWith(SQUAT_60());
    testTracking.user = 'present'; feedFrames = true;
    await advance(5 * 1000);
    assert.equal(controllerLog.instances.length, 1, '렌더마다 새로 만들지 않음');
    const frames = controllerLog.frames.get(controllerLog.instances[0]);
    assert.ok(frames >= 38, `카메라 프레임이 Controller로 전달 (${frames})`);
    // 안정화(300ms) 전 프레임은 측정하지 않고, 이후 모든 프레임은 분석기로 1회씩
    assert.ok(analyzerCalls.count > 0 && analyzerCalls.count <= frames && frames - analyzerCalls.count <= 4,
      `분석기 호출 ${analyzerCalls.count} ≤ Controller 프레임 ${frames} (차이 = 안정화 프레임)`);
    const before = analyzerCalls.count;
    await act(async () => { mock.timers.tick(10); pushEmptyFrame(); }); await settle();
    assert.equal(analyzerCalls.count, before + 1, '프레임 1개 = 분석기 1회');
    await unmount(root);
  });

  test('L2. 수동 일시정지 중에도 카메라 프레임은 Controller로 계속(관측), 분석기 측정은 0회, 자동 재개 없음', async () => {
    const root = await startWith(SQUAT_60());
    testTracking.user = 'present'; feedFrames = true;
    await advance(3 * 1000);
    await act(async () => { ui.stage.onPressMenu(); }); await settle();
    const ctl = controllerLog.instances[0];
    const frames0 = controllerLog.frames.get(ctl), calls0 = analyzerCalls.count;
    await advance(5 * 1000);
    assert.ok(controllerLog.frames.get(ctl) - frames0 >= 38, '일시정지 중에도 Controller 관측');
    assert.equal(analyzerCalls.count, calls0, '일시정지 중 분석기 측정 없음');
    assert.equal(ui.stage.pause, 'paused');
    await unmount(root);
  });

  test('L3. 세트 전환: 이전 세트 Controller·watchdog 잔존 없음, 다음 세트는 새 Controller(카운트·상태 carry-over 없음)', async () => {
    const root = await startWith(routine({ exerciseId: 'squat', measurementType: 'REPS', sets: [{ reps: 3, rest: 10 }, { reps: 3 }] }));
    testTracking.user = 'present'; feedFrames = true; testMeasure.value = { count: 3 }; testMeasure.summary = { count: 3 };
    await advance(1000);
    assert.equal(ui.stage.phase.kind, 'resting', '1세트 완료');
    const first = controllerLog.instances[0];
    const ticks0 = controllerLog.ticks.get(first) ?? 0;
    testMeasure.value = null; testMeasure.summary = null; feedFrames = false;
    await advance(5 * 1000);
    assert.equal(controllerLog.ticks.get(first) ?? 0, ticks0, '휴식 중 이전 세트 watchdog 없음');
    for (let i = 0; i < 80 && !(ui.stage.phase.kind === 'exercising' && ui.stage.phase.set === 2); i += 1) await advance(250);
    assert.equal(ui.stage.phase.set, 2);
    await advance(3 * 1000); // 2세트: 프레임 없음 → 새 Controller 없음, 이전 Controller watchdog도 없음
    assert.equal(controllerLog.ticks.get(first) ?? 0, ticks0, '다음 세트에서도 이전 watchdog 없음');
    assert.equal(controllerLog.instances.length, 1, '프레임이 오기 전에는 새 Controller를 만들지 않음');
    assert.ok(!isAutoPauseScreen(), '이전 세트 상태를 이어받지 않음');
    assert.equal(ui.stage.currentReps, null, '이전 세트 측정값 초기화');
    feedFrames = true;
    await advance(1000);
    assert.equal(controllerLog.instances.length, 2, '2세트 Controller 새로 생성');
    assert.notEqual(controllerLog.instances[1], first);
    assert.equal(ui.stage.currentReps, 0, '새 분석기 count 0부터');
    await unmount(root);
  });

  test('L4. 화면 unmount 시 watchdog 정리: 이후 tick 없음', async () => {
    const root = await startWith(SQUAT_60());
    testTracking.user = 'present'; feedFrames = true;
    await advance(2 * 1000);
    const ctl = controllerLog.instances[0];
    assert.ok((controllerLog.ticks.get(ctl) ?? 0) > 0, '운동 중 watchdog 동작(약 100ms)');
    await unmount(root);
    const ticks = controllerLog.ticks.get(ctl);
    await act(async () => { mock.timers.tick(3000); });
    assert.equal(controllerLog.ticks.get(ctl), ticks, 'unmount 후 interval 없음');
  });
});

// ---------------------------------------------------------------------
describe('3단계 — Figma 자동 일시정지 화면 · 5초 복귀 · 재개 (Controller 상태 매핑)', () => {
  test('1~5, 10. 횟수 운동: LOST 화면 → 20초 대기 → 재검출 → Controller countdown 5초 복귀 화면 → Controller active에서 37초부터 재개', async () => {
    const { root, before } = await loseAt23s();
    assert.equal(ui.overlay.subtitle, '세트 1 진행 중');
    assert.deepEqual(ui.overlay.alternate, { kind: 'reps', reps: ui.overlay.alternate.reps, target: 12, seconds: 37 });
    await advance(20 * 1000);
    assert.equal(remaining(), 37);

    await recoverToCountdown();
    assert.equal(ui.hud.seconds, 5, '2. 복귀 화면 5초는 Controller countdown 진입 시점부터');
    assert.equal(remaining(), 37, '3. 복귀 카운트다운 중 운동 시간 유지');
    await advance(4 * 1000);
    assert.ok(isAutoResumeScreen());
    assert.equal(ui.hud.seconds, 1);
    assert.equal(remaining(), 37);
    assert.equal(await draftRemaining(), 37, '체크포인트와 화면 일치');

    await advance(1000);
    assert.equal(ui.view, 'stage');
    assert.equal(ui.stage.pause, 'none', '4. Controller active → 운동 재개');
    assert.equal(remaining(), 37, '5. 재개 시점 남은 시간 37초');
    assert.deepEqual(position(), before, '10. 세트·운동 인덱스·phase 유지');
    await advance(2 * 1000);
    assert.equal(remaining(), 35, '재개 후 정상 속도로 감소');
    assert.equal(await draftRemaining(), 35, '체크포인트와 화면 일치');
    assert.equal(breakCalls.length, 1);
    assert.equal((await localSession()).sets.length, 0, '복귀만으로 세트 결과 없음');
    await unmount(root);
  });

  /** 현재 세트 Controller의 실제 countdown 표시 초 (Pose 문서: Math.ceil(countdownRemainingMs/1000)) */
  const controllerSeconds = () => {
    const st = controllerLog.instances.at(-1).getState();
    return st.phase === 'countdown' ? Math.ceil(st.countdownRemainingMs / 1000) : null;
  };
  /** countdown 진입부터 active까지 250ms마다 화면 초 = Controller 초인지 확인하고 본 초를 순서대로 반환 */
  async function watchCountdown() {
    const seen = [];
    for (let i = 0; i < 40 && isCountdownScreen(); i += 1) {
      const c = controllerSeconds();
      if (c !== null && c > 0) assert.equal(ui.hud.seconds, c, `화면 ${ui.hud.seconds}초 = Controller ${c}초`);
      if (seen.at(-1) !== ui.hud.seconds) seen.push(ui.hud.seconds);
      await advance(250);
    }
    return seen;
  }
  const isCountdownScreen = () => ui.view === 'stage' && ui.stage.pause === 'resuming';

  test('D. 자동 복귀 countdown 표시 = Controller countdownRemainingMs: 5→4→3→2→1, FE 독립 타이머 없음, active에서만 종료', async () => {
    const { root } = await loseAt23s();
    await recoverToCountdown();
    const seen = await watchCountdown();
    assert.deepEqual(seen, [5, 4, 3, 2, 1], '사용자가 보는 숫자 흐름');
    assert.equal(ui.stage.pause, 'none', 'Controller active → 복귀 화면 종료');
    assert.equal(controllerLog.instances.at(-1).getState().phase, 'active');
    assert.equal(remaining(), 37, 'countdown 동안 PhaseTimer 정지');
    await unmount(root);
  });

  test('D2. 수동 재개 countdown 표시도 Controller 값: 재인식 안정화 전에는 숫자를 깎지 않고, countdown 진입 시 5부터', async () => {
    const { root } = await loseAt23s();
    await act(async () => { ui.overlay.onPressMenu(); }); await settle();
    testTracking.user = 'present';
    await advance(3000);
    await act(async () => { ui.view = null; ui.stage.onPressResume(); }); await settle();
    assert.ok(isAutoPauseScreen(), '안정화 전: 숫자 없는 재인식 대기 화면');
    await advance(250);
    for (let i = 0; i < 4 && !isCountdownScreen(); i += 1) await advance(125);
    assert.ok(isCountdownScreen(), 'Controller countdown 진입');
    const seen = await watchCountdown();
    assert.deepEqual(seen, [5, 4, 3, 2, 1]);
    assert.equal(ui.stage.pause, 'none');
    assert.equal(remaining(), 37);
    await unmount(root);
  });

  test('D3. countdown 만료 직후 프레임이 아직 없으면(400ms 미만 공백) Controller는 countdown 유지 → 화면도 0초·자체 종료 없이 1초에서 대기, 다음 새 프레임에서 active', async () => {
    const { root } = await loseAt23s();
    await recoverToCountdown(); // 재검출 375ms 뒤 countdown 진입, 지금은 countdown 125ms 경과
    await advance(4750); // countdown 4875ms 경과, 마지막 프레임은 125ms 전
    feedFrames = false;
    await advance(250); // countdown 5000ms 넘김(5125ms), 프레임 공백 375ms → watchdog tick만으로는 재개하지 않음
    const st = controllerLog.instances.at(-1).getState();
    assert.deepEqual([st.phase, st.countdownRemainingMs], ['countdown', 0], 'Controller: 만료됐지만 새 프레임 전이라 countdown');
    assert.ok(isCountdownScreen(), '복귀 화면 유지 (FE가 먼저 끝내지 않음)');
    assert.equal(ui.hud.seconds, 1, '0초를 표시하지 않음');
    assert.equal(remaining(), 37, 'PhaseTimer 정지 유지');
    feedFrames = true;
    await advance(250);
    assert.equal(ui.stage.pause, 'none', '다음 새 유효 프레임에서 Controller active → 재개');
    await unmount(root);
  });

  test('FE 5초 표시 완료 이벤트는 전이 권한 없음: Controller가 active가 아니면 복귀 화면 유지', async () => {
    const { root } = await loseAt23s();
    await recoverToCountdown();
    await act(async () => { ui.stage.onFinishResume(); }); await settle(); // 표시 쪽이 먼저 끝났다고 가정
    assert.ok(isAutoResumeScreen(), 'FE 완료 이벤트만으로 재개하지 않음');
    assert.equal(remaining(), 37);
    await advance(5 * 1000);
    assert.equal(ui.stage.pause, 'none', 'Controller active에서만 재개');
    await unmount(root);
  });

  test('시간 운동(플랭크): LOST → 복귀 → 37초부터 재개, 이후 정상 세트 완료 1회', async () => {
    const { root, before } = await loseAt23s(PLANK_60());
    assert.equal(ui.overlay.alternate.kind, 'duration');
    assert.equal(ui.overlay.alternate.seconds, 37);
    await advance(20 * 1000);
    await recoverToCountdown();
    await advance(5 * 1000);
    assert.equal(ui.stage.pause, 'none');
    assert.equal(remaining(), 37);
    assert.deepEqual(position(), before);
    await advance(37 * 1000 + 500);
    assert.equal(ui.stage.phase.kind, 'resting', '남은 37초 후 세트 완료');
    assert.equal((await localSession()).sets.length, 1, '세트 결과 1회');
    assert.equal((await storedQueue()).filter((i) => i.kind === 'pose').length, 1, 'AI 결과 1회');
    await unmount(root);
  });

  test('6. 복귀 카운트다운 중 재이탈 → 즉시 LOST 화면, 다시 재검출 시 5초부터 새로 시작', async () => {
    const { root } = await loseAt23s();
    await recoverToCountdown();
    await advance(2000);
    assert.equal(ui.hud.seconds, 3);
    testTracking.user = 'lost';
    await advance(250);
    assert.ok(isAutoPauseScreen(), '복귀 중 이탈 → Controller auto_paused (2초 대기 없이)');
    await advance(10 * 1000);
    assert.ok(isAutoPauseScreen(), '이전 복귀 카운트다운이 남아 재개시키지 않음');
    assert.equal(remaining(), 37);
    await recoverToCountdown();
    assert.equal(ui.hud.seconds, 5, '복귀 카운트다운 새로 5초');
    await advance(5 * 1000);
    assert.equal(ui.stage.pause, 'none');
    assert.equal(remaining(), 37);
    assert.equal(breakCalls.length, 1, '이미 측정이 멈춘 상태라 연속성 끊기 추가 없음');
    await unmount(root);
  });

  test('7, 11. 이탈·복귀 3회 반복: 중복 타이머 없음, 시간 정확, 세트 완료·AI 결과 1회', async () => {
    const root = await startWith(SQUAT_60());
    testTracking.user = 'present'; feedFrames = true;
    for (let i = 0; i < 3; i += 1) {
      await advance(8 * 1000);
      testTracking.user = 'lost';
      await advance(2000); // 2초 이탈 확정(이 2초는 타이머 진행)
      assert.ok(isAutoPauseScreen(), `${i + 1}회차 자동 일시정지`);
      await advance(5 * 1000);
      await recoverToCountdown();
      await advance(5 * 1000);
      assert.equal(ui.stage.pause, 'none', `${i + 1}회차 복귀 완료`);
    }
    assert.equal(remaining(), 30, '운동 진행 30초 (일시정지·복귀 시간 제외)');
    assert.equal(breakCalls.length, 3, '이탈 3회 = 연속성 끊기 3회');
    await advance(10 * 1000);
    assert.equal(remaining(), 20, '10초 후 정확히 10초 감소 (중복 타이머 없음)');
    await advance(20 * 1000 + 500);
    assert.equal(ui.stage.phase.kind, 'resting');
    assert.equal((await localSession()).sets.length, 1, '세트 완료 1회');
    assert.equal((await storedQueue()).filter((i) => i.kind === 'pose').length, 1, 'AI 결과 1회');
    await unmount(root);
  });

  test('8. 자동 일시정지 중 수동 일시정지: 수동 화면 우선, 재검출돼도 자동 재개 없음, 수동 재개도 Controller 재인식·5초 후에만 재개', async () => {
    const { root } = await loseAt23s();
    const rev0 = (await localSession()).revision;
    await act(async () => { ui.overlay.onPressMenu(); }); await settle();
    assert.equal(ui.view, 'stage');
    assert.equal(ui.stage.pause, 'paused', '메뉴 → 수동 일시정지 화면');
    testTracking.user = 'present';
    await advance(15 * 1000); // 수동 일시정지 중 재검출(카메라 관측은 계속)
    assert.equal(ui.stage.pause, 'paused', '수동 일시정지 중 자동 재개 없음');
    assert.equal(remaining(), 37);
    assert.equal((await localSession()).revision, rev0 + 1, '수동 PAUSED 1회');

    testTracking.user = 'lost';
    await advance(500);
    await act(async () => { ui.view = null; ui.stage.onPressResume(); }); await settle();
    assert.ok(isAutoPauseScreen(), '수동 재개 후 재인식 전까지 기존 이탈 화면');
    await advance(10 * 1000);
    assert.ok(isAutoPauseScreen(), '미검출이 이어지면 재개하지 않음');
    assert.equal(remaining(), 37);
    await recoverToCountdown();
    assert.equal(ui.stage.pause, 'resuming', 'Controller countdown부터 기존 수동 재개 5초 화면');
    await advance(5 * 1000);
    assert.equal(ui.stage.pause, 'none', 'Controller active → 재개');
    assert.equal(remaining(), 37);
    await unmount(root);
  });

  test('8b. 복귀 카운트다운 중 수동 일시정지 → 카운트다운 취소, 재개 후 새 재인식 필요', async () => {
    const { root } = await loseAt23s();
    await recoverToCountdown();
    await advance(2000);
    await act(async () => { ui.stage.onPressMenu(); }); await settle();
    assert.equal(ui.stage.pause, 'paused');
    await advance(10 * 1000);
    assert.equal(ui.stage.pause, 'paused', '이전 복귀 카운트다운이 끝나도 재개되지 않음');
    assert.equal(remaining(), 37);
    testTracking.user = 'lost';
    await advance(500);
    await act(async () => { ui.view = null; ui.stage.onPressResume(); }); await settle();
    assert.ok(isAutoPauseScreen(), '복귀가 취소되어 이탈 화면');
    await advance(10 * 1000);
    assert.ok(isAutoPauseScreen(), '미검출로는 복구되지 않음');
    assert.equal(remaining(), 37);
    await unmount(root);
  });

  test('9. 복귀 카운트다운 중 백그라운드 → 카운트다운 중단, 포그라운드 복귀 후에도 자동 재개 없음', async () => {
    const { root, before } = await loseAt23s();
    await recoverToCountdown();
    await advance(2 * 1000);
    await emitAppState('background');
    assert.equal(ui.stage.pause, 'paused');
    await emitAppState('active');
    await advance(20 * 1000);
    assert.equal(ui.stage.pause, 'paused', '자동 재개 없음');
    assert.equal(remaining(), 37);
    assert.deepEqual(position(), before);
    assert.equal(await draftRemaining(), 37);
    await unmount(root);
  });

  test('9b. LOST 중 백그라운드 → 포그라운드: 재검출돼도 자동 재개 없음', async () => {
    const { root } = await loseAt23s();
    await emitAppState('background');
    await emitAppState('active');
    testTracking.user = 'present';
    await advance(20 * 1000);
    assert.equal(ui.stage.pause, 'paused');
    assert.equal(remaining(), 37);
    await unmount(root);
  });

  test('12, 14. 정상 관측만: 자동 일시정지 없이 정상 횟수 운동 세트 완료', async () => {
    const root = await startWith(SQUAT_60());
    feedFrames = true;
    await advance(EXERCISE_DURATION_SECONDS * 1000 + 500);
    assert.equal(breakCalls.length, 0);
    assert.ok(!isAutoPauseScreen());
    assert.equal(ui.stage.phase.kind, 'resting');
    assert.equal((await localSession()).sets.length, 1);
    await unmount(root);
  });

  test('13. 정상 관측만: 정상 시간 운동 세트 완료', async () => {
    const root = await startWith(PLANK_20());
    feedFrames = true;
    await advance(20 * 1000 + 500);
    assert.equal(breakCalls.length, 0);
    assert.equal(ui.stage.phase.kind, 'resting');
    assert.equal((await localSession()).sets.length, 1);
    await unmount(root);
  });

  test('정상 관측 후 세트 완료 → 휴식 타이머 진행', async () => {
    const root = await startWith(SQUAT_60());
    testTracking.user = 'present'; feedFrames = true;
    await advance(EXERCISE_DURATION_SECONDS * 1000 + 500);
    assert.equal(ui.stage.phase.kind, 'resting');
    const rest = remaining();
    await advance(3 * 1000);
    assert.ok(remaining() < rest);
    await unmount(root);
  });

  test('경합: 세트 완료 저장 중 이탈은 무시되고(Controller·watchdog 미전달), 다음 단계(휴식)는 자동 일시정지를 이어받지 않는다', async () => {
    const root = await startWith(SQUAT_60());
    const firstId = ui.stage.phase.id;
    testTracking.user = 'present'; feedFrames = true;
    await advance(EXERCISE_DURATION_SECONDS * 1000 - 1000);
    let release; diskGate = { promise: new Promise((r) => { release = r; }) };
    await advance(1250); // 타이머 0초 → finishCurrentPoseSet → 저장 대기
    assert.equal(ui.stage.phase.id, firstId, 'HARNESS: 저장이 막혀 아직 같은 단계여야 합니다');
    assert.equal(remaining(), 0);
    testTracking.user = 'lost';
    await advance(3000);
    assert.ok(!isAutoPauseScreen(), '세트 완료 처리 중 이탈은 무시');
    assert.equal(breakCalls.length, 0);
    diskGate = null; release();
    await settle(); await advance(250);
    assert.equal(ui.stage.phase.kind, 'resting', '저장 완료 후 휴식으로 전환');
    assert.ok(!isAutoPauseScreen());
    const rest = remaining();
    await advance(3 * 1000);
    assert.ok(remaining() < rest, '휴식 타이머 정상 진행');
    assert.equal((await localSession()).sets.length, 1);
    await unmount(root);
  });

  test('4단계 공존: 프레임 0개로 0초 → 운동 재개(재시도) → 새 세트에서 이탈·Controller 복귀가 남은 시간 보존으로 동작', async () => {
    const root = await startWith(SQUAT_60());
    const stuck = ui.stage.phase;
    await advance(EXERCISE_DURATION_SECONDS * 1000 + 250); // 프레임 없음 → 0초 정지
    assert.equal(ui.stage.pause, 'paused');
    assert.equal(remaining(), 0);
    assert.ok(!isAutoPauseScreen(), '0초 정지는 자동 일시정지 화면이 아님');
    await advance(500);
    await act(async () => { ui.stage.onPressResume(); }); await settle();
    assert.equal(ui.stage.phase.id, stuck.id + 1, '재시도');
    assert.equal(ui.stage.pause, 'resuming');
    assert.equal(ui.hud.title, '복귀', 'Controller가 아직 없는 재시도 세트는 기존 수동 재개 카운트다운');
    await advance(5 * 1000);
    assert.equal(ui.stage.pause, 'none');
    assert.equal(remaining(), 60);
    testTracking.user = 'present'; feedFrames = true;
    // 08-3: 세트 최초 인식 안정화(약 300ms)는 타이머를 소모하지 않으므로 그만큼 더 관측해야 타이머 경과 21초
    await advance(21 * 1000 + 250);
    testTracking.user = 'lost';
    await advance(2000);
    assert.ok(isAutoPauseScreen());
    assert.equal(remaining(), 37);
    await advance(10 * 1000);
    await recoverToCountdown();
    await advance(5 * 1000);
    assert.equal(ui.stage.pause, 'none');
    assert.equal(remaining(), 37, '재시도 세트에서도 남은 시간 보존·복원');
    assert.equal(ui.stage.phase.id, stuck.id + 1);
    await advance(37 * 1000 + 500);
    assert.equal(ui.stage.phase.kind, 'resting');
    assert.equal((await localSession()).sets.length, 1, '재시도 세트 결과 1회');
    assert.equal((await storedQueue()).filter((i) => i.kind === 'pose').length, 1);
    await unmount(root);
  });

  test('네트워크 요청이 실제로 나가지 않는다', () => {
    assert.ok(network.attempts.every((a) => a.startsWith('apiFetch:')));
  });
});

// ---------------------------------------------------------------------
// 3-1b: 측정값(횟수·유효 자세 유지 시간) 분리 · 현재 세트 목표 · DURATION 횟수 종료 제거
// ---------------------------------------------------------------------
describe('3-1b — 측정값 분리와 현재 세트 목표값', () => {
  beforeEach(() => { testMeasure.value = null; });
  afterEach(() => { testMeasure.value = null; });

  /** 지정한 측정값으로 프레임 1개 주입 (시계는 진행하지 않음) */
  async function measure(value) { testMeasure.value = value; await pushOneFrame(); await settle(); }
  /** 측정값·프레임을 멈추고 n세트 운동 단계가 될 때까지 시계를 진행 */
  async function untilExercising(set) {
    testMeasure.value = null; feedFrames = false;
    for (let i = 0; i < 400; i += 1) {
      if (ui.stage?.phase.kind === 'exercising' && ui.stage.phase.set === set) return;
      await advance(250);
    }
    assert.fail(`HARNESS: ${set}세트 운동 단계에 도달하지 않았습니다`);
  }
  const poseCount = async () => (await storedQueue()).filter((i) => i.kind === 'pose').length;
  /** 저장 큐에 마지막으로 기록된 세션의 세트 결과 수 (운동 완료로 로컬 세션이 지워진 뒤에도 확인 가능) */
  const queuedSetCount = async () => (await storedQueue()).filter((i) => i.kind !== 'pose').at(-1)?.session.sets.length;
  const REPS_10_12_15 = () => routine({ exerciseId: 'squat', measurementType: 'REPS', sets: [{ reps: 10 }, { reps: 12 }, { reps: 15 }] });

  test('N1. 세트별 목표 10·12·15회: 각 세트가 자기 목표 횟수에서만 종료', async () => {
    const root = await startWith(REPS_10_12_15());
    assert.equal(ui.stage.targetReps, 10);
    await measure({ count: 9 });
    assert.equal(ui.stage.phase.kind, 'exercising', '9회는 1세트 미완료');
    await measure({ count: 10 });
    assert.equal(ui.stage.phase.kind, 'resting', '10회 → 1세트 완료');

    await untilExercising(2);
    assert.equal(ui.stage.targetReps, 12, '2세트 목표 12회');
    await measure({ count: 10 });
    assert.equal(ui.stage.phase.kind, 'exercising', '첫 세트 목표(10회)로 2세트를 끝내지 않음');
    await measure({ count: 11 });
    assert.equal(ui.stage.phase.kind, 'exercising');
    await measure({ count: 12 });
    assert.equal(ui.stage.phase.kind, 'resting', '12회 → 2세트 완료');

    await untilExercising(3);
    assert.equal(ui.stage.targetReps, 15, '3세트 목표 15회');
    await measure({ count: 12 });
    assert.equal(ui.stage.phase.kind, 'exercising', '12회는 3세트 미완료');
    await measure({ count: 15 });
    assert.ok(ui.completeRenders > 0, '15회 → 마지막 세트 완료 → 운동 완료');
    assert.equal(await queuedSetCount(), 3, '세트 결과 3회');
    assert.equal(await poseCount(), 3, 'AI 결과 3회');
    await unmount(root);
  });

  // 3-1a에서 마운틴 클라이머(conflict)는 분석기를 연결하지 않으므로, count를 주입한 DURATION 분석기(플랭크)로 같은 계약을 검증한다
  test('N2. DURATION: count가 목표 초를 넘어도 횟수로 종료하지 않고 시간으로 표시하지 않음', async () => {
    const root = await startWith(routine({ exerciseId: 'plank', measurementType: 'DURATION', sets: [{ seconds: 30 }, { seconds: 30 }] }));
    testMeasure.value = { count: 31, holdSeconds: null }; feedFrames = true;
    await advance(1000);
    assert.equal(ui.stage.phase.kind, 'exercising', 'count 31 ≥ 목표 30초여도 세트 진행');
    assert.equal(ui.hud.kind, 'duration');
    assert.equal(ui.hud.seconds, 29, '타이머 잔여 시간');
    assert.equal(ui.hud.holdSeconds, null, '횟수를 유효 자세 유지 시간으로 표시하지 않음');
    assert.equal(ui.stage.currentReps, null);
    await advance(29 * 1000 + 500);
    assert.equal(ui.stage.phase.kind, 'resting', '기존 PhaseTimer 만료로만 종료');
    assert.equal((await localSession()).sets.length, 1);
    await unmount(root);
  });

  test('N3. REPS: holdSeconds가 있어도 횟수로 쓰지 않음 (표시·종료 모두)', async () => {
    const root = await startWith(routine({ exerciseId: 'squat', measurementType: 'REPS', sets: [{ reps: 12 }, { reps: 12 }] }));
    testMeasure.value = { count: 3, holdSeconds: 7 }; feedFrames = true;
    await advance(1000);
    assert.equal(ui.hud.kind, 'reps');
    assert.equal(ui.hud.reps, 3, '횟수 UI = count');
    testMeasure.value = { count: null, holdSeconds: 20 };
    await advance(1000);
    assert.equal(ui.hud.reps, 3, 'count가 없을 때 holdSeconds(20)를 횟수로 표시하지 않음');
    assert.equal(ui.stage.phase.kind, 'exercising', 'holdSeconds 20 ≥ 목표 12여도 종료하지 않음');
    await unmount(root);
  });

  test('N4. DURATION(플랭크): AI 유효 자세 시간과 PhaseTimer 시간을 서로 대체하지 않음, 유효 시간이 목표에 도달하면 종료(08-3)', async () => {
    const root = await startWith(routine({ exerciseId: 'plank', measurementType: 'DURATION', sets: [{ seconds: 60 }, { seconds: 60 }] }));
    testMeasure.value = { count: 4, holdSeconds: 5.7 }; feedFrames = true;
    await advance(10 * 1000);
    assert.equal(ui.hud.kind, 'duration');
    assert.equal(ui.hud.seconds, 50, '타이머 잔여 = 60 - 경과 10초');
    assert.equal(ui.hud.holdSeconds, 5, '유효 자세 시간 = floor(holdSeconds), count(4) 아님');
    testMeasure.value = { count: null, holdSeconds: 59.9 };
    await advance(1000);
    assert.equal(ui.hud.holdSeconds, 59);
    assert.equal(ui.hud.seconds, 49, '유효 자세 시간이 타이머를 바꾸지 않음');
    assert.equal(ui.stage.phase.kind, 'exercising', '유효 시간 59초(목표 60초 미달)에서는 종료하지 않음');
    // 08-3 정책: DURATION은 AI 유효 유지 시간(floor)이 목표 시간에 도달하면 세트를 종료한다(타이머 잔여와 무관)
    testMeasure.summary = { holdSeconds: 60.2 };
    testMeasure.value = { count: null, holdSeconds: 60.2 };
    await advance(250);
    assert.equal(ui.stage.phase.kind, 'resting', '유효 시간 60초 도달 → 세트 종료');
    assert.equal((await localSession()).sets[0].actualDurationSeconds, 60, '저장값 = floor(AI holdSeconds)');
    testMeasure.summary = null;
    await unmount(root);
  });

  test('N5. 명시적 로컬 세트 증가(세트 수 > 서버 세트 수): 마지막 세트 설정 복사 정책과 일치', async () => {
    const fixture = routine({ exerciseId: 'squat', measurementType: 'REPS', sets: [{ reps: 10 }, { reps: 12 }] });
    fixture.sessions[0].sets = 3; // defaultSets = 2 (서버 세트 수) → 사용자가 로컬에서 1세트 추가한 상태
    const root = await startWith(fixture);
    await measure({ count: 10 });
    await untilExercising(2);
    await measure({ count: 12 });
    await untilExercising(3);
    assert.equal(ui.stage.targetReps, 12, '추가 세트 = 마지막 세트(12회) 복사');
    await unmount(root);
  });

  test('N6. 잘못된 서버 snapshot 목표는 다른 세트 값으로 조용히 대체하지 않음', async () => {
    // a) 세트 수와 서버 세트 배열 길이 불일치 (로컬 증가 아님)
    const short = routine({ exerciseId: 'squat', measurementType: 'REPS', sets: [{ reps: 10 }, { reps: 12 }] });
    short.sessions[0].sets = 3; short.sessions[0].defaultSets = 3;
    let root = await startWith(short);
    await measure({ count: 10 });
    await untilExercising(2);
    await measure({ count: 12 });
    await untilExercising(3);
    assert.equal(ui.stage.targetReps, 0, '목표 미결정: 12회(마지막 세트)나 10회(첫 세트)로 대체하지 않음');
    await unmount(root);

    // b) REPS 세트의 targetReps 누락
    const missing = routine({ exerciseId: 'squat', measurementType: 'REPS', sets: [{ reps: 10 }, {}] });
    root = await startWith(missing);
    await measure({ count: 10 });
    await untilExercising(2);
    assert.equal(ui.stage.targetReps, 0, '누락된 목표를 첫 세트(10회)로 대체하지 않음');
    await measure({ count: 10 });
    await measure({ count: 50 });
    assert.equal(ui.stage.phase.kind, 'exercising', '목표를 알 수 없으면 횟수로 완료 처리하지 않음');
    await unmount(root);
  });

  /** 저장 큐 전체에서 해당 서버 세트의 결과(세션 세트 결과 또는 AI 결과)가 있는지 */
  async function queuedFor(routineSetId) {
    const queue = await storedQueue();
    return {
      setResult: queue.some((i) => i.kind !== 'pose' && i.session.sets.some((s) => s.routineSetId === routineSetId)),
      aiResult: queue.some((i) => i.kind === 'pose' && i.routineSetId === routineSetId),
    };
  }

  test('N6c. targetReps 누락 REPS 세트: count가 늘어도 타이머 만료 시 정상 완료·결과 저장 없이 M10 정지, 재시도 없음', async () => {
    const fx = routine({ exerciseId: 'squat', measurementType: 'REPS', sets: [{ reps: 10 }, {}] });
    const [set1, set2] = fx.exercise.sets.map((s) => s.id);
    const root = await startWith(fx);
    await measure({ count: 10 });
    await untilExercising(2);
    assert.equal(ui.stage.targetReps, 0);
    const before = { pose: await poseCount(), sets: await queuedSetCount() };
    assert.deepEqual(before, { pose: 1, sets: 1 }, 'HARNESS: 1세트 결과 저장');
    testMeasure.value = { count: 5, holdSeconds: null }; feedFrames = true;
    await advance(20 * 1000);
    testMeasure.value = { count: 30, holdSeconds: null };
    await advance(20 * 1000);
    assert.equal(ui.stage.phase.kind, 'exercising', 'count 30이어도 횟수 종료 없음');
    assert.equal(ui.stage.currentReps, 30, 'AI count는 정상 표시');
    const stuck = ui.stage.phase;
    await advance(20 * 1000 + 500); // 60초 타이머 만료

    assert.equal(ui.completeRenders, 0, '정상 완료(운동 완료 화면) 없음');
    assert.equal(ui.stage.phase.id, stuck.id, '다음 단계로 넘어가지 않음');
    assert.equal(stallAlerts().length, 1, '기존 M10 정지 경로');
    assert.equal(ui.stage.pause, 'paused');
    assert.equal(remaining(), 0);
    assert.equal(await poseCount(), before.pose, 'AI 결과 추가 없음');
    assert.equal(await queuedSetCount(), before.sets, 'Workout 세트 결과 추가 없음');
    assert.deepEqual(await queuedFor(set2), { setResult: false, aiResult: false }, '목표 무효 세트는 동기화 큐에 결과 없음');
    assert.deepEqual(await queuedFor(set1), { setResult: true, aiResult: true }, '이전 완료 세트·큐 항목 보존');

    // 재개를 눌러도 같은 무효 목표로 재시도하지 않는다 (무한 재시도 방지)
    await advance(500);
    await act(async () => { ui.stage.onPressResume(); }); await settle();
    assert.equal(ui.stage.phase.id, stuck.id, '재시도(새 phase) 없음');
    await advance(20 * 1000);
    assert.equal(stallAlerts().length, 1, '정지 경고 반복 없음');
    assert.equal(ui.completeRenders, 0);
    assert.equal(await poseCount(), before.pose);
    assert.equal(await queuedSetCount(), before.sets);
    await unmount(root);
  });

  test('N6d. 서버 세트 배열 길이 불일치(서버 세트 없음): 분석기 없이 M10 정지, 결과 없음, 재시도 없음', async () => {
    const fx = routine({ exerciseId: 'squat', measurementType: 'REPS', sets: [{ reps: 10 }, { reps: 12 }] });
    fx.sessions[0].sets = 3; fx.sessions[0].defaultSets = 3;
    const root = await startWith(fx);
    await measure({ count: 10 }); await untilExercising(2); await measure({ count: 12 }); await untilExercising(3);
    const before = { pose: await poseCount(), sets: await queuedSetCount() };
    assert.deepEqual(before, { pose: 2, sets: 2 }, 'HARNESS: 1·2세트 결과 저장');
    testMeasure.value = { count: 30, holdSeconds: null }; feedFrames = true;
    await advance(EXERCISE_DURATION_SECONDS * 1000 + 500);
    assert.equal(ui.stage.currentReps, null, '서버 세트가 없어 분석기를 만들지 않음');
    assert.equal(stallAlerts().length, 1, '기존 M10 정지');
    assert.equal(ui.stage.pause, 'paused');
    assert.equal(ui.completeRenders, 0);
    assert.equal(await poseCount(), before.pose);
    assert.equal(await queuedSetCount(), before.sets);
    const stuck = ui.stage.phase;
    await advance(500);
    await act(async () => { ui.stage.onPressResume(); }); await settle();
    assert.equal(ui.stage.phase.id, stuck.id, '같은 무효 세트로 재시도하지 않음');
    await advance(EXERCISE_DURATION_SECONDS * 1000);
    assert.equal(stallAlerts().length, 1, '정지 경고 반복 없음');
    assert.equal(await poseCount(), before.pose);
    await unmount(root);
  });

  test('N7. 이어하기 후 같은 세트의 목표값 사용', async () => {
    let root = await startWith(REPS_10_12_15());
    await measure({ count: 10 });
    await untilExercising(2);
    await measure({ count: 4 });
    await act(async () => { ui.stage.onPressMenu(); }); await settle();
    assert.equal(ui.stage.pause, 'paused');
    await advance(500);
    await act(async () => { ui.stage.onPressStop(); }); await settle();
    await advance(500);
    await act(async () => { ui.stage.onConfirmStop(); }); await settle();
    const draft = useWorkoutDraftStore.getState().draft;
    assert.deepEqual([draft.phase, draft.set, draft.targetReps], ['exercising', 2, 12], '임시저장 목표 = 현재 세트 12회');
    await unmount(root);

    root = await mount({ resume: '1' });
    assert.equal(ui.stage.phase.set, 2);
    assert.equal(ui.stage.targetReps, 12, '이어하기 후 2세트 목표 12회');
    await resumeLikeUser();
    await measure({ count: 10 });
    assert.equal(ui.stage.phase.kind, 'exercising', '첫 세트 목표로 끝내지 않음');
    await measure({ count: 12 });
    assert.equal(ui.stage.phase.kind, 'resting');
    assert.equal((await localSession()).sets.length, 2);
    await unmount(root);
  });

  test('N8. 자동 일시정지·복귀·수동 일시정지 후에도 현재 세트 목표와 누적 측정값 유지', async () => {
    const root = await startWith(routine({ exerciseId: 'squat', measurementType: 'REPS', sets: [{ reps: 10 }, { reps: 12 }] }));
    await measure({ count: 10 });
    await untilExercising(2);
    testTracking.user = 'present';
    testMeasure.value = { count: 5, holdSeconds: null }; feedFrames = true;
    await advance(3 * 1000);
    // 07-A: 실제 이탈(사람 미검출 2초) → Controller auto_paused
    testTracking.user = 'lost';
    await advance(2000);
    assert.ok(isAutoPauseScreen());
    assert.deepEqual(ui.overlay.alternate, { kind: 'reps', reps: 5, target: 12, seconds: remaining() }, 'LOST 화면 = 누적 5회 / 현재 세트 12회');
    testTracking.user = 'present';
    await advance(500 + 5 * 1000); // 재검출 → 안정화 → Controller countdown 5초 → active
    assert.equal(ui.stage.pause, 'none');
    assert.equal(ui.stage.currentReps, 5, '복귀 후 누적 횟수 유지');
    assert.equal(ui.stage.targetReps, 12);
    await act(async () => { ui.stage.onPressMenu(); }); await settle();
    assert.equal(ui.stage.pause, 'paused');
    assert.equal(ui.stage.currentReps, 5, '수동 일시정지 중 누적 횟수 유지');
    feedFrames = false;
    await resumeWithFrames(() => VISIBLE_BODY(), 480, 640);
    assert.equal(ui.stage.currentReps, 5, '수동 재개 후 누적 횟수 유지');
    await measure({ count: 12 });
    assert.ok(ui.completeRenders > 0, '12회 → 마지막 세트 완료');
    assert.equal(await queuedSetCount(), 2);
    assert.equal(await poseCount(), 2, '일시정지·복귀로 AI 결과가 중복되지 않음');
    await unmount(root);
  });

  test('N9. M10 재시도: 같은 세트 목표 유지, 측정값 초기화, 세트 결과 중복 없음', async () => {
    const root = await startWith(routine({ exerciseId: 'squat', measurementType: 'REPS', sets: [{ reps: 10 }, { reps: 12 }] }));
    await measure({ count: 10 });
    await untilExercising(2);
    const stuck = ui.stage.phase;
    await advance(EXERCISE_DURATION_SECONDS * 1000 + 250); // 프레임 없음 → 0초 정지
    assert.equal(stallAlerts().length, 1);
    assert.equal(ui.stage.pause, 'paused');
    await advance(500);
    await act(async () => { ui.stage.onPressResume(); }); await settle();
    assert.equal(ui.stage.phase.id, stuck.id + 1, '재시도 = 새 phase id');
    assert.equal(ui.stage.phase.set, 2, '같은 세트');
    assert.equal(ui.stage.targetReps, 12, '같은 세트 목표 12회');
    assert.equal(ui.stage.currentReps, null, '재시도는 측정값을 새로 시작');
    await advance(5 * 1000);
    assert.equal(ui.stage.pause, 'none');
    await measure({ count: 10 });
    assert.equal(ui.stage.phase.kind, 'exercising');
    await measure({ count: 12 });
    assert.ok(ui.completeRenders > 0);
    assert.equal(await queuedSetCount(), 2, '세트 결과 = 1세트 + 재시도 2세트');
    assert.equal(await poseCount(), 2, 'AI 결과 = 1세트 + 재시도 2세트, 중복 없음');
    await unmount(root);
  });

  test('N10. 다음 세트로 넘어가면 이전 세트의 측정값이 남지 않음 (횟수·유지 시간)', async () => {
    let root = await startWith(routine({ exerciseId: 'squat', measurementType: 'REPS', sets: [{ reps: 10 }, { reps: 12 }] }));
    await measure({ count: 10 });
    assert.equal(ui.stage.phase.kind, 'resting');
    assert.equal(ui.stage.currentReps, null, '휴식 단계에 1세트 횟수가 남지 않음');
    await untilExercising(2);
    assert.equal(ui.stage.currentReps, null, '2세트 시작 시 1세트 횟수(10)가 남지 않음');
    await unmount(root);

    root = await startWith(routine({ exerciseId: 'plank', measurementType: 'DURATION', sets: [{ seconds: 20 }, { seconds: 20 }] }));
    testMeasure.value = { count: null, holdSeconds: 8 }; feedFrames = true;
    await advance(20 * 1000 + 500);
    assert.equal(ui.stage.phase.kind, 'resting');
    await untilExercising(2);
    assert.equal(ui.stage.currentReps, null, '2세트 시작 시 1세트 유효 자세 시간(8초)이 남지 않음');
    await unmount(root);
  });

  test('3-1b 테스트에서도 네트워크 요청이 실제로 나가지 않는다', () => {
    assert.ok(network.attempts.every((a) => a.startsWith('apiFetch:')));
  });
});

// ---------------------------------------------------------------------
// 3-1a: 분석기 지원 상태 · 분석기 생성 fallback · readiness fallback
// ---------------------------------------------------------------------
describe('3-1a — 분석기 생성과 readiness fallback 정리', () => {
  const SUPPORTED_CLASSES = {
    'push-up': 'PushupAnalyzer', plank: 'PlankAnalyzer', squat: 'SquatAnalyzer', 'bird-dog': 'BirdDogAnalyzer',
    'jumping-jack': 'JumpingJackAnalyzer', 'leg-raise': 'LegRaiseAnalyzer', 'glute-bridge': 'GluteBridgeAnalyzer',
    'pike-push-up': 'PikePushupAnalyzer', superman: 'SupermanAnalyzer', lunge: 'LungeAnalyzer',
    'split-squat': 'SplitSquatAnalyzer', 'bulgarian-split-squat': 'BulgarianSplitSquatAnalyzer',
    'incline-push-up': 'InclinePushupAnalyzer', 'side-lying-leg-raise': 'SideLegRaiseAnalyzer',
    'standing-calf-raise': 'StandingCalfRaiseAnalyzer', 'dead-bug': 'DeadBugAnalyzer',
  };

  test('A1. 정상 지원 16종은 기존과 같은 분석기 클래스를 생성', () => {
    for (const [routineId, cls] of Object.entries(SUPPORTED_CLASSES)) {
      assert.ok(createExerciseAnalyzer(routineId) instanceof poseModule[cls], `${routineId} → ${cls}`);
    }
  });

  test('A2. 미완성·미구현·미확인 ID는 분석기를 만들지 않음 (ID 통과 fallback 제거)', () => {
    assert.equal(createExerciseAnalyzer('side-plank'), null, 'conflict: 사이드 플랭크 측정 유형 누락 snapshot은 연결하지 않음(DURATION만 연결, D3)');
    // 3-4c: 마운틴 클라이머는 V13 REPS snapshot만 연결. legacy DURATION·측정 유형 누락/오류 snapshot은 conflict로 연결하지 않음
    assert.equal(createExerciseAnalyzer('mountain-climber', 'DURATION'), null, 'conflict: legacy DURATION snapshot');
    for (const bad of [undefined, null, 'TIME', 'reps']) assert.equal(createExerciseAnalyzer('mountain-climber', bad), null, `conflict: 측정 유형 ${String(bad)}`);
    // 06: 플러터킥은 V15 REPS snapshot만 연결. V15 이전 DURATION snapshot은 conflict
    assert.equal(createExerciseAnalyzer('flutter-kick', 'DURATION'), null, 'conflict: V15 이전 DURATION 플러터킥');
    assert.ok(createExerciseAnalyzer('flutter-kick', 'REPS') instanceof poseModule.FlutterKicksAnalyzer);
    // 05: 실험 카운터 4종은 REPS snapshot만 연결. 측정 유형 누락 snapshot은 conflict
    for (const id of ['jump-squat', 'reverse-crunch', 'burpee', 'sit-up']) {
      assert.equal(createExerciseAnalyzer(id), null, `conflict(측정 유형 누락) ${id}`);
    }
    for (const id of ['forward-lunge', 'reverse-lunge', 'jumping-lunge', 'unknown-exercise', 'toString']) {
      assert.equal(createExerciseAnalyzer(id), null, `unknown ${id}`);
    }
    // 이전에는 Routine 매핑이 없으면 입력 문자열을 AI ID로 그대로 통과시켰다
    for (const aiId of ['pushup', 'bird_dog', 'pike_pushup', 'side_lying_leg_raise', 'side_plank']) {
      assert.equal(createExerciseAnalyzer(aiId), null, `AI ID를 Routine ID처럼 통과시키지 않음: ${aiId}`);
    }
  });

  test('A3. legacy DURATION 마운틴 클라이머 snapshot(conflict): 정상 결과를 만들지 않고 기존 M10 안내로 정지, 재시도 없음', async () => {
    const root = await startWith(routine({ exerciseId: 'mountain-climber', measurementType: 'DURATION', sets: [{ seconds: 20 }, { seconds: 20 }] }));
    feedFrames = true; // 카메라 프레임은 계속 들어옴
    await advance(10 * 1000);
    assert.equal(ui.stage.phase.kind, 'exercising', '운동 진입·타이머 진행은 유지');
    assert.equal(ui.stage.currentReps, null, '분석기를 연결하지 않아 측정값 없음');
    await advance(10 * 1000 + 500);
    const pose = (await storedQueue()).filter((i) => i.kind === 'pose').length;
    assert.equal(pose, 0, '충돌 운동의 AI 결과가 정상 결과로 저장되지 않음');
    assert.equal((await localSession()).sets.length, 0, 'Workout 세트 결과 없음');
    assert.equal(ui.completeRenders, 0);
    assert.equal(stallAlerts().length, 1, '기존 M10 안내 재사용');
    assert.equal(ui.stage.pause, 'paused');
    const stuck = ui.stage.phase;
    await advance(500);
    await act(async () => { ui.stage.onPressResume(); }); await settle();
    assert.equal(ui.stage.phase.id, stuck.id, '같은 충돌 세트로 재시도하지 않음');
    await advance(20 * 1000);
    assert.equal(stallAlerts().length, 1, '안내 반복 없음');
    assert.equal((await storedQueue()).filter((i) => i.kind === 'pose').length, 0);
    await unmount(root);
  });

  // ---- readiness 훅: 실제 CameraReadiness로 실행 ----
  const { useCameraReadiness } = src('hooks/useCameraReadiness.ts');
  const probe = { r: null, ready: 0 };
  function Probe(props) { probe.r = useCameraReadiness({ ...props, onReady: () => { probe.ready += 1; } }); return null; }
  const fullBody = (t) => ({ timestampMs: t, width: 480, height: 640, landmarks: Array.from({ length: 33 }, () => [0.5, 0.5, 0, 1, 1]) });
  async function runReadiness(exercise, frameAt = fullBody, props = {}) {
    probe.r = null; probe.ready = 0;
    const root = createRoot(makeContainer()); liveRoots.add(root);
    await act(async () => { root.render(React.createElement(Probe, { exercise, stableMs: 100, ...props })); });
    await settle();
    const returned = [];
    for (let i = 0; i < 10; i += 1) {
      await act(async () => { returned.push(probe.r.pushFrame(frameAt(1000 + i * 50))); });
    }
    await settle();
    const { isReady, requiredJointCount: required, recognizedJointCount: recognized, jointStates, detailMessage, activeSide } = probe.r;
    const snapshot = { ready: probe.ready, isReady, required, recognized, jointStates, detailMessage, activeSide, returned };
    await unmount(root);
    return snapshot;
  }

  test('R1. 정상 종목 readiness 유지: 스쿼트·푸시업은 자기 프로필로 준비 완료', async () => {
    const squat = await runReadiness('squat');
    assert.equal(squat.ready, 1); assert.equal(squat.isReady, true);
    assert.equal(squat.required, 4, '스쿼트 lower 프로필(한쪽 4관절)');
    const pushup = await runReadiness('pushup');
    assert.equal(pushup.ready, 1); assert.equal(pushup.required, 6, '푸시업 full 프로필(한쪽 6관절)');
  });

  // Pose: READINESS_PROFILES.side_plank = either·full 6관절 + CameraReadiness가 반대쪽 어깨를 추가 검사(checkedLandmarks 7개).
  // 훅은 AI 프로필·결과를 그대로 사용한다(FE 복사·푸시업 대체 없음)
  test('R2. 사이드 플랭크는 AI side_plank 프로필로 readiness 실행(푸시업 대체 아님): 반대쪽 어깨까지 보여야 준비 완료', async () => {
    const r = await runReadiness('side_plank');
    assert.equal(r.ready, 1, '전신 관절 → 준비 완료 1회');
    assert.equal(r.isReady, true);
    assert.equal(r.required, 7, 'FE 표시 관절 수 = AI checkedLandmarks(한쪽 6 + 반대쪽 어깨)');
    assert.ok(r.returned.every((x) => x && x.exercise === 'side_plank'), 'AI side_plank readiness 결과');
    // 왼쪽 어깨(11)만 가린 프레임: 푸시업은 오른쪽 6관절로 준비 완료, 사이드 플랭크는 양쪽 어깨 조건으로 준비 안 됨
    const noLeftShoulder = (t) => { const f = fullBody(t); f.landmarks[11] = [0.5, 0.5, 0, 0, 0]; return f; };
    const pushup = await runReadiness('pushup', noLeftShoulder);
    assert.equal(pushup.ready, 1, '푸시업 프로필은 한쪽만 확인');
    const sp = await runReadiness('side_plank', noLeftShoulder);
    assert.equal(sp.ready, 0, '사이드 플랭크: 반대쪽 어깨 미인식 → 준비 완료 없음');
    assert.equal(sp.isReady, false);
    assert.ok(sp.returned.at(-1).missingLandmarks.includes('left_shoulder'), `반대쪽 어깨 누락 보고 (${sp.returned.at(-1).missingLandmarks})`);
  });

  test('R3. 운동 미지정(null)·미확인 ID도 준비 완료가 되지 않음', async () => {
    for (const exercise of [null, 'forward-lunge']) {
      const r = await runReadiness(exercise);
      assert.equal(r.ready, 0, String(exercise)); assert.equal(r.isReady, false); assert.equal(r.required, 0);
    }
  });

  test('R4. 계약 충돌(마운틴 클라이머)은 AI 프로필이 있어 기존 readiness 유지', async () => {
    const r = await runReadiness('mountain_climber');
    assert.equal(r.ready, 1); assert.equal(r.required, 6);
  });

  // 04-B: 표시 = AI 공개 결과(evaluatedSide·checkedLandmarks·missing·outOfFrame)만 사용. FE 쪽 추정·조건 복제 없음
  const hide = (...ids) => (t) => { const f = fullBody(t); for (const i of ids) f.landmarks[i] = [0.5, 0.5, 0, 0, 0]; return f; };
  // 왼쪽 지지 사이드 플랭크 근사: 왼쪽 6관절 + 위쪽(오른쪽) 어깨만 존재, 나머지 오른쪽 관절 없음
  const leftSupport = (hideUpperShoulder) => (t) => {
    const f = fullBody(t);
    for (const i of [14, 16, 24, 26, 28, 30, 32]) f.landmarks[i] = [null, null, null, null, null];
    if (hideUpperShoulder(t)) f.landmarks[12] = [0.5, 0.5, 0, 0.1, 1];
    return f;
  };
  const SP_LEFT = ['left_shoulder', 'left_elbow', 'left_wrist', 'left_hip', 'left_knee', 'left_ankle', 'right_shoulder'];
  test('R5. blocker: 쪽 선택 전 사이드 플랭크 반대쪽 어깨 누락 → AI evaluatedSide 왼쪽, 6/7 표시(5/6 아님)', async () => {
    const sp = await runReadiness('side_plank', leftSupport(() => true));
    const last = sp.returned.at(-1);
    assert.deepEqual([last.selectedSide, last.candidateSide, last.evaluatedSide], [null, null, 'left'], 'AI 공개 결과');
    assert.deepEqual(last.checkedLandmarks, SP_LEFT);
    assert.deepEqual(last.missingLandmarks, ['right_shoulder']);
    assert.equal(sp.ready, 0); assert.equal(sp.isReady, false);
    assert.equal(sp.required, 7); assert.equal(sp.recognized, 6);
    assert.equal(sp.activeSide, 'left', '표시 쪽 = evaluatedSide');
    assert.equal(sp.jointStates.left_elbow, 'recognized');
    assert.equal(sp.jointStates.right_shoulder, 'missing', '반대쪽 어깨 누락 표시');
    for (const j of ['elbow', 'wrist', 'hip', 'knee', 'ankle']) assert.equal(sp.jointStates[`right_${j}`], 'inactive', `AI가 검사하지 않은 right_${j}는 인식됨으로 표시하지 않음`);
    assert.match(sp.detailMessage, /\(6\/7 인식\)/, sp.detailMessage);
    assert.ok(!sp.detailMessage.includes('5/6'));
  });
  test('R6. 사이드 플랭크 안정화 → 준비 완료 → 반대쪽 어깨 가림(유예·해제): 표시가 AI 판정과 일치', async () => {
    // lockOnReady:false로 준비 후 변화까지 관찰(준비 화면은 lockOnReady:true라 준비 완료 결과를 고정한다)
    probe.r = null; probe.ready = 0;
    const root = createRoot(makeContainer()); liveRoots.add(root);
    await act(async () => { root.render(React.createElement(Probe, { exercise: 'side_plank', stableMs: 300, lockOnReady: false })); });
    await settle();
    const frameAt = leftSupport((t) => t >= 1500);
    const at = async (t) => { let out; await act(async () => { out = probe.r.pushFrame(frameAt(t)); }); await settle(); return { out, r: probe.r }; };
    let { out, r } = await at(1000);
    assert.deepEqual([out.status, out.candidateSide, out.evaluatedSide], ['stabilizing', 'left', 'left']);
    assert.deepEqual([r.requiredJointCount, r.recognizedJointCount, r.activeSide], [7, 7, 'left'], '안정화 중 7/7');
    assert.match(r.detailMessage, /7\/7 인식됨/);
    ({ out, r } = await at(1100)); ({ out, r } = await at(1200)); ({ out, r } = await at(1300));
    assert.deepEqual([out.status, out.selectedSide, out.evaluatedSide], ['ready', 'left', 'left']);
    assert.equal(r.isReady, true); assert.equal(probe.ready, 1);
    assert.match(r.detailMessage, /7\/7\) 인식 완료/);
    ({ out, r } = await at(1500)); // 반대쪽 어깨 가림: lostMs(500) 유예 중
    assert.deepEqual([out.ready, out.observable, out.selectedSide, out.evaluatedSide], [true, false, 'left', 'left']);
    assert.deepEqual([r.requiredJointCount, r.recognizedJointCount], [7, 6], '유예 중에도 누락 어깨 반영');
    assert.equal(r.jointStates.right_shoulder, 'missing');
    for (let t = 1600; t <= 2000; t += 100) ({ out, r } = await at(t));
    assert.deepEqual([out.ready, out.selectedSide, out.candidateSide, out.evaluatedSide], [false, null, null, 'left'], 'lostMs 후 해제');
    assert.deepEqual([r.isReady, r.requiredJointCount, r.recognizedJointCount, r.activeSide], [false, 7, 6, 'left']);
    assert.match(r.detailMessage, /인식 대기 신체 점: 어깨 \(6\/7 인식\)/);
    await unmount(root);
  });
  test('R7. 다른 운동 표시 회귀: 표시 관절 = AI checkedLandmarks(추가 검사 없음)', async () => {
    const pushup = await runReadiness('pushup', hide(12), { side: 'left' });
    assert.equal(pushup.ready, 1); assert.equal(pushup.required, 6); assert.equal(pushup.recognized, 6);
    assert.equal(pushup.jointStates.right_shoulder, 'inactive', '고정 쪽 밖 관절은 검사하지 않음');
    const squat = await runReadiness('squat', hide(25)); // 왼쪽 무릎 가림 → AI가 오른쪽 선택
    assert.equal(squat.ready, 1); assert.equal(squat.required, 4); assert.equal(squat.recognized, 4);
    assert.equal(squat.jointStates.right_knee, 'recognized'); assert.equal(squat.jointStates.left_knee, 'inactive');
    const bird = await runReadiness('bird_dog', hide(25)); // 양쪽
    assert.equal(bird.ready, 0); assert.equal(bird.required, 12); assert.equal(bird.recognized, 11);
    assert.equal(bird.jointStates.left_knee, 'missing');
    const jack = await runReadiness('jumping_jack');
    assert.equal(jack.ready, 1); assert.equal(jack.required, 12);
    const calf = await runReadiness('standing_calf_raise');
    assert.equal(calf.ready, 1); assert.equal(calf.required, 6, '어깨·골반·무릎·발목·뒤꿈치·발끝');
    // 첫 프레임 전: AI 검사 결과가 없으므로 관절 수를 만들지 않음
    probe.r = null;
    const root = createRoot(makeContainer()); liveRoots.add(root);
    await act(async () => { root.render(React.createElement(Probe, { exercise: 'squat', stableMs: 100 })); });
    await settle();
    assert.deepEqual([probe.r.requiredJointCount, probe.r.recognizedJointCount], [0, 0]);
    await unmount(root);
  });
});

// ---------------------------------------------------------------------
// 3-1c: SET_FEEDBACK 코치 이벤트의 주 측정값
// ---------------------------------------------------------------------
describe('3-1c — SET_FEEDBACK 주 측정값', () => {
  const events = [];
  beforeEach(() => {
    events.length = 0; testMeasure.value = null; testMeasure.summary = null;
    stores.tts.setState({ sendCoachEvent: (e) => { events.push(e); return false; } });
  });
  afterEach(() => { testMeasure.value = null; testMeasure.summary = null; stores.tts.setState({ sendCoachEvent: () => false }); });
  const setFeedback = () => events.filter((e) => e.eventType === 'SET_FEEDBACK');

  test('F1. REPS(스쿼트): actualReps = count, 보조 holdSeconds는 actualDurationSeconds로 보내지 않음', async () => {
    const root = await startWith(routine({ exerciseId: 'squat', measurementType: 'REPS', sets: [{ reps: 7 }, { reps: 7 }] }));
    testMeasure.summary = { count: 7, holdSeconds: 4.2 };
    testMeasure.value = { count: 7, holdSeconds: 4.2 };
    await pushOneFrame(); await settle();
    assert.equal(ui.stage.phase.kind, 'resting');
    assert.equal(setFeedback().length, 1);
    assert.equal(setFeedback()[0].actualReps, 7);
    assert.equal(setFeedback()[0].actualDurationSeconds, undefined);
    assert.equal((await localSession()).sets[0].actualDurationSeconds, null, 'Workout 세트에도 보조 holdSeconds 미저장');
    await unmount(root);
  });

  test('F2. DURATION(플랭크): actualDurationSeconds = floor(holdSeconds), count는 actualReps로 보내지 않음', async () => {
    const root = await startWith(routine({ exerciseId: 'plank', measurementType: 'DURATION', sets: [{ seconds: 20 }, { seconds: 20 }] }));
    testMeasure.summary = { count: 3, holdSeconds: 18.9 };
    feedFrames = true;
    await advance(20 * 1000 + 500);
    assert.equal(ui.stage.phase.kind, 'resting', '기존 타이머 정책으로 종료');
    assert.equal(setFeedback().length, 1);
    assert.equal(setFeedback()[0].actualReps, undefined);
    assert.equal(setFeedback()[0].actualDurationSeconds, 18);
    const set = (await localSession()).sets[0];
    assert.deepEqual([set.actualReps, set.actualDurationSeconds], [null, 18], 'Workout 세트: count 미저장, AI 유지 시간 18초(타이머 20초 아님)');
    await unmount(root);
  });
});

// ---------------------------------------------------------------------
// 3-2: 대표 운동 실제 분석기 검증 (측정값 주입 없음)
// 프레임은 barofit-pose 자체 테스트(squat/plank/pushup_activity)의 합성 관절 생성 방식을 따른 것이며 실제 사람 관절 기록이 아니다.
// 검증 대상: 실제 분석기 출력 → 화면(HUD) → 세트 종료 → Workout 세트·AI 원본 저장의 FE 데이터 전달.
// ---------------------------------------------------------------------
describe('3-2 — 대표 운동 실제 분석기 연동 (스쿼트·플랭크·푸시업)', () => {
  const SIDE_IDS = { left: [11, 13, 15, 23, 25, 27], right: [12, 14, 16, 24, 26, 28] };
  const blank = () => Array.from({ length: 33 }, () => [0, 0, 0, 0, 0]);
  const squatFrame = (t, knee) => {
    const p = blank();
    for (const [side, q] of [['left', 0.9], ['right', 0.8]]) {
      const a = (knee * Math.PI) / 180;
      const pts = [[0.5, 0.15], [0.55, 0.25], [0.6, 0.35], [0.5, 0.35], [0.5, 0.6], [0.5 + 0.22 * Math.sin(a), 0.6 - 0.22 * Math.cos(a)]];
      SIDE_IDS[side].forEach((id, i) => { p[id] = [...pts[i], 0, q, q]; });
    }
    return { timestampMs: t, width: 1000, height: 1000, landmarks: p };
  };
  const plankFrame = (t) => {
    const p = blank();
    for (const [side, c] of [['left', 0.9], ['right', 0.8]]) {
      const xy = [[0.2, 0.3], [0.2, 0.5], [0.1, 0.5], [0.5, 0.3], [0.7, 0.3], [0.9, 0.3]];
      SIDE_IDS[side].forEach((id, i) => { p[id] = [...xy[i], 0, c, c]; });
    }
    return { timestampMs: t, width: 1000, height: 1000, landmarks: p };
  };
  const pushupFrame = (t, phase) => {
    const p = blank();
    const s = [0.25, 0.3 + 0.2 * phase], h = [0.55, 0.4 + 0.05 * phase], a = [0.85, 0.45];
    const k = [(h[0] + a[0]) / 2, (h[1] + a[1]) / 2];
    for (const [j, xy] of [[11, s], [13, [0.3, 0.5]], [15, [0.3, 0.7]], [23, h], [25, k], [27, a]]) p[j] = [...xy, 0, 0.9, 0.9];
    return { timestampMs: t, width: 640, height: 360, landmarks: p };
  };
  let clock = 0;
  /** 100ms마다 실제 관절 프레임을 넣으며 시계를 진행 (타이머·분석기가 같은 시간축) */
  async function feed(ms, make) {
    for (let t = 0; t < ms; t += 100) {
      await act(async () => { clock += 100; ui.camera.onPoseFrame(make(clock), { frameId: clock, inferenceMs: 1 }); mock.timers.tick(100); });
      if (t % 500 === 400) await settle();
    }
    await settle();
  }
  const poseItems = async () => (await storedQueue()).filter((i) => i.kind === 'pose');
  beforeEach(() => { clock = 0; testMeasure.value = null; testMeasure.summary = null; });

  test('S1. 스쿼트(REPS): AI 동작 완료 시 횟수 증가 → 횟수 링(목표 대비)·잔여 시간 표시 → 목표 3회에서 종료·저장', async () => {
    const root = await startWith(routine({ exerciseId: 'squat', measurementType: 'REPS', sets: [{ reps: 3 }, { reps: 3 }] }));
    // 08-3: 세트 최초 인식 안정화(약 300ms)는 타이머를 소모하지 않으므로 첫 1초('운동 시작')가 지나도록 안정화 시간만큼 더 준비 자세
    await feed(1500, (t) => squatFrame(t, 170)); // 서 있는 준비 자세
    assert.equal(ui.hud.kind, 'reps', '횟수형 HUD = 횟수 링');
    assert.equal(ui.hud.target, 3, '링 진행률 기준 = 현재 세트 목표 3회');
    const seen = [];
    for (let rep = 1; rep <= 3; rep += 1) {
      await feed(1000, (t) => squatFrame(t, 90)); // 앉기: 아직 동작 미완료
      if (rep < 3) assert.equal(ui.hud.reps ?? 0, rep - 1, `${rep}회차 하강 중에는 횟수 증가 없음`);
      await feed(1000, (t) => squatFrame(t, 170)); // 일어서기: AI가 1회 완료 판정
      if (rep < 3) { seen.push(ui.hud.reps); assert.equal(ui.hud.seconds, remaining(), '링 옆 잔여 시간 = PhaseTimer'); }
    }
    assert.deepEqual(seen, [1, 2], '실제 AI count가 링에 1→2로 표시');
    assert.equal(ui.stage.phase.kind, 'resting', '목표 3회 도달 → 기존 세트 완료 흐름');
    const set = (await localSession()).sets[0];
    assert.deepEqual([set.actualReps, set.actualDurationSeconds], [3, null], 'Workout: actualReps = AI count');
    const [item] = await poseItems();
    assert.equal(item.payload.exercise, 'squat');
    assert.equal(item.payload.summary.count, 3, 'AI 원본 summary 보존');
    await unmount(root);
  });

  test('S2. 플랭크(DURATION): 타이머·가로 진행률 바, 링 없음, 유효 자세 시간은 타이머와 분리, 타이머로 종료, AI 유지 시간 저장', async () => {
    const root = await startWith(routine({ exerciseId: 'plank', measurementType: 'DURATION', sets: [{ seconds: 20 }, { seconds: 20 }] }));
    // 08-3: 최초 인식 안정화(약 300ms)는 타이머를 소모하지 않으므로 그만큼 더 진행한 시점이 타이머 경과 10초
    await feed(10 * 1000 + 300, plankFrame);
    assert.equal(ui.hud.kind, 'duration', '시간형 HUD = 타이머 + 가로 진행률 바 (횟수 링 아님)');
    assert.equal(ui.hud.seconds, remaining(), '타이머 = PhaseTimer 잔여 시간');
    assert.equal(ui.hud.seconds, 10);
    assert.ok(Math.abs(ui.hud.progress - 0.5) < 1e-9, '진행률 = 경과/목표 시간');
    assert.equal(typeof ui.hud.holdSeconds, 'number', 'AI 유효 자세 유지 시간 별도 표시');
    assert.ok(ui.hud.holdSeconds >= 0 && ui.hud.holdSeconds < 10, `유효 자세 시간(${ui.hud.holdSeconds})은 경과 시간(10초)과 다른 AI 값`);
    await feed(9 * 1000, plankFrame);
    assert.equal(ui.stage.phase.kind, 'exercising', '유효 자세 시간과 무관하게 타이머 만료 전 진행');
    await feed(1500, plankFrame);
    assert.equal(ui.stage.phase.kind, 'resting', '기존 타이머 정책으로 종료');
    const [item] = await poseItems();
    const hold = item.payload.summary.holdSeconds;
    assert.equal(typeof hold, 'number');
    const set = (await localSession()).sets[0];
    assert.deepEqual([set.actualReps, set.actualDurationSeconds], [null, Math.floor(hold)], 'Workout: actualDurationSeconds = floor(AI holdSeconds)');
    assert.ok(set.actualDurationSeconds < 20, `저장값(${set.actualDurationSeconds})은 타이머 20초가 아닌 AI 유효 자세 시간`);
    await unmount(root);
  });

  test('S3. 푸시업(REPS): 실제 분석기 횟수 → 목표 2회 종료·저장', async () => {
    const root = await startWith(routine({ exerciseId: 'push-up', measurementType: 'REPS', sets: [{ reps: 2 }, { reps: 2 }] }));
    let i = 0;
    const next = (t) => { const ph = i < 30 ? 0 : (1 - Math.cos(((i - 30) * 2 * Math.PI) / 20)) / 2; i += 1; return pushupFrame(t, ph); };
    for (let guard = 0; guard < 40 && ui.stage.phase.kind === 'exercising'; guard += 1) await feed(500, next);
    assert.equal(ui.stage.phase.kind, 'resting', '목표 2회 도달로 종료');
    const set = (await localSession()).sets[0];
    assert.deepEqual([set.actualReps, set.actualDurationSeconds], [2, null]);
    assert.equal((await poseItems())[0].payload.exercise, 'pushup');
    await unmount(root);
  });
});

// ---------------------------------------------------------------------
// 실제 분석기 REPS 통합 검증 공통 (3-3a·3-3b). 3-3a 본문을 옮긴 것이며 단언은 동일하다.
// c: { routineId, poseId, cls, mode, view, make(t), mid, end, width?, height? }
// ---------------------------------------------------------------------
const { poseSupport, poseSupportForSnapshot, readinessAvailability, poseBodyView } = src('services/poseExerciseIds.ts');
const events = [];
let clock = 0;
function resetRealReps() {
  clock = 0; events.length = 0; testMeasure.value = null; testMeasure.summary = null; warmedPhaseId = null;
  stores.tts.setState({ sendCoachEvent: (e) => { events.push(e); return false; } });
}
/** 07-A: 같은 자세(생성기 시간 고정)로 프레임만 공급. 시계·타이머는 100ms씩 진행한다 */
async function feedStatic(make, ms, width = 1000, height = 1000) {
  const frozen = clock;
  for (let t = 0; t < ms; t += 100) {
    await act(async () => {
      ui.camera.onPoseFrame({ timestampMs: 0, width, height, landmarks: make(frozen) }, { frameId: 0, inferenceMs: 1 });
      mock.timers.tick(100);
    });
    if (t % 500 === 0) await settle();
  }
  await settle();
}
/**
 * 동작 시작부터의 경과 시간(ms)으로 합성 관절을 만들고 100ms마다 실제 프레임 + 시계 진행.
 * 07-A: 세트(phase)의 첫 공급이면 Controller 안정화(300ms) 동안 시작 자세를 먼저 보여 준다(동작 시간축은 그대로)
 */
async function feedUntil(untilMs, make, width = 1000, height = 1000) {
  const id = ui.stage?.phase?.id;
  if (id !== undefined && id !== warmedPhaseId) { warmedPhaseId = id; await feedStatic(make, WARM_FRAMES * 100, width, height); }
  while (clock < untilMs) {
    await act(async () => {
      clock += 100;
      ui.camera.onPoseFrame({ timestampMs: 10000 + clock, width, height, landmarks: make(clock) }, { frameId: clock, inferenceMs: 1 });
      mock.timers.tick(100);
    });
    if (clock % 500 === 0) await settle();
  }
  await settle();
}
async function verifyRealRepsExercise(c) {
  const feedCase = (until) => feedUntil(until, c.make, c.width, c.height);
  // 분석기·readiness·촬영 방향 연결
  assert.deepEqual(poseSupport(c.routineId), { status: 'supported', poseId: c.poseId });
  assert.ok(createExerciseAnalyzer(c.routineId, 'REPS') instanceof poseModule[c.cls], `${c.routineId} → ${c.cls}`);
  const hasProfile = (id) => Object.prototype.hasOwnProperty.call(poseModule.READINESS_PROFILES, id);
  assert.deepEqual(readinessAvailability(c.routineId, hasProfile, 'REPS'), { availability: 'available', poseId: c.poseId });
  assert.equal(poseModule.READINESS_PROFILES[c.poseId].mode, c.mode, 'AI readiness 프로필 연결');
  assert.equal(poseBodyView(c.routineId), c.view);

  const fx = routine({ exerciseId: c.routineId, measurementType: 'REPS', sets: [{ reps: 3 }, { reps: 3 }] });
  const set1 = fx.exercise.sets[0].id;
  const root = await startWith(fx);
  await feedCase(c.mid);
  assert.equal(ui.hud.kind, 'reps', '횟수 링');
  assert.equal(ui.hud.target, 3, '링 진행률 기준 = 현재 세트 목표 3회');
  assert.equal(ui.hud.reps, 1, '두 번째 동작 도중: 완료된 1회만 표시(동작 완료 시에만 증가)');
  assert.equal(ui.hud.seconds, remaining(), '링 옆 잔여 시간 = PhaseTimer');
  assert.equal(ui.stage.phase.kind, 'exercising');

  // 목표 도달 후에도 프레임을 더 넣어 완료 처리 중 중복 종료·중복 저장이 없는지 확인
  await feedCase(c.end + 1500);
  assert.equal(ui.stage.phase.kind, 'resting', '목표 3회 도달 → 세트 종료');
  const feedback = events.filter((e) => e.eventType === 'SET_FEEDBACK');
  assert.equal(feedback.length, 1, 'SET_FEEDBACK 1회');
  assert.equal(feedback[0].exerciseId, c.routineId);
  assert.equal(feedback[0].actualReps, 3);
  assert.equal(feedback[0].actualDurationSeconds, undefined);
  const session = await localSession();
  assert.equal(session.sets.length, 1, 'Workout 세트 결과 1건(중복 없음)');
  assert.deepEqual([session.sets[0].routineSetId, session.sets[0].actualReps, session.sets[0].actualDurationSeconds], [set1, 3, null]);
  const pose = (await storedQueue()).filter((i) => i.kind === 'pose');
  assert.equal(pose.length, 1, 'AI 결과 큐 1건(중복 없음)');
  const payload = pose[0].payload;
  assert.deepEqual([payload.schemaVersion, payload.type, payload.exercise, payload.summary.exercise, payload.summary.count],
    ['2.0', 'set.completed', c.poseId, c.poseId, 3], 'AI 원본 set.completed 보존');
  assert.equal(typeof payload.engineVersion, 'string');
  assert.ok(payload.summary.items && Object.keys(payload.summary.items).length > 0, 'AI 항목별 집계(items) 원본 유지');
  assert.equal(pose[0].routineSetId, set1);
  await unmount(root);
}

// ---------------------------------------------------------------------
// 3-3a: 기존 안정 분석기 3종 실제 분석기 통합 (측정값·finish 주입 없음)
// 프레임은 barofit-pose 자체 테스트(jumping_jack/leg_raise/pike_pushup)의 시간 기반 합성 관절 생성 방식을 따른다.
// 실제 사람 관절 기록이 아니며 자세 인식 정확도·실기기 검증을 뜻하지 않는다.
// ---------------------------------------------------------------------
describe('3-3a — 점핑잭·레그 레이즈·파이크 푸시업 실제 분석기 연동', () => {
  const blank = (fill) => Array.from({ length: 33 }, () => (fill ? [...fill] : [null, null, null, null, null]));
  const jumpingJack = (t) => {
    const phase = (t % 1000) / 1000, w = 0.4 + (2.1 - 0.4) * (1 - Math.cos(2 * Math.PI * phase)) / 2;
    const h = (1 - Math.cos(2 * Math.PI * phase)) / 2, ang = ((10 + h * 165) * Math.PI) / 180;
    const a = blank([0.5, 0.2, 0, 1, 1]);
    a[11] = [0.4, 0.3, 0, 1, 1]; a[12] = [0.6, 0.3, 0, 1, 1]; a[23] = [0.43, 0.55, 0, 1, 1]; a[24] = [0.57, 0.55, 0, 1, 1];
    a[27] = [0.5 - w * 0.1, 0.9, 0, 1, 1]; a[28] = [0.5 + w * 0.1, 0.9, 0, 1, 1];
    a[15] = [a[11][0] - 0.23 * Math.sin(ang), 0.3 + 0.23 * Math.cos(ang), 0, 1, 1];
    a[16] = [a[12][0] + 0.23 * Math.sin(ang), 0.3 + 0.23 * Math.cos(ang), 0, 1, 1];
    return a;
  };
  const legRaise = (t) => {
    const angle = 5 + 80 * (1 - Math.cos((2 * Math.PI * t) / 4000)) / 2, r = (angle * Math.PI) / 180;
    const lm = blank();
    for (const [s, h, k, a, dy] of [[11, 23, 25, 27, 0], [12, 24, 26, 28, 0.015]]) {
      lm[s] = [0.2, 0.7 + dy, 0, 1, 1]; lm[h] = [0.45, 0.7 + dy, 0, 1, 1];
      lm[k] = [0.45 + 0.22 * Math.cos(r), 0.7 + dy - 0.22 * Math.sin(r), 0, 1, 1];
      lm[a] = [lm[k][0] + 0.22 * Math.cos(r), lm[k][1] - 0.22 * Math.sin(r), 0, 1, 1];
    }
    return lm;
  };
  const pikePushup = (t) => {
    const progress = (1 - Math.cos((2 * Math.PI * t) / 4000)) / 2;
    const top = [[350, 350], [275, 500], [200, 650], [500, 200], [650, 420], [800, 650], [300, 430]];
    const bottom = [[180, 500], [250, 580], [200, 650], [500, 250], [650, 450], [800, 650], [100, 600]];
    const pts = top.map((a, i) => a.map((v, j) => v + (bottom[i][j] - v) * progress));
    const lm = blank();
    for (const ids of [[11, 13, 15, 23, 25, 27], [12, 14, 16, 24, 26, 28]]) for (let j = 0; j < 6; j += 1) lm[ids[j]] = [pts[j][0] / 1000, pts[j][1] / 1000, 0, 1, 1];
    lm[0] = [pts[6][0] / 1000, pts[6][1] / 1000, 0, 1, 1];
    return lm;
  };

  const CASES = [
    { routineId: 'jumping-jack', poseId: 'jumping_jack', cls: 'JumpingJackAnalyzer', mode: 'both', view: 'front', make: jumpingJack, mid: 1500, end: 3300 },
    { routineId: 'leg-raise', poseId: 'leg_raise', cls: 'LegRaiseAnalyzer', mode: 'either', view: 'side', make: legRaise, mid: 6000, end: 12300 },
    { routineId: 'pike-push-up', poseId: 'pike_pushup', cls: 'PikePushupAnalyzer', mode: 'either', view: 'side', make: pikePushup, mid: 6000, end: 12500 },
  ];
  for (const c of CASES) {
    test(`${c.routineId}: 실제 분석기 → 횟수 링·목표 3회 종료 → SET_FEEDBACK·Workout·AI 원본 저장, 중복 없음`, () => verifyRealRepsExercise(c));
  }
  beforeEach(resetRealReps);
  afterEach(() => { stores.tts.setState({ sendCoachEvent: () => false }); });
});

// ---------------------------------------------------------------------
// 3-3b: 실험 분석기 5종 실제 분석기 통합 (측정값·finish 주입 없음)
// 프레임은 barofit-pose cycle_models.test.mjs의 합성 관절 생성 방식(동작 중/정지 자세)을 1초 주기로 반복한 것이다.
// experimental-0.1 분석기의 FE 연동 검증이며 실제 자세 판정 정확도·실기기 검증을 뜻하지 않는다.
// ---------------------------------------------------------------------
describe('3-3b — 실험 분석기 5종 실제 분석기 연동', () => {
  /** cycle_models.test.mjs frame(id, t, active) — 왼쪽 관절만 입력(분석기가 관측된 쪽을 선택) */
  const cycleLandmarks = (id, active) => {
    const points = Array.from({ length: 33 }, () => [null, null, null, null, null]);
    const put = (i, x, y) => { points[i] = [x, y, 0, 1, 1]; };
    put(11, 0.4, 0.2); put(23, 0.4, 0.4); put(25, 0.4, 0.6); put(27, active ? 0.62 : 0.4, active ? 0.6 : 0.85);
    if (id === 'standing_calf_raise') { put(29, 0.4, active ? 0.80 : 0.89); put(31, 0.46, 0.90); }
    if (id === 'incline_pushup') { put(11, 0.3, 0.3); put(13, 0.3, 0.5); put(15, active ? 0.5 : 0.3, active ? 0.5 : 0.70); put(23, 0.6, 0.5); }
    if (id === 'side_lying_leg_raise') { put(11, 0.2, 0.55); put(23, 0.5, 0.55); put(25, 0.66, active ? 0.40 : 0.55); put(27, 0.82, active ? 0.25 : 0.55); }
    return points;
  };
  /** 1초 주기: 0.4초 시작 자세 → 0.4초 동작 → 0.2초 복귀. AI는 복귀 시점(0.8·1.8·2.8초)에 1회 완료 */
  const cycle = (id) => (t) => { const p = t % 1000; return cycleLandmarks(id, p >= 400 && p < 800); };
  const CASES = [
    { routineId: 'split-squat', poseId: 'split_squat', cls: 'SplitSquatAnalyzer', view: 'side' },
    { routineId: 'bulgarian-split-squat', poseId: 'bulgarian_split_squat', cls: 'BulgarianSplitSquatAnalyzer', view: 'side' },
    { routineId: 'incline-push-up', poseId: 'incline_pushup', cls: 'InclinePushupAnalyzer', view: 'side' },
    { routineId: 'standing-calf-raise', poseId: 'standing_calf_raise', cls: 'StandingCalfRaiseAnalyzer', view: 'side' },
    { routineId: 'side-lying-leg-raise', poseId: 'side_lying_leg_raise', cls: 'SideLegRaiseAnalyzer', view: 'front' },
  ].map((c) => ({ ...c, mode: 'either', make: cycle(c.poseId), mid: 1600, end: 3000, width: 800, height: 800 }));

  beforeEach(resetRealReps);
  afterEach(() => { stores.tts.setState({ sendCoachEvent: () => false }); });
  for (const c of CASES) {
    test(`${c.routineId}: 실제 분석기 → 횟수 링·목표 3회 종료 → SET_FEEDBACK·Workout·AI 원본 저장, 중복 없음`, () => verifyRealRepsExercise(c));
  }

  test('readiness: 5종 모두 자기 AI 프로필로 준비 완료, 카프레이즈는 발뒤꿈치·발끝 관절이 필요', () => {
    for (const c of CASES) {
      const readiness = new poseModule.CameraReadiness({ exercise: c.poseId });
      let r;
      for (let t = 0; t <= 1500; t += 100) r = readiness.pushFrame({ timestampMs: t, width: 800, height: 800, landmarks: cycleLandmarks(c.poseId, false) });
      assert.equal(r.ready, true, `${c.poseId} 준비 완료`);
      assert.equal(r.exercise, c.poseId, '다른 운동 프로필로 대체하지 않음');
    }
    assert.deepEqual([...poseModule.READINESS_PROFILES.standing_calf_raise.joints], ['shoulder', 'hip', 'knee', 'ankle', 'heel', 'foot_index']);
    for (const [index, name] of [[29, 'left_heel'], [31, 'left_foot_index']]) {
      const readiness = new poseModule.CameraReadiness({ exercise: 'standing_calf_raise' });
      let r;
      for (let t = 0; t <= 1500; t += 100) {
        const landmarks = cycleLandmarks('standing_calf_raise', false);
        landmarks[index] = [null, null, null, null, null];
        r = readiness.pushFrame({ timestampMs: t, width: 800, height: 800, landmarks });
      }
      assert.equal(r.ready, false, `${name} 없으면 준비 완료 아님`);
      assert.deepEqual(r.missingLandmarks, [name]);
    }
  });

  test('명시적 분석기 ID 유지: 스플릿·불가리안 분리, 인클라인 푸시업은 일반 푸시업 분석기로 대체하지 않음', () => {
    assert.ok(createExerciseAnalyzer('split-squat') instanceof poseModule.SplitSquatAnalyzer);
    assert.ok(!(createExerciseAnalyzer('split-squat') instanceof poseModule.BulgarianSplitSquatAnalyzer));
    assert.ok(createExerciseAnalyzer('bulgarian-split-squat') instanceof poseModule.BulgarianSplitSquatAnalyzer);
    assert.ok(createExerciseAnalyzer('incline-push-up') instanceof poseModule.InclinePushupAnalyzer);
    assert.ok(!(createExerciseAnalyzer('incline-push-up') instanceof poseModule.PushupAnalyzer));
  });
});

// ---------------------------------------------------------------------
// 3-3c: 버드독·데드버그 실제 분석기 통합 (측정값·finish 주입 없음, 좌우 규칙은 AI 실제 동작을 따름)
//  - 버드독: barofit-pose bird-dog-v1-parity.json.gz 'normal' 합성 시퀀스(오른다리 1회). 왼쪽 동작은 MediaPipe 좌우 관절 쌍을 교환해 만든다
//  - 데드버그(experimental-0.1): cycle_models.test.mjs의 dead_bug 합성 관절(좌/우)
// 합성 관절 기반 FE 연동 검증이며 실제 자세 판정 정확도·실기기 검증을 뜻하지 않는다.
// ---------------------------------------------------------------------
describe('3-3c — 버드독·데드버그 실제 분석기 연동', () => {
  const zlib = require('node:zlib');
  const birdRows = zlib.gunzipSync(fs.readFileSync(nm('@barofit/pose/tests/js/fixtures/bird-dog-v1-parity.json.gz'))).toString('utf8').trim().split('\n').map((l) => JSON.parse(l));
  const birdNormal = birdRows.filter((r) => r.case === 'normal' && r.frame).map((r) => r.frame); // 0~5000ms, 50ms 간격, 1000x600
  const PAIRS = [[1, 4], [2, 5], [3, 6], [7, 8], [9, 10]];
  for (let i = 11; i <= 31; i += 2) PAIRS.push([i, i + 1]);
  const swapSides = (landmarks) => { const l = landmarks.map((p) => [...p]); for (const [a, b] of PAIRS) [l[a], l[b]] = [l[b], l[a]]; return l; };
  const SEQ_MS = 5100;
  /** 오른다리 → 왼다리 → 오른다리 (각 5.1초). 시퀀스가 끝나면 마지막 자세 유지 */
  const birdDog = (t) => {
    const k = Math.min(2, Math.floor(t / SEQ_MS));
    const rel = Math.min(5000, t - k * SEQ_MS);
    const frame = birdNormal[Math.round(rel / 50)];
    return k === 1 ? swapSides(frame.landmarks) : frame.landmarks;
  };
  const deadBugLandmarks = (active, side) => {
    const points = Array.from({ length: 33 }, () => [null, null, null, null, null]);
    const off = side === 'left' ? 0 : 1;
    const put = (i, x, y) => { points[i + off] = [x, y, 0, 1, 1]; };
    put(11, 0.2, 0.55); put(23, 0.5, 0.55); put(25, active ? 0.7 : 0.5, active ? 0.5 : 0.32); put(27, active ? 0.62 : 0.4, active ? 0.6 : 0.85);
    // 07-A: AI readiness(dead_bug both·full)가 요구하는 반대쪽 시작 자세와 양팔(위로 든 팔꿈치·손목). 분석기 횟수는 직접 호출 결과와 동일
    const other = 1 - off;
    for (const [i, x, y] of [[11, 0.2, 0.55], [23, 0.5, 0.55], [25, 0.5, 0.32], [27, 0.4, 0.85]]) points[i + other] = [x, y, 0, 1, 1];
    for (const o of [0, 1]) { points[13 + o] = [0.2, 0.4, 0, 1, 1]; points[15 + o] = [0.2, 0.25, 0, 1, 1]; }
    return points;
  };
  /** 1초 주기 왼쪽 → 오른쪽 → 왼쪽 교대 (0.4초 동작). AI는 복귀 시점마다 쪽과 무관하게 1회 합산 */
  const deadBug = (t) => { const p = t % 1000; const side = Math.floor(t / 1000) % 2 === 0 ? 'left' : 'right'; return deadBugLandmarks(p >= 400 && p < 800, side); };

  beforeEach(resetRealReps);
  afterEach(() => { stores.tts.setState({ sendCoachEvent: () => false }); });
  const lastPose = async () => (await storedQueue()).filter((i) => i.kind === 'pose').at(-1);

  test('bird-dog: 좌우 각 1회씩 합산(R·L·R = 3), sideCounts·holdSeconds는 AI 원본에만, Workout은 count만', async () => {
    await verifyRealRepsExercise({ routineId: 'bird-dog', poseId: 'bird_dog', cls: 'BirdDogAnalyzer', mode: 'both', view: 'side',
      make: birdDog, mid: SEQ_MS + 3000, end: SEQ_MS * 2 + 4200, width: 1000, height: 600 });
    // mid(왼다리를 뻗어 유지 중): 1회만 표시 → 한쪽 동작 완료 전 증가 없음 (공통 함수에서 검증)
    const payload = (await lastPose()).payload;
    assert.deepEqual(payload.summary.details.sideCounts, { left: 1, right: 2 }, 'AI 실제 좌우 카운트 원본 보존');
    assert.deepEqual(payload.summary.details.repetitions.map((r) => r.side), ['right', 'left', 'right']);
    assert.equal(typeof payload.summary.holdSeconds, 'number');
    assert.ok(payload.summary.holdSeconds > 0, 'AI가 count와 holdSeconds를 함께 반환');
    const set = (await storedQueue()).filter((i) => i.kind !== 'pose').at(-1).session.sets[0];
    assert.deepEqual([set.actualReps, set.actualDurationSeconds], [3, null], 'Workout: count만 actualReps, 보조 holdSeconds 미저장');
    assert.equal(events.filter((e) => e.eventType === 'SET_FEEDBACK')[0].actualDurationSeconds, undefined);
  });

  test('dead-bug(experimental): 왼쪽·오른쪽 교대 동작을 AI가 쪽과 무관하게 1회씩 합산, FE는 count 그대로 사용', async () => {
    await verifyRealRepsExercise({ routineId: 'dead-bug', poseId: 'dead_bug', cls: 'DeadBugAnalyzer', mode: 'both', view: 'side',
      make: deadBug, mid: 1600, end: 3000, width: 800, height: 800 });
    const payload = (await lastPose()).payload;
    assert.deepEqual(payload.summary.details.repetitions.map((r) => r.metrics.side), ['left', 'right', 'left'], '좌·우·좌 각 1회');
    assert.equal(payload.summary.count, 3, 'count 3을 두 배·절반으로 변환하지 않음');
    const set = (await storedQueue()).filter((i) => i.kind !== 'pose').at(-1).session.sets[0];
    assert.equal(set.actualReps, 3);
  });

  test('both readiness: 양쪽 필수 관절이 보이면 준비 완료, 한쪽 관절 하나라도 없으면 미완료, 다른 프로필로 대체 없음', () => {
    const readyOf = (exercise, landmarks, width, height) => {
      const r0 = new poseModule.CameraReadiness({ exercise });
      let r;
      for (let t = 0; t <= 1500; t += 100) r = r0.pushFrame({ timestampMs: t, width, height, landmarks });
      return r;
    };
    assert.deepEqual([...poseModule.READINESS_PROFILES.bird_dog.joints], ['shoulder', 'elbow', 'wrist', 'hip', 'knee', 'ankle']);
    assert.equal(poseModule.READINESS_PROFILES.bird_dog.mode, 'both');
    assert.equal(poseModule.READINESS_PROFILES.dead_bug.mode, 'both');
    const birdStart = birdNormal[0].landmarks;
    let r = readyOf('bird_dog', birdStart, 1000, 600);
    assert.deepEqual([r.ready, r.exercise, r.selectedSide], [true, 'bird_dog', 'both'], '버드독 시작 자세(양쪽 관절) 준비 완료');
    const noLeftWrist = birdStart.map((p) => [...p]); noLeftWrist[15] = [null, null, null, null, null];
    r = readyOf('bird_dog', noLeftWrist, 1000, 600);
    assert.deepEqual([r.ready, r.missingLandmarks], [false, ['left_wrist']]);

    const deadBugStart = Array.from({ length: 33 }, () => [null, null, null, null, null]);
    for (const off of [0, 1]) {
      const put = (i, x, y) => { deadBugStart[i + off] = [x, y + off * 0.02, 0, 1, 1]; };
      put(11, 0.3, 0.6); put(13, 0.3, 0.4); put(15, 0.3, 0.25); put(23, 0.55, 0.6); put(25, 0.65, 0.4); put(27, 0.8, 0.42);
    }
    r = readyOf('dead_bug', deadBugStart, 800, 800);
    assert.deepEqual([r.ready, r.selectedSide], [true, 'both'], '데드버그 양쪽 관절 준비 완료');
    const noRightAnkle = deadBugStart.map((p) => [...p]); noRightAnkle[28] = [null, null, null, null, null];
    r = readyOf('dead_bug', noRightAnkle, 800, 800);
    assert.deepEqual([r.ready, r.missingLandmarks], [false, ['right_ankle']], '한쪽 발목 누락 → 미완료');
    assert.equal(readyOf('pushup', noRightAnkle, 800, 800).ready, true, '참고: 한쪽(either) 프로필이었다면 통과 → both 프로필이 대체되지 않았음을 확인');
  });
});

// ---------------------------------------------------------------------
// 3-3d: 런지·수퍼맨 실제 분석기 통합 (측정값·finish 주입 없음)
//  - 런지(experimental-0.1): cycle_models.test.mjs 합성 관절(기본 하체 분기), 좌·우 교대
//  - 수퍼맨: superman.test.mjs 합성 관절(엎드려 팔다리 들어 올렸다 내리기, 4초 주기)
// 합성 관절 기반 FE 연동 검증이며 실제 자세 판정 정확도·실기기 검증을 뜻하지 않는다.
// ---------------------------------------------------------------------
describe('3-3d — 런지·수퍼맨 실제 분석기 연동', () => {
  const lungeLandmarks = (active, side) => {
    const points = Array.from({ length: 33 }, () => [null, null, null, null, null]);
    const off = side === 'left' ? 0 : 1;
    const put = (i, x, y) => { points[i + off] = [x, y, 0, 1, 1]; };
    put(11, 0.4, 0.2); put(23, 0.4, 0.4); put(25, 0.4, 0.6); put(27, active ? 0.62 : 0.4, active ? 0.6 : 0.85);
    return points;
  };
  /** 1초 주기 왼쪽 → 오른쪽 → 왼쪽 교대 (0.4초 동작) */
  const lunge = (t) => { const p = t % 1000; const side = Math.floor(t / 1000) % 2 === 0 ? 'left' : 'right'; return lungeLandmarks(p >= 400 && p < 800, side); };
  const superman = (t) => {
    const r = ((25 * (1 - Math.cos((2 * Math.PI * t) / 4000))) / 2) * Math.PI / 360;
    const h = [500, 550], s = [500 - 220 * Math.cos(r), 550 - 220 * Math.sin(r)], k = [500 + 190 * Math.cos(r), 550 - 190 * Math.sin(r)];
    const a = [k[0] + 180 * Math.cos(r), k[1] - 180 * Math.sin(r)], e = [s[0] - 100 * Math.cos(r), s[1] - 100 * Math.sin(r)];
    const w = [e[0] - 100 * Math.cos(r), e[1] - 100 * Math.sin(r)];
    const lm = Array.from({ length: 33 }, () => [null, null, null, null, null]);
    for (const ids of [[11, 13, 15, 23, 25, 27], [12, 14, 16, 24, 26, 28]]) for (let j = 0; j < 6; j += 1) { const [x, y] = [s, e, w, h, k, a][j]; lm[ids[j]] = [x / 1000, y / 1000, 0, 1, 1]; }
    return lm;
  };
  beforeEach(resetRealReps);
  afterEach(() => { stores.tts.setState({ sendCoachEvent: () => false }); });
  const lastPose = async () => (await storedQueue()).filter((i) => i.kind === 'pose').at(-1);
  const lastSet = async () => (await storedQueue()).filter((i) => i.kind !== 'pose').at(-1).session.sets[0];

  test('lunge(experimental): 좌·우 교대 동작을 AI가 1회씩 합산, forward-lunge 등 별개 항목과 혼동 없음', async () => {
    assert.deepEqual(poseSupport('forward-lunge'), { status: 'unknown', poseId: null }, '별개 카탈로그 항목은 분석기 연결 안 함');
    assert.equal(createExerciseAnalyzer('forward-lunge'), null);
    await verifyRealRepsExercise({ routineId: 'lunge', poseId: 'lunge', cls: 'LungeAnalyzer', mode: 'either', view: 'side',
      make: lunge, mid: 1600, end: 3000, width: 800, height: 800 });
    const payload = (await lastPose()).payload;
    assert.deepEqual(payload.summary.details.repetitions.map((r) => r.metrics.side), ['left', 'right', 'left'], '좌·우·좌 각 1회');
    assert.equal(payload.summary.count, 3, 'AI count 그대로 (FE 변환 없음)');
    assert.equal((await lastSet()).actualReps, 3);
  });

  test('superman: count는 actualReps, 보조 holdSeconds·holdBasis는 AI 원본에만 (DURATION 처리 없음)', async () => {
    await verifyRealRepsExercise({ routineId: 'superman', poseId: 'superman', cls: 'SupermanAnalyzer', mode: 'either', view: 'side',
      make: superman, mid: 6000, end: 11400 });
    const payload = (await lastPose()).payload;
    assert.equal(typeof payload.summary.holdSeconds, 'number');
    assert.ok(payload.summary.holdSeconds > 0, 'AI가 count와 holdSeconds를 함께 반환');
    assert.ok('holdBasis' in payload.summary.details, 'AI 보조 측정 원본(holdBasis) 보존');
    assert.equal(payload.summary.details.repetitions.length, 3);
    const set = await lastSet();
    assert.deepEqual([set.actualReps, set.actualDurationSeconds], [3, null], 'Workout: count만, 유지 시간 미저장');
    const feedback = events.filter((e) => e.eventType === 'SET_FEEDBACK')[0];
    assert.deepEqual([feedback.actualReps, feedback.actualDurationSeconds], [3, undefined]);
  });
});

// ---------------------------------------------------------------------
// 3-4a: 글루트 브리지 실제 분석기 통합 (REPS 확정, 측정값·finish 주입 없음)
// 프레임은 barofit-pose glute_bridge.test.mjs의 합성 관절(엉덩이 들어 올렸다 내리기, 4초 주기)을 따른다.
// 합성 관절 기반 FE 연동 검증이며 실제 자세 판정 정확도·실기기 검증을 뜻하지 않는다.
// ---------------------------------------------------------------------
describe('3-4a — 글루트 브리지 실제 분석기 연동 (REPS)', () => {
  const gluteBridge = (t) => {
    const extension = 120 + 60 * (1 - Math.cos((2 * Math.PI * t) / 4000)) / 2;
    const s = [200, 700], k = [700, 400], sk = Math.hypot(500, 300), offset = (sk / 2) * Math.tan(((180 - extension) * Math.PI) / 360);
    const h = [450 + (300 / sk) * offset, 550 + (500 / sk) * offset], a = [780, 700];
    const lm = Array.from({ length: 33 }, () => [null, null, null, null, null]);
    for (const ids of [[11, 23, 25, 27], [12, 24, 26, 28]]) for (let j = 0; j < 4; j += 1) { const [x, y] = [s, h, k, a][j]; lm[ids[j]] = [x / 1000, y / 1000, 0, 1, 1]; }
    return lm;
  };
  beforeEach(resetRealReps);
  afterEach(() => { stores.tts.setState({ sendCoachEvent: () => false }); });

  test('glute-bridge: 들어 올렸다 시작 높이로 복귀 시 1회, 횟수형 HUD, holdSeconds null이어도 REPS 결과 저장', async () => {
    // mid 6000ms = 두 번째 동작의 최고점(들어 올린 상태): 완료된 1회만 표시 (공통 함수에서 검증)
    await verifyRealRepsExercise({ routineId: 'glute-bridge', poseId: 'glute_bridge', cls: 'GluteBridgeAnalyzer', mode: 'either', view: 'side',
      make: gluteBridge, mid: 6000, end: 11500 });
    const payload = (await storedQueue()).filter((i) => i.kind === 'pose').at(-1).payload;
    assert.equal(payload.summary.holdSeconds, null, 'AI는 반복 운동의 holdSeconds를 null로 반환');
    assert.equal(payload.summary.details.repetitions.length, 3);
    assert.ok(payload.summary.details.repetitions.every((r) => typeof r.metrics.tempo.topHoldMs === 'number'), '상단 정지 시간은 회차별 AI 원본(tempo.topHoldMs)에만');
    const set = (await storedQueue()).filter((i) => i.kind !== 'pose').at(-1).session.sets[0];
    assert.deepEqual([set.actualReps, set.actualDurationSeconds], [3, null], '유지 시간이 횟수·actualDurationSeconds로 저장되지 않음');
  });
});

// ---------------------------------------------------------------------
// 3-4c: 마운틴 클라이머 실제 분석기 통합 (Routine V13 REPS, 측정값·finish 주입 없음)
// 프레임은 barofit-pose mountain_climber.test.mjs의 합성 관절(높은 플랭크 측면, packet)을 따르며
// 1초 주기 중 400~800ms 동안 한쪽 무릎만 당겼다가(0.75 → 0.47) 복귀하고, 매 초 좌·우를 교대한다.
// 합성 관절 기반 FE 연동 검증이며 실제 자세 판정 정확도·실기기 검증을 뜻하지 않는다.
// legacy DURATION snapshot 차단은 A3(단일 운동)와 아래 L1~L3(이어하기·다음 운동)에서 검증한다.
// ---------------------------------------------------------------------
describe('3-4c — 마운틴 클라이머 실제 분석기 연동 (REPS)', () => {
  /** mode: 'cycle'(좌우 교대 왕복) | 'still'(높은 플랭크 정지) | 'hold'(왼쪽 무릎 당긴 채 유지) */
  const mcFrame = (t, mode = 'cycle') => {
    const p = t % 1000, side = Math.floor(t / 1000) % 2, active = mode === 'cycle' && p >= 400 && p < 800;
    const lm = Array.from({ length: 33 }, () => [null, null, null, null, null]);
    const place = (i, x, y) => { lm[i] = [x, y, 0, 1, 1]; };
    for (const j of [0, 1]) {
      place(11 + j, 0.3, 0.43); place(15 + j, 0.31, 0.76); place(23 + j, 0.6, 0.45);
      place(25 + j, (active && j === side) || (mode === 'hold' && j === 0) ? 0.47 : 0.75, 0.55); place(27 + j, 0.9, 0.69);
      // 07-A: AI readiness(full)가 요구하는 팔꿈치. 실제 MediaPipe 입력에는 항상 있으며 분석기 횟수에는 영향 없음(직접 호출 결과 동일)
      place(13 + j, 0.305, 0.6);
    }
    return lm;
  };
  /** 호출 시점부터의 경과 시간으로 프레임 생성(새 세트 분석기가 동작 처음부터 관측하도록) */
  async function feedMc(ms, mode = 'cycle') { const t0 = clock; await feedUntil(clock + ms, (t) => mcFrame(t - t0, mode), 800, 600); }
  /** 프레임 없이 시계만 진행해 지정 운동·세트의 운동 단계까지 이동 */
  async function untilPhase(exerciseIndex, set) {
    for (let i = 0; i < 600; i += 1) {
      const ph = ui.stage?.phase;
      if (ph?.kind === 'exercising' && ph.exerciseIndex === exerciseIndex && ph.set === set) return;
      await advance(250);
    }
    assert.fail(`HARNESS: ${exerciseIndex}번 운동 ${set}세트에 도달하지 않음`);
  }
  /** 여러 운동 snapshot (routine()과 같은 형식) */
  function multi(items) {
    const parts = items.map((it) => routine(it));
    const exercises = parts.map((part, i) => ({ ...part.exercise, order: i + 1 }));
    return { snapshot: { ...parts[0].snapshot, exercises }, sessions: parts.map((part) => part.sessions[0]), exercises };
  }
  const MC = (sets) => ({ exerciseId: 'mountain-climber', measurementType: 'REPS', sets: sets.map((reps) => ({ reps })) });
  const LEGACY_MC = { exerciseId: 'mountain-climber', measurementType: 'DURATION', sets: [{ seconds: 20 }] };
  const poseItems = async () => (await storedQueue()).filter((i) => i.kind === 'pose');
  /** 큐에 마지막으로 기록된 세션 (운동 완료 후 로컬 세션이 지워져도 확인 가능, report 항목 제외) */
  const lastSession = async () => (await storedQueue()).filter((i) => i.session).at(-1).session;
  const feedbacks = () => events.filter((e) => e.eventType === 'SET_FEEDBACK');
  beforeEach(resetRealReps);
  afterEach(() => { stores.tts.setState({ sendCoachEvent: () => false }); testMeasure.value = null; testMeasure.summary = null; });

  test('C1. 공통 하니스: 실제 분석기 → 횟수 링·목표 3회 종료 → SET_FEEDBACK·Workout·AI 원본 저장, 중복 없음', async () => {
    // mid 1500ms: 1회(왼쪽) 완료 후 두 번째 동작 전, end 2800ms: 3회(왼·오·왼) 완료
    await verifyRealRepsExercise({ routineId: 'mountain-climber', poseId: 'mountain_climber', cls: 'MountainClimberAnalyzer', mode: 'either', view: 'side',
      make: mcFrame, mid: 1500, end: 2800, width: 800, height: 600 });
    const payload = (await poseItems()).at(-1).payload;
    assert.equal(payload.engineVersion, 'mountain-climber-0.5');
    assert.deepEqual(payload.summary.details.repetitions.map((r) => r.metrics.side), ['left', 'right', 'left'], 'AI 반복 기록(좌우) 원본 유지');
    assert.equal(payload.summary.holdSeconds, null);
    assert.equal(typeof payload.summary.observedSeconds, 'number', '보조 observedSeconds는 원본에만');
  });

  test('C2. 한쪽 무릎 왕복 = 1회, 반대쪽 = +1회, 좌우 한 쌍 = 2회 (FE 변환 없음). 정지·당긴 채 유지는 횟수 아님', async () => {
    const root = await startWith(routine(MC([16, 16])));
    await feedMc(3000, 'still');
    assert.equal(ui.stage.currentReps, 0, '높은 플랭크 자세 진입만으로는 0회');
    await feedMc(3000, 'hold');
    assert.equal(ui.stage.currentReps, 0, '무릎을 당긴 채 복귀하지 않으면 0회(미완료 동작)');
    await feedMc(1000, 'still');
    const before = ui.stage.currentReps;
    assert.ok(before <= 1, `복귀 시점에 최대 1회만 인정: ${before}`);
    const start = before;
    await feedMc(900);
    assert.equal(ui.stage.currentReps, start + 1, '왼쪽 무릎 왕복 완료 → +1');
    await feedMc(1000);
    assert.equal(ui.stage.currentReps, start + 2, '오른쪽 왕복 완료 → +1 (좌우 한 쌍 = 2회)');
    assert.equal(ui.hud.reps, ui.stage.currentReps, 'HUD 횟수 = AI count 그대로');
    await feedMc(2000);
    assert.equal(ui.stage.currentReps, start + 4, '두 쌍 = 4회');
    assert.equal(ui.stage.phase.kind, 'exercising', '목표 16회 미만 → 세트 진행');
    await unmount(root);
  });

  test('C3. 세트 목표 16·20·24회(snapshot targets): 각 세트가 자기 목표에서 종료, 휴식 중 다음 세트 목표, 결과 actualReps = count', async () => {
    const fx = routine(MC([16, 20, 24]));
    const root = await startWith(fx);
    const targets = [16, 20, 24];
    for (let set = 1; set <= 3; set += 1) {
      if (set > 1) await untilPhase(0, set);
      const target = targets[set - 1];
      assert.equal(ui.stage.targetReps, target, `${set}세트 목표 ${target}회`);
      await feedMc((target - 2) * 1000 + 900);
      assert.deepEqual([ui.hud.kind, ui.hud.target, ui.hud.reps], ['reps', target, target - 1], `${set}세트 REPS 링: count / 현재 세트 목표`);
      assert.equal(ui.stage.currentReps, target - 1, `${set}세트 ${target - 1}회: 아직 진행`);
      assert.equal(ui.stage.phase.kind, 'exercising');
      assert.equal(ui.hud.seconds, remaining(), '링 옆 잔여 시간 = 기존 PhaseTimer');
      await feedMc(2500);
      if (set < 3) {
        assert.equal(ui.stage.phase.kind, 'resting', `${set}세트 ${target}회 도달 → 종료`);
        assert.equal(ui.stage.targetReps, targets[set], `휴식 중 표시 목표 = 다음(${set + 1})세트 ${targets[set]}회`);
      }
    }
    assert.ok(ui.completeRenders > 0, '마지막 세트 24회 → 운동 완료');
    const session = await lastSession();
    assert.deepEqual(session.sets.map((x) => [x.routineSetId, x.actualReps, x.actualDurationSeconds]),
      fx.exercise.sets.map((x, i) => [x.id, targets[i], null]), 'Workout 저장: actualReps = AI count, 시간 null');
    const pose = await poseItems();
    assert.deepEqual(pose.map((i) => [i.routineSetId, i.payload.summary.count]), fx.exercise.sets.map((x, i) => [x.id, targets[i]]), 'AI 결과 세트별 1건');
    assert.deepEqual(feedbacks().map((e) => [e.exerciseId, e.actualReps, e.actualDurationSeconds]),
      targets.map((n) => ['mountain-climber', n, undefined]), 'SET_FEEDBACK 주 측정값 count');
    await unmount(root);
  });

  test('C4. 기존 60초 타이머 만료 종료 유지: 목표 미달이면 실제 count로 저장', async () => {
    const fx = routine(MC([24, 24]));
    const root = await startWith(fx);
    await feedMc(4900); // 5회
    await feedMc(EXERCISE_DURATION_SECONDS * 1000 - 4900 + 1000, 'still');
    assert.equal(ui.stage.phase.kind, 'resting', '타이머 만료로 세트 종료');
    assert.equal(stallAlerts().length, 0, '측정 프레임이 있으므로 M10 정지 아님');
    const set = (await localSession()).sets[0];
    assert.deepEqual([set.routineSetId, set.actualReps, set.actualDurationSeconds], [fx.exercise.sets[0].id, 5, null]);
    assert.deepEqual(feedbacks().map((e) => e.actualReps), [5]);
    assert.equal((await poseItems()).length, 1);
    await unmount(root);
  });

  test('C5. 수동 일시정지·재개 후 누적 count 유지, 세트 결과 중복 없음', async () => {
    const root = await startWith(routine(MC([16, 16])));
    await feedMc(5900); // 6회
    assert.equal(ui.stage.currentReps, 6);
    await act(async () => { ui.stage.onPressMenu(); }); await settle();
    assert.equal(ui.stage.pause, 'paused');
    await feedMc(3000); // 일시정지 중 프레임은 측정하지 않음
    assert.equal(ui.stage.currentReps, 6, '일시정지 중 증가·손실 없음');
    await resumeWithFrames((t) => mcFrame(t, 'still'), 800, 600);
    assert.equal(ui.stage.currentReps, 6, '재개 후 누적 6회 유지');
    await feedMc(10900);
    assert.equal(ui.stage.phase.kind, 'resting', '16회 도달 → 종료');
    assert.deepEqual((await localSession()).sets.map((x) => x.actualReps), [16]);
    assert.equal((await poseItems()).length, 1);
    await unmount(root);
  });

  test('C6. REPS checkpoint·이어하기: 같은 세트·snapshot 목표로 실제 분석기 재연결, 결과 저장', async () => {
    const fx = routine(MC([16, 20]));
    let root = await startWith(fx);
    await feedMc(16 * 1000);
    await untilPhase(0, 2);
    await feedMc(3900);
    await act(async () => { ui.stage.onPressMenu(); }); await settle();
    await advance(500);
    await act(async () => { ui.stage.onPressStop(); }); await settle();
    await advance(500);
    await act(async () => { ui.stage.onConfirmStop(); }); await settle();
    const draft = useWorkoutDraftStore.getState().draft;
    assert.deepEqual([draft.exerciseId, draft.phase, draft.set, draft.targetReps], ['mountain-climber', 'exercising', 2, 20], 'checkpoint = 2세트 목표 20회');
    await unmount(root);

    root = await mount({ resume: '1' });
    assert.deepEqual([ui.stage.phase.set, ui.stage.targetReps], [2, 20], '이어하기: 2세트 목표 20회');
    await resumeWithFrames((t) => mcFrame(t, 'still'), 800, 600);
    await feedMc(1500);
    assert.deepEqual([ui.hud.kind, ui.hud.reps, ui.hud.target], ['reps', 1, 20], '이어하기 후 실제 분석기 count로 REPS 링');
    await feedMc(18 * 1000 + 400);
    assert.ok(ui.completeRenders > 0, '20회 → 마지막 세트 완료');
    const session = await lastSession();
    assert.deepEqual(session.sets.map((x) => [x.routineSetId, x.actualReps, x.actualDurationSeconds]),
      [[fx.exercise.sets[0].id, 16, null], [fx.exercise.sets[1].id, 20, null]]);
    assert.equal((await poseItems()).length, 2, 'AI 결과 중복 없음');
    await unmount(root);
  });

  test('C7. 루틴 내 다음 운동 전환: 스쿼트 → 마운틴 클라이머(REPS) 실제 분석기 연결', async () => {
    const fx = multi([{ exerciseId: 'squat', measurementType: 'REPS', sets: [{ reps: 2 }] }, MC([3])]);
    const root = await startWith(fx);
    // 앞 운동(스쿼트)은 기존 3-1b/3-1c 방식(실제 Squat 분석기 출력의 count만 지정)으로 2회 종료. 마운틴 클라이머는 주입 없이 실제 분석기
    testMeasure.value = { count: 2 }; testMeasure.summary = { count: 2 };
    await pushOneFrame(); // 07-A: Controller 안정화 후 측정
    testMeasure.value = null; testMeasure.summary = null;
    assert.notEqual(ui.stage.phase.kind, 'exercising', '스쿼트 세트 종료');
    await untilPhase(1, 1);
    assert.equal(ui.stage.targetReps, 3);
    await feedMc(1500);
    assert.deepEqual([ui.hud.kind, ui.hud.reps, ui.hud.target], ['reps', 1, 3], '다음 운동 REPS 링');
    await feedMc(1400);
    assert.ok(ui.completeRenders > 0, '마운틴 클라이머 3회 → 루틴 완료');
    const session = await lastSession();
    assert.deepEqual(session.sets.map((x) => [x.routineSetId, x.actualReps]), [[fx.exercises[0].sets[0].id, 2], [fx.exercises[1].sets[0].id, 3]]);
    assert.deepEqual((await poseItems()).map((i) => i.payload.exercise), ['squat', 'mountain_climber']);
    await unmount(root);
  });

  test('L1. legacy DURATION 마운틴 클라이머가 다음 운동으로 등장: 분석기 미연결·결과 없음·기존 M10 정지', async () => {
    const fx = multi([{ exerciseId: 'squat', measurementType: 'REPS', sets: [{ reps: 2 }] }, LEGACY_MC]);
    const root = await startWith(fx);
    testMeasure.value = { count: 2 }; testMeasure.summary = { count: 2 }; // 앞 운동 스쿼트만 기존 방식으로 2회 종료
    await pushOneFrame(); // 07-A: Controller 안정화 후 측정
    testMeasure.value = null; testMeasure.summary = null;
    await untilPhase(1, 1);
    await feedMc(3000); // 실제 동작 프레임이 들어와도
    assert.equal(ui.hud.kind, 'duration', 'legacy snapshot은 기존 DURATION 표시 유지(REPS로 강제 변경 없음)');
    await feedMc(17 * 1000 + 500);
    assert.equal(ui.stage.currentReps, null, '분석기 미연결 → 측정값 없음');
    assert.equal(stallAlerts().length, 1, '기존 M10 안내로 정지');
    const stuck = ui.stage.phase;
    await advance(500);
    await act(async () => { ui.stage.onPressResume(); }); await settle();
    assert.equal(ui.stage.phase.id, stuck.id, '같은 충돌 세트 재시도 없음');
    const session = await localSession();
    assert.deepEqual(session.sets.map((x) => x.routineSetId), [fx.exercises[0].sets[0].id], '스쿼트 결과만, 마운틴 클라이머 결과 없음');
    assert.deepEqual((await poseItems()).map((i) => i.payload.exercise), ['squat']);
    assert.equal(session.routineSnapshot.exercises[1].measurementType, 'DURATION', 'snapshot 미변경');
    assert.equal(session.routineSnapshot.exercises[1].sets[0].targetDurationSeconds, 20, '시간 목표를 횟수로 변환하지 않음');
    await unmount(root);
  });

  test('L2. legacy DURATION checkpoint를 V13 REPS 화면 snapshot으로 이어하기: 세션 snapshot 기준으로 차단(계약 우회 없음)', async () => {
    const legacy = routine(LEGACY_MC);
    let root = await startWith(legacy);
    await act(async () => { ui.stage.onPressMenu(); }); await settle();
    await advance(500);
    await act(async () => { ui.stage.onPressStop(); }); await settle();
    await advance(500);
    await act(async () => { ui.stage.onConfirmStop(); }); await settle();
    await unmount(root);
    const before = await offline.getLocalWorkout(owner);
    assert.equal(before.session.routineSnapshot.exercises[0].measurementType, 'DURATION');

    // 같은 루틴·세트 ID가 V13 이후 REPS 16회로 다시 내려온 상황(화면 store만 갱신, 진행 세션 snapshot은 그대로)
    const exercise = { ...legacy.exercise, measurementType: 'REPS', sets: legacy.exercise.sets.map((x) => ({ ...x, targetReps: 16, targetDurationSeconds: null })) };
    stores.today.setState({ routineSnapshot: { ...legacy.snapshot, exercises: [exercise] },
      sessions: [{ ...legacy.sessions[0], measurementType: 'REPS', reps: 16 }] });
    root = await mount({ resume: '1' });
    await resumeWithFrames((t) => mcFrame(t, 'still'), 800, 600);
    await feedMc(EXERCISE_DURATION_SECONDS * 1000 + 500);
    assert.equal(ui.stage.currentReps, null, '세션 snapshot(DURATION)과 다른 화면 계약으로 분석기를 만들지 않음');
    assert.equal(stallAlerts().length, 1, '기존 M10 정지 경로');
    assert.equal((await poseItems()).length, 0, 'AI 결과 없음');
    const after = await offline.getLocalWorkout(owner);
    assert.equal(after.session.sets.length, 0, 'Workout 결과 없음');
    assert.deepEqual(after.session.routineSnapshot, before.session.routineSnapshot, '진행 세션 snapshot·checkpoint 대상 미변경');
    await unmount(root);
  });

  test('L3. legacy DURATION checkpoint를 같은 DURATION snapshot으로 이어하기: 기존 conflict 차단 유지', async () => {
    let root = await startWith(routine(LEGACY_MC));
    await act(async () => { ui.stage.onPressMenu(); }); await settle();
    await advance(500);
    await act(async () => { ui.stage.onPressStop(); }); await settle();
    await advance(500);
    await act(async () => { ui.stage.onConfirmStop(); }); await settle();
    await unmount(root);
    root = await mount({ resume: '1' });
    await resumeWithFrames((t) => mcFrame(t, 'still'), 800, 600);
    await feedMc(3000);
    assert.equal(ui.hud.kind, 'duration', 'legacy DURATION 표시 유지');
    await feedMc(17 * 1000 + 500);
    assert.equal(ui.stage.currentReps, null);
    assert.equal(stallAlerts().length, 1);
    assert.equal((await poseItems()).length, 0);
    assert.equal((await offline.getLocalWorkout(owner)).session.sets.length, 0);
    await unmount(root);
  });

  test('L4. 잘못된 REPS 목표(snapshot targetReps 누락)는 보정하지 않고 기존 무효 목표 정지', async () => {
    const fx = routine({ exerciseId: 'mountain-climber', measurementType: 'REPS', sets: [{ reps: 16 }, { reps: null }] });
    fx.exercise.sets[1].targetReps = null;
    const root = await startWith(fx);
    await feedMc(16 * 1000);
    await untilPhase(0, 2);
    assert.equal(ui.stage.targetReps, 0, '누락 목표를 다른 세트 값(16)으로 대체하지 않음');
    await feedMc(EXERCISE_DURATION_SECONDS * 1000 + 500);
    assert.deepEqual((await localSession()).sets.map((x) => x.actualReps), [16], '무효 목표 세트 결과 저장 없음');
    assert.equal((await poseItems()).length, 1);
    await unmount(root);
  });
});

// ---------------------------------------------------------------------
// 3-4d: 사이드 플랭크 (DURATION, 주 측정값 holdSeconds)
// 합성 관절: 1000×1000 px 기준 전완 지지 사이드 플랭크. 아래쪽(지지) 어깨 11+d, 위쪽 어깨 11+(1−d)로 좌우를 만든다.
// mode: ok(정상) | drop(골반 처짐) | bent(무릎 굽힘). 실제 사람 관절 기록이 아니며 자세 정확도·실기기 검증을 뜻하지 않는다.
// 04단계: Pose 49762dd READINESS_PROFILES.side_plank로 FE 지원 상태 supported(DURATION snapshot만 연결).
//  - P1: 실제 분석기·readiness 출력 계약 / P2: 지원 상태·snapshot 계약
//  - D1~D5: FE DURATION 세션 연동(HUD·세트 종료·저장·일시정지·conflict·운동 전환·checkpoint)
// ---------------------------------------------------------------------
describe('3-4d — 사이드 플랭크 (DURATION)', () => {
  const spLandmarks = (support = 'left', mode = 'ok') => {
    const lm = Array.from({ length: 33 }, () => [null, null, null, null, null]);
    const P = (i, x, y) => { lm[i] = [x / 1000, y / 1000, 0, 1, 1]; };
    const d = support === 'left' ? 0 : 1;
    P(11 + d, 300, 500); P(13 + d, 310, 580); P(15 + d, 200, 585);
    P(23 + d, ...(mode === 'drop' ? [550, 585] : [550, 560]));
    P(25 + d, ...(mode === 'bent' ? [660, 520] : [675, 590]));
    P(27 + d, 800, 620);
    P(11 + (1 - d), 300, 420);
    return lm;
  };
  async function feedSp(ms, support = 'left', mode = 'ok') { await feedUntil(clock + ms, () => spLandmarks(support, mode)); }
  async function untilPhase(exerciseIndex, set) {
    for (let i = 0; i < 600; i += 1) {
      const ph = ui.stage?.phase;
      if (ph?.kind === 'exercising' && ph.exerciseIndex === exerciseIndex && ph.set === set) return;
      await advance(250);
    }
    assert.fail(`HARNESS: ${exerciseIndex}번 운동 ${set}세트에 도달하지 않음`);
  }
  async function stopAndSaveDraft() {
    await act(async () => { ui.stage.onPressMenu(); }); await settle();
    await advance(500);
    await act(async () => { ui.stage.onPressStop(); }); await settle();
    await advance(500);
    await act(async () => { ui.stage.onConfirmStop(); }); await settle();
  }
  const SP = (seconds, measurementType = 'DURATION') => ({ exerciseId: 'side-plank', measurementType, sets: seconds.map((s) => ({ seconds: s })) });
  const poseItems = async () => (await storedQueue()).filter((i) => i.kind === 'pose');
  const lastSession = async () => (await storedQueue()).filter((i) => i.session).at(-1).session;
  const feedbacks = () => events.filter((e) => e.eventType === 'SET_FEEDBACK');
  const SP_SUPPORTED = poseSupport('side-plank').status === 'supported';
  const WHEN_SUPPORTED = { skip: !SP_SUPPORTED && 'side-plank가 supported가 아님(지원 상태 회귀)' };
  beforeEach(resetRealReps);
  afterEach(() => { stores.tts.setState({ sendCoachEvent: () => false }); });

  test('P1. 실제 SidePlankAnalyzer·readiness 계약(AI 단독, FE 연동 아님): 좌·우 정상 유지만 holdSeconds 누적, count null, side_plank 프로필', () => {
    const run = (support, mode) => {
      const a = new poseModule.SidePlankAnalyzer(); let r;
      for (let t = 100; t <= 5000; t += 100) r = a.pushFrame({ timestampMs: 10000 + t, width: 1000, height: 1000, landmarks: spLandmarks(support, mode) });
      return { r, s: a.finish()[0].summary };
    };
    for (const support of ['left', 'right']) {
      const { r, s } = run(support, 'ok');
      assert.equal(r.side, support, `${support} 지지 쪽 판정`);
      assert.equal(s.count, null);
      assert.ok(Math.abs(s.holdSeconds - 4.6) < 1e-6, `${support}: 4.9초 관측 중 확인 0.3초 제외 4.6초 (${s.holdSeconds})`);
      assert.ok(s.holdSeconds < s.observedSeconds, '유효 유지 시간 < 관측 시간');
      assert.deepEqual(s.details.sideHoldSeconds, support === 'left' ? { left: s.holdSeconds, right: 0 } : { left: 0, right: s.holdSeconds });
    }
    for (const [mode, code] of [['drop', 'HIP_DROP'], ['bent', 'KNEE_BENT']]) {
      const { r, s } = run('left', mode);
      assert.equal(s.holdSeconds, 0, `${mode}: 잘못된 자세는 유지 시간 0`);
      assert.deepEqual(r.codes, [code]);
    }
    // AI readiness 프로필(49762dd): either·full 6관절, 반대쪽 어깨 추가 검사
    assert.deepEqual(JSON.parse(JSON.stringify(poseModule.READINESS_PROFILES.side_plank)),
      { mode: 'either', joints: ['shoulder', 'elbow', 'wrist', 'hip', 'knee', 'ankle'] }, 'AI side_plank readiness 프로필');
    const ready = (support, dropUpperShoulder) => {
      const rd = new poseModule.CameraReadiness({ exercise: 'side_plank' }); let r;
      for (let t = 0; t <= 1500; t += 100) {
        const lm = spLandmarks(support, 'ok');
        if (dropUpperShoulder) lm[11 + (support === 'left' ? 1 : 0)] = [null, null, null, null, null];
        r = rd.pushFrame({ timestampMs: 20000 + t, width: 1000, height: 1000, landmarks: lm });
      }
      return r;
    };
    for (const support of ['left', 'right']) {
      const ok = ready(support, false);
      assert.equal(ok.ready, true, `${support} 지지: 지지쪽 6관절 + 위쪽 어깨 → 준비 완료`);
      assert.equal(ok.selectedSide, support);
      const other = support === 'left' ? 'right' : 'left';
      const ng = ready(support, true);
      assert.equal(ng.ready, false, `${support} 지지: 위쪽(반대쪽) 어깨 누락 → 준비 안 됨`);
      assert.ok(ng.missingLandmarks.includes(`${other}_shoulder`), `${other}_shoulder 누락 보고 (${ng.missingLandmarks})`);
    }
  });

  test('P2. supported 상태 계약: DURATION snapshot만 분석기·readiness 연결, REPS·누락·잘못된 값은 conflict, 촬영 방향 정면(#96)', () => {
    assert.deepEqual(poseSupport('side-plank'), { status: 'supported', poseId: 'side_plank' });
    assert.ok(createExerciseAnalyzer('side-plank', 'DURATION') instanceof poseModule.SidePlankAnalyzer, 'DURATION → SidePlankAnalyzer');
    for (const type of ['REPS', undefined, null, 'TIME', 'duration']) {
      assert.deepEqual(poseSupportForSnapshot('side-plank', type), { status: 'conflict', poseId: 'side_plank' }, `snapshot ${String(type)}`);
      assert.equal(createExerciseAnalyzer('side-plank', type), null, `analyzer ${String(type)}`);
    }
    const hasProfile = (id) => Object.prototype.hasOwnProperty.call(poseModule.READINESS_PROFILES, id);
    assert.deepEqual(readinessAvailability('side-plank', hasProfile, 'DURATION'), { availability: 'available', poseId: 'side_plank' }, 'AI side_plank 프로필 사용');
    for (const type of ['REPS', undefined, 'TIME']) {
      assert.deepEqual(readinessAvailability('side-plank', hasProfile, type), { availability: 'contract_conflict', poseId: 'side_plank' }, `readiness ${String(type)}`);
    }
    assert.deepEqual(readinessAvailability('side-plank', () => false, 'DURATION'), { availability: 'profile_unsupported', poseId: null }, '프로필이 없으면 다른 운동 프로필로 대체하지 않음');
    assert.equal(poseBodyView('side-plank'), 'front', '이슈 #96 D7: 몸 앞면이 카메라를 향하는 정면(docs/SIDE_PLANK)');
  });

  test('D6. 자동 일시정지·복귀(실제 Controller): holdSeconds 보존·이어서 누적, 이탈·복귀 중 증가 없음, 자세 경고는 새 프레임에서만(이전 HIP_DROP 재사용 없음)', async () => {
    const root = await startWith(routine(SP([60])));
    await feedSp(3000, 'left');
    const held = ui.hud.holdSeconds;
    assert.ok(held >= 2, `정상 유지 누적 (${held})`);
    await feedSp(1500, 'left', 'drop');
    const warned = events.filter((e) => e.eventType === 'REP_FEEDBACK' && e.feedbackCode === 'HIP_DROP').length;
    assert.equal(warned, 1, '골반 처짐 경고 1회');
    assert.equal(ui.hud.holdSeconds, held, '잘못된 자세 동안 유지 시간 증가 없음');
    const lost = () => [];
    await feedStatic(lost, 2100);
    assert.ok(isAutoPauseScreen(), '2초 이탈 → 자동 일시정지');
    const frozen = remaining();
    await feedStatic(lost, 12 * 1000); // 코칭 간격(10초)보다 길게: 멈춘 동안 경고·유지 시간 없음
    assert.equal(remaining(), frozen, '타이머 정지');
    await feedStatic(() => spLandmarks('left', 'ok'), 300 + 5000 + 300);
    assert.equal(ui.stage.pause, 'none', 'Controller active 복귀');
    assert.equal(events.filter((e) => e.eventType === 'REP_FEEDBACK').length, warned, '이탈 전 HIP_DROP이 복귀 후 다시 나오지 않음');
    await feedSp(3000, 'left');
    assert.ok(ui.hud.holdSeconds > held, `복귀 후 기존 ${held}초에서 이어서 누적 (${ui.hud.holdSeconds})`);
    await feedSp(1500, 'left', 'drop');
    assert.equal(events.filter((e) => e.eventType === 'REP_FEEDBACK' && e.feedbackCode === 'HIP_DROP').length, warned + 1, '새 프레임의 경고는 다시 동작');
    await unmount(root);
  });

  test('D1. DURATION 세트 20·30초: 시간형 HUD, 타이머 만료 종료, holdSeconds ≠ 경과 시간, 좌·우 측정, 저장·SET_FEEDBACK', WHEN_SUPPORTED, async () => {
    const fx = routine(SP([20, 30]));
    const root = await startWith(fx);
    await feedSp(5000, 'left');
    assert.equal(ui.hud.kind, 'duration', '시간형 HUD(횟수 링 아님)');
    assert.equal(ui.hud.seconds, remaining());
    assert.equal(ui.hud.seconds, 15, '1세트 20초 목표 타이머');
    assert.ok(ui.hud.progress > 0.2 && ui.hud.progress < 0.3, `가로 진행 바 = 타이머 경과 (${ui.hud.progress})`);
    assert.equal(ui.hud.holdSeconds, 4, 'AI 유효 유지 4.x초 → 4 (타이머 경과 5초와 별개)');
    assert.equal(ui.stage.currentReps, 4, '표시 측정값 = 유효 유지 시간(DURATION), count 아님');
    await feedSp(15 * 1000 + 500, 'left');
    assert.equal(ui.stage.phase.kind, 'resting', '기존 PhaseTimer 만료로만 종료');
    await untilPhase(0, 2);
    assert.equal(ui.stage.remainingSeconds, 30, '2세트 30초 목표');
    await feedSp(10 * 1000, 'right', 'drop'); // 잘못된 자세 10초: 누적 없음
    assert.ok([null, 0].includes(ui.hud.holdSeconds), `골반 처짐 동안 유지 시간 0 (${ui.hud.holdSeconds})`);
    await feedSp(20 * 1000 + 500, 'right');
    assert.ok(ui.completeRenders > 0, '마지막 세트 타이머 만료 → 운동 완료');
    const pose = await poseItems();
    assert.equal(pose.length, 2, '세트별 AI 결과 1건(중복 없음)');
    const holds = pose.map((i) => i.payload.summary.holdSeconds);
    assert.deepEqual(pose.map((i) => i.payload.summary.details.sideHoldSeconds.left > 0), [true, false], '1세트 왼쪽');
    assert.deepEqual(pose.map((i) => i.payload.summary.details.sideHoldSeconds.right > 0), [false, true], '2세트 오른쪽');
    assert.ok(holds[1] < 21, `2세트 유효 유지(${holds[1]}) < 타이머 30초: 경과 시간으로 대체하지 않음`);
    assert.deepEqual(pose.map((i) => [i.payload.exercise, i.payload.summary.count]), [['side_plank', null], ['side_plank', null]], 'AI 원본 보존');
    const session = await lastSession();
    assert.deepEqual(session.sets.map((x) => [x.routineSetId, x.actualReps, x.actualDurationSeconds]),
      fx.exercise.sets.map((x, i) => [x.id, null, Math.floor(holds[i])]), 'actualReps null, actualDurationSeconds = floor(holdSeconds)');
    assert.deepEqual(feedbacks().map((e) => [e.exerciseId, e.actualReps, e.actualDurationSeconds]),
      holds.map((h) => ['side-plank', undefined, Math.floor(h)]), 'SET_FEEDBACK 주 측정값 = floor(holdSeconds)');
    await unmount(root);
  });

  test('D2. 수동 일시정지·재개 후 유효 유지 시간 보존, 결과 1건', WHEN_SUPPORTED, async () => {
    const root = await startWith(routine(SP([30, 30])));
    await feedSp(8000, 'left');
    const before = ui.hud.holdSeconds;
    assert.equal(before, 7);
    await act(async () => { ui.stage.onPressMenu(); }); await settle();
    await feedSp(3000, 'left'); // 일시정지 중 프레임은 측정하지 않음
    assert.equal(ui.hud.holdSeconds ?? before, before, '일시정지 중 증가 없음');
    await resumeWithFrames(() => spLandmarks('left'));
    await feedSp(1000, 'left');
    assert.ok(ui.hud.holdSeconds >= before, `재개 후 기존 유지 시간 보존 (${ui.hud.holdSeconds} ≥ ${before})`);
    await feedSp(22 * 1000 + 500, 'left');
    assert.equal(ui.stage.phase.kind, 'resting');
    const pose = await poseItems();
    assert.equal(pose.length, 1);
    assert.ok(pose[0].payload.summary.holdSeconds > before, '재개 전후 유지 시간 합산은 AI 누적값 그대로');
    assert.equal((await localSession()).sets[0].actualDurationSeconds, Math.floor(pose[0].payload.summary.holdSeconds));
    await unmount(root);
  });

  test('D3. REPS·측정 유형 누락 snapshot의 사이드 플랭크는 conflict: 분석기 미연결·결과 없음·M10 정지', WHEN_SUPPORTED, async () => {
    for (const type of ['REPS', undefined, 'TIME']) {
      assert.equal(createExerciseAnalyzer('side-plank', type), null, `conflict ${type}`);
    }
    assert.ok(createExerciseAnalyzer('side-plank', 'DURATION') instanceof poseModule.SidePlankAnalyzer);
    const fx = routine({ exerciseId: 'side-plank', measurementType: 'REPS', sets: [{ reps: 20 }] });
    const root = await startWith(fx);
    await feedSp(60 * 1000 + 500, 'left');
    assert.equal(stallAlerts().length, 1);
    assert.equal((await poseItems()).length, 0);
    assert.equal((await localSession()).sets.length, 0);
    await unmount(root);
  });

  test('D4. 다음 운동 전환(스쿼트 → 사이드 플랭크)·checkpoint 이어하기: 세션 snapshot 계약으로 재연결', WHEN_SUPPORTED, async () => {
    const parts = [routine({ exerciseId: 'squat', measurementType: 'REPS', sets: [{ reps: 2 }] }), routine(SP([20, 20]))];
    const exercises = parts.map((p, i) => ({ ...p.exercise, order: i + 1 }));
    const fx = { snapshot: { ...parts[0].snapshot, exercises }, sessions: parts.map((p) => p.sessions[0]) };
    let root = await startWith(fx);
    testMeasure.value = { count: 2 }; testMeasure.summary = { count: 2 }; // 앞 운동 스쿼트만 기존 방식으로 2회 종료
    await pushOneFrame(); // 07-A: Controller 안정화 후 측정
    testMeasure.value = null; testMeasure.summary = null;
    await untilPhase(1, 1);
    await feedSp(20 * 1000 + 500, 'right');
    await untilPhase(1, 2);
    await feedSp(4000, 'left');
    await stopAndSaveDraft();
    const draft = useWorkoutDraftStore.getState().draft;
    assert.deepEqual([draft.exerciseId, draft.phase, draft.set], ['side-plank', 'exercising', 2]);
    await unmount(root);
    root = await mount({ resume: '1' });
    await resumeWithFrames(() => spLandmarks('left'));
    await feedSp(25 * 1000, 'left');
    assert.ok(ui.completeRenders > 0);
    const pose = await poseItems();
    assert.deepEqual(pose.map((i) => i.payload.exercise), ['squat', 'side_plank', 'side_plank']);
    const session = await lastSession();
    assert.deepEqual(session.sets.map((x) => x.routineSetId), [exercises[0].sets[0].id, ...exercises[1].sets.map((x) => x.id)]);
    assert.deepEqual(session.sets.slice(1).map((x, i) => [x.actualReps, x.actualDurationSeconds]),
      pose.slice(1).map((i) => [null, Math.floor(i.payload.summary.holdSeconds)]));
    await unmount(root);
  });

  test('D5. 사이드 플랭크 → 다음 운동(플랭크) 전환: 사이드 플랭크 결과 1건 저장 후 다음 운동은 자기 분석기·측정값 사용', WHEN_SUPPORTED, async () => {
    const parts = [routine(SP([20])), routine({ exerciseId: 'plank', measurementType: 'DURATION', sets: [{ seconds: 20 }] })];
    const exercises = parts.map((p, i) => ({ ...p.exercise, order: i + 1 }));
    const fx = { snapshot: { ...parts[0].snapshot, exercises }, sessions: parts.map((p) => p.sessions[0]) };
    const root = await startWith(fx);
    await feedSp(20 * 1000 + 500, 'left');
    assert.equal((await poseItems()).length, 1, '사이드 플랭크 세트 종료 시 1건');
    await untilPhase(1, 1);
    // 플랭크는 기존 3-1b 방식(실제 PlankAnalyzer 출력의 holdSeconds만 지정)으로 측정값 출처를 구분한다
    testMeasure.value = { count: null, holdSeconds: 5 }; testMeasure.summary = { count: null, holdSeconds: 5 };
    await feedSp(3000, 'left');
    assert.equal(ui.hud.kind, 'duration');
    assert.equal(ui.hud.holdSeconds, 5, '플랭크 분석기 값(사이드 플랭크 누적값이 이어지지 않음)');
    await feedSp(17 * 1000 + 500, 'left');
    assert.ok(ui.completeRenders > 0, '마지막 운동 타이머 만료 → 완료');
    const pose = await poseItems();
    assert.deepEqual(pose.map((i) => i.payload.exercise), ['side_plank', 'plank'], '운동별 결과 1건씩, 중복 없음');
    const session = await lastSession();
    assert.deepEqual(session.sets.map((x) => [x.routineSetId, x.actualReps, x.actualDurationSeconds]), [
      [exercises[0].sets[0].id, null, Math.floor(pose[0].payload.summary.holdSeconds)],
      [exercises[1].sets[0].id, null, 5],
    ]);
    assert.ok(pose[0].payload.summary.holdSeconds > 0 && pose[0].payload.summary.count === null);
    await unmount(root);
  });
});

// ---------------------------------------------------------------------
// 05: 실험 횟수 카운터 4종 (점프 스쿼트·리버스 크런치·버피·싯업, REPS)
// 프레임은 barofit-pose tests/js/pilots.test.mjs frame(id, stage, t, side)의 합성 관절을 그대로 쓴다(왼쪽 관절만 입력, AI가 측면 선택).
// 단계는 400ms(Pose 테스트의 4프레임)씩이며, 점프 스쿼트·버피 기준 자세 보정(서 있는 자세 300ms)을 위해 시작 600ms는 선 자세다.
// AI 결과는 자세 평가가 아닌 후보 횟수다(items.form unknown, compliancePct null, postureAssessment 'unreviewed').
// 합성 관절 기반 FE 연동 검증이며 실제 횟수 정확도·실기기 검증을 뜻하지 않는다.
// ---------------------------------------------------------------------
describe('05 — 실험 횟수 카운터 4종 실제 분석기 연동 (REPS)', () => {
  const pilotLandmarks = (id, stage) => {
    const lm = Array.from({ length: 33 }, () => [null, null, null, null, null]);
    const put = (i, x, y) => { lm[i] = [x, y, 0, 1, 1]; };
    let s = [0.45, 0.2], h = [0.45, 0.4], k = [0.45, 0.6], a = [0.45, 0.85], w = [0.4, 0.5];
    if (id === 'jump_squat') {
      if (stage === 'active') { h = [0.45, 0.5]; k = [0.65, 0.65]; }
      if (stage === 'air') { s = [s[0], s[1] - 0.1]; h = [h[0], h[1] - 0.1]; k = [k[0], k[1] - 0.1]; a = [a[0], a[1] - 0.1]; }
    } else if (id === 'burpee') {
      if (stage === 'active') { s = [0.2, 0.75]; h = [0.45, 0.75]; k = [0.65, 0.75]; a = [0.85, 0.75]; w = [0.2, 0.9]; }
      if (stage === 'crouch') { s = [0.45, 0.65]; h = [0.45, 0.75]; k = [0.65, 0.75]; }
    } else {
      s = [0.2, 0.65]; h = [0.5, 0.65]; k = [0.75, 0.65]; a = [0.85, 0.65];
      if (id === 'reverse_crunch' && stage === 'active') k = [0.55, 0.45];
      if (id === 'situp') { k = [0.62, 0.48]; a = [0.78, 0.65]; if (stage === 'active') s = [0.36, 0.4]; }
    }
    for (const [i, p] of [[11, s], [23, h], [25, k], [27, a], [15, w], [13, [0.4, 0.4]]]) put(i, ...p);
    return lm;
  };
  const LEAD = 600;
  const cycleOf = (id, steps) => (t) => (t < LEAD ? pilotLandmarks(id, 'rest') : pilotLandmarks(id, steps[Math.floor((t - LEAD) / 400) % steps.length]));
  // AI 실제 출력(합성 관절): 1·2·3회 완료 시점 — 점프 스쿼트 1.9·3.5·5.1초, 리버스 크런치 1.6·2.8·4.0초, 버피·싯업 1.5·2.7·3.9초
  const CASES = [
    { routineId: 'jump-squat', poseId: 'jump_squat', cls: 'JumpSquatAnalyzer', steps: ['rest', 'active', 'air', 'rest'], period: 1600, mid: 2500, end: 5100, joints: 4,
      negative: { label: '공중 단계 없는 스쿼트(앉았다 일어서기)', steps: ['rest', 'active', 'rest'] } },
    { routineId: 'reverse-crunch', poseId: 'reverse_crunch', cls: 'ReverseCrunchAnalyzer', steps: ['rest', 'active', 'rest'], period: 1200, mid: 2000, end: 4000, joints: 4,
      negative: { label: '무릎을 당긴 채 유지(복귀 없음)', steps: ['active'], completesOnReturn: true } },
    { routineId: 'burpee', poseId: 'burpee', cls: 'BurpeeAnalyzer', steps: ['rest', 'active', 'rest'], period: 1200, mid: 2000, end: 3900, joints: 6,
      negative: { label: '바닥 자세 없는 쪼그려 앉기만 반복', steps: ['rest', 'crouch', 'rest'] } },
    { routineId: 'sit-up', poseId: 'situp', cls: 'SitupAnalyzer', steps: ['rest', 'active', 'rest'], period: 1200, mid: 2000, end: 3900, joints: 4,
      negative: { label: '몸통을 일으킨 채 유지(복귀 없음)', steps: ['active'], completesOnReturn: true } },
  ].map((c) => ({ ...c, mode: 'either', view: 'side', make: cycleOf(c.poseId, c.steps), width: 1000, height: 1000 }));

  /** 호출 시점부터의 경과 시간으로 프레임 생성(새 세트·재개 후 분석기가 선 자세부터 관측하도록) */
  async function feedPilot(c, ms, steps = c.steps) { const t0 = clock; const make = cycleOf(c.poseId, steps); await feedUntil(clock + ms, (t) => make(t - t0)); }
  async function untilPhase(exerciseIndex, set) {
    for (let i = 0; i < 600; i += 1) {
      const ph = ui.stage?.phase;
      if (ph?.kind === 'exercising' && ph.exerciseIndex === exerciseIndex && ph.set === set) return;
      await advance(250);
    }
    assert.fail(`HARNESS: ${exerciseIndex}번 운동 ${set}세트에 도달하지 않음`);
  }
  function multi(items) {
    const parts = items.map((it) => routine(it));
    const exercises = parts.map((part, i) => ({ ...part.exercise, order: i + 1 }));
    return { snapshot: { ...parts[0].snapshot, exercises }, sessions: parts.map((part) => part.sessions[0]), exercises };
  }
  async function stopAndSaveDraft() {
    await act(async () => { ui.stage.onPressMenu(); }); await settle();
    await advance(500);
    await act(async () => { ui.stage.onPressStop(); }); await settle();
    await advance(500);
    await act(async () => { ui.stage.onConfirmStop(); }); await settle();
  }
  const REPS = (c, sets) => ({ exerciseId: c.routineId, measurementType: 'REPS', sets: sets.map((reps) => ({ reps })) });
  const poseItems = async () => (await storedQueue()).filter((i) => i.kind === 'pose');
  const lastSession = async () => (await storedQueue()).filter((i) => i.session).at(-1).session;
  const feedbacks = () => events.filter((e) => e.eventType === 'SET_FEEDBACK');
  /** 실험 카운터 AI 원본 의미 보존: 자세 평가가 아님 */
  function assertPilotPayload(payload, c, count) {
    assert.deepEqual([payload.exercise, payload.engineVersion, payload.summary.count, payload.summary.holdSeconds], [c.poseId, 'five-exercise-pilot-0.1', count, null]);
    assert.deepEqual(payload.summary.items.form, { aggregationBasis: 'repetition', unit: 'repetitions', compliant: 0, warning: 0, unknown: count, notApplicable: 0, evaluated: 0, compliancePct: null },
      'items.form 미평가(unknown)·compliancePct null 그대로 — 정상 자세·점수로 변환하지 않음');
    assert.deepEqual([payload.summary.details.experimental, payload.summary.details.postureAssessment], [true, 'unreviewed']);
    assert.equal(payload.summary.details.repetitions.length, count);
    assert.ok(payload.summary.details.repetitions.every((r) => r.items.form === 'unknown'));
  }
  beforeEach(resetRealReps);
  afterEach(() => { stores.tts.setState({ sendCoachEvent: () => false }); testMeasure.value = null; testMeasure.summary = null; });

  for (const c of CASES) {
    test(`K1. ${c.routineId}: 공통 하니스(지원·분석기·readiness·측면 안내·REPS 링·목표 3회 종료·SET_FEEDBACK·Workout·AI 원본, 중복 없음)`, async () => {
      await verifyRealRepsExercise(c);
      const pose = await poseItems();
      assertPilotPayload(pose.at(-1).payload, c, 3);
      assert.deepEqual(feedbacks().map((e) => [e.exerciseId, e.actualReps, e.actualDurationSeconds]), [[c.routineId, 3, undefined]]);
    });
  }

  test('K2. readiness: 4종 모두 자기 AI 프로필로 준비 완료, 표시 관절 = AI checkedLandmarks(버피 6·나머지 4)', () => {
    const hasProfile = (id) => Object.prototype.hasOwnProperty.call(poseModule.READINESS_PROFILES, id);
    for (const c of CASES) {
      assert.deepEqual(readinessAvailability(c.routineId, hasProfile, 'REPS'), { availability: 'available', poseId: c.poseId });
      const readiness = new poseModule.CameraReadiness({ exercise: c.poseId });
      let r;
      for (let t = 0; t <= 1500; t += 100) r = readiness.pushFrame({ timestampMs: t, width: 1000, height: 1000, landmarks: pilotLandmarks(c.poseId, 'rest') });
      assert.deepEqual([r.ready, r.exercise, r.evaluatedSide, r.checkedLandmarks.length], [true, c.poseId, 'left', c.joints], `${c.poseId} readiness`);
      assert.ok(r.checkedLandmarks.every((n) => n.startsWith('left_')), '추가 검사 관절 없음');
    }
  });

  for (const c of CASES) {
    test(`K3. ${c.routineId}: 정지 자세·${c.negative.label}은 횟수 아님, 정상 반복만 +1 (AI count 그대로)`, async () => {
      const root = await startWith(routine(REPS(c, [12, 12])));
      await feedPilot(c, 4000, ['rest']);
      assert.equal(ui.stage.currentReps, 0, '정지 자세 0회');
      await feedPilot(c, 4000, c.negative.steps);
      assert.equal(ui.stage.currentReps, 0, `${c.negative.label} 0회`);
      // 유지형 negative는 이후 시작 자세로 돌아오는 순간 AI 정의(동작 → 복귀)대로 그 1회가 완료된다
      const carried = c.negative.completesOnReturn ? 1 : 0;
      await feedPilot(c, c.end + 300);
      assert.equal(ui.stage.currentReps, 3 + carried, `정상 반복 3회${carried ? ' + 유지 후 복귀 1회' : ''}`);
      assert.equal(ui.hud.reps, ui.stage.currentReps, 'HUD 횟수 = AI count');
      assert.equal(ui.stage.phase.kind, 'exercising', '목표 12회 미만 → 진행');
      await unmount(root);
    });
  }

  for (const c of CASES) {
    test(`K4. ${c.routineId}: 수동 일시정지·재개 후 누적 count 유지, 일시정지 중 증가 없음, 결과 1건`, async () => {
      const root = await startWith(routine(REPS(c, [4, 4])));
      await feedPilot(c, c.mid);
      assert.equal(ui.stage.currentReps, 1);
      await act(async () => { ui.stage.onPressMenu(); }); await settle();
      assert.equal(ui.stage.pause, 'paused');
      await feedPilot(c, 3000);
      assert.equal(ui.stage.currentReps, 1, '일시정지 중 증가·손실 없음');
      await resumeWithFrames(() => pilotLandmarks(c.poseId, 'rest'));
      assert.equal(ui.stage.currentReps, 1, '재개 후 1회 유지');
      await feedPilot(c, c.end + 300); // 재개 후 3회 추가(분석기는 미완료 동작을 버리고 새로 관측)
      assert.equal(ui.stage.phase.kind, 'resting', '1 + 3 = 목표 4회 → 종료');
      assert.deepEqual((await localSession()).sets.map((x) => [x.actualReps, x.actualDurationSeconds]), [[4, null]]);
      const pose = await poseItems();
      assert.equal(pose.length, 1);
      assertPilotPayload(pose[0].payload, c, 4);
      await unmount(root);
    });
  }

  for (const c of CASES) {
    test(`K5. ${c.routineId}: 스쿼트 → ${c.routineId} 2세트(checkpoint·이어하기) → 플랭크 전환, 세트별 결과 1건`, async () => {
      const fx = multi([{ exerciseId: 'squat', measurementType: 'REPS', sets: [{ reps: 2 }] }, REPS(c, [3, 3]), { exerciseId: 'plank', measurementType: 'DURATION', sets: [{ seconds: 20 }] }]);
      let root = await startWith(fx);
      testMeasure.value = { count: 2 }; testMeasure.summary = { count: 2 }; // 앞 운동 스쿼트만 기존 방식으로 2회 종료
      await pushOneFrame(); // 07-A: Controller 안정화 후 측정
      testMeasure.value = null; testMeasure.summary = null;
      await untilPhase(1, 1);
      assert.equal(ui.stage.targetReps, 3);
      { // 한 세트는 끊김 없는 하나의 시간축으로 공급
        const t0 = clock;
        await feedUntil(t0 + c.mid, (t) => c.make(t - t0));
        assert.deepEqual([ui.hud.kind, ui.hud.reps, ui.hud.target], ['reps', 1, 3], '다른 운동 → 실험 카운터: REPS 링');
        await feedUntil(t0 + c.end + 300, (t) => c.make(t - t0));
      }
      assert.equal(ui.stage.phase.kind, 'resting', '1세트 3회 도달 → 종료');
      await untilPhase(1, 2);
      await feedPilot(c, c.mid);
      assert.equal(ui.stage.currentReps, 1);
      await stopAndSaveDraft();
      const draft = useWorkoutDraftStore.getState().draft;
      assert.deepEqual([draft.exerciseId, draft.phase, draft.set, draft.targetReps], [c.routineId, 'exercising', 2, 3], 'checkpoint = 2세트 목표 3회');
      await unmount(root);

      root = await mount({ resume: '1' });
      assert.deepEqual([ui.stage.phase.set, ui.stage.targetReps], [2, 3], '이어하기: 2세트');
      await resumeWithFrames(() => pilotLandmarks(c.poseId, 'rest'));
      await feedPilot(c, c.end + 300);
      await untilPhase(2, 1);
      testMeasure.value = { count: null, holdSeconds: 5 }; testMeasure.summary = { count: null, holdSeconds: 5 };
      await feedPilot(c, 2000, ['rest']);
      assert.deepEqual([ui.hud.kind, ui.hud.holdSeconds], ['duration', 5], '다음 운동 플랭크는 자기 분석기 값');
      await feedPilot(c, 18 * 1000 + 500, ['rest']);
      assert.ok(ui.completeRenders > 0, '루틴 완료');
      const session = await lastSession();
      assert.deepEqual(session.sets.map((x) => [x.routineSetId, x.actualReps, x.actualDurationSeconds]), [
        [fx.exercises[0].sets[0].id, 2, null], [fx.exercises[1].sets[0].id, 3, null], [fx.exercises[1].sets[1].id, 3, null], [fx.exercises[2].sets[0].id, null, 5]]);
      const pose = await poseItems();
      assert.deepEqual(pose.map((i) => i.payload.exercise), ['squat', c.poseId, c.poseId, 'plank'], '세트별 AI 결과 1건, 중복 없음');
      for (const item of pose.slice(1, 3)) assertPilotPayload(item.payload, c, 3);
      await unmount(root);
    });
  }

  test('K6. 잘못된 snapshot: REPS만 연결, DURATION·누락·잘못된 값은 conflict(분석기 미연결·결과 없음·기존 M10 정지)', async () => {
    const hasProfile = (id) => Object.prototype.hasOwnProperty.call(poseModule.READINESS_PROFILES, id);
    for (const c of CASES) {
      assert.deepEqual(poseSupportForSnapshot(c.routineId, 'REPS'), { status: 'supported', poseId: c.poseId });
      for (const bad of ['DURATION', undefined, null, '', 'reps', 'TIME']) {
        assert.deepEqual(poseSupportForSnapshot(c.routineId, bad), { status: 'conflict', poseId: c.poseId }, `${c.routineId} ${String(bad)}`);
        assert.equal(createExerciseAnalyzer(c.routineId, bad), null);
      }
      assert.deepEqual(readinessAvailability(c.routineId, hasProfile, 'DURATION'), { availability: 'contract_conflict', poseId: c.poseId });
    }
    for (const c of CASES) {
      resetRealReps();
      const alertsBefore = stallAlerts().length;
      const root = await startWith(routine({ exerciseId: c.routineId, measurementType: 'DURATION', sets: [{ seconds: 20 }] }));
      await feedPilot(c, 20 * 1000 + 500);
      assert.equal(ui.stage.currentReps, null, `${c.routineId}: DURATION snapshot → 측정값 없음`);
      assert.equal(stallAlerts().length - alertsBefore, 1, '기존 M10 안내로 정지');
      assert.equal((await poseItems()).length, 0, 'AI 결과 저장 없음');
      assert.equal((await localSession()).sets.length, 0);
      await unmount(root);
    }
  });

  // ---- 06: 플러터킥 (REPS, 양측 관절) ----
  // pilots.test.mjs frame('flutter_kicks', stage): 양쪽 어깨·골반·무릎·발목, 'rest'=왼다리 위 / 'active'=오른다리 위
  const flutterLandmarks = (leftUp) => {
    const lm = Array.from({ length: 33 }, () => [null, null, null, null, null]);
    for (const o of [0, 1]) {
      lm[11 + o] = [0.2, 0.65, 0, 1, 1]; lm[23 + o] = [0.5, 0.65, 0, 1, 1]; lm[25 + o] = [0.65, 0.6, 0, 1, 1];
      lm[27 + o] = [0.85, (o === 0) === leftUp ? 0.35 : 0.65, 0, 1, 1];
    }
    return lm;
  };
  /** 다리 순서(L/R)를 단계마다 stepMs씩. 순서 끝 이후는 마지막 자세 유지 */
  const flutterSeq = (seq, stepMs = 400) => (t) => flutterLandmarks(seq[Math.min(seq.length - 1, Math.floor(t / stepMs))] === 'L');
  /** 정상 교대: 400ms마다 L/R. AI 실제 출력(합성 관절): 1·2·3회 완료 시점 1.0·1.8·2.6초 */
  const flutterCycle = (first = 'L') => (t) => flutterLandmarks((Math.floor(t / 400) % 2 === 0) === (first === 'L'));
  const FK = { routineId: 'flutter-kick', poseId: 'flutter_kicks', cls: 'FlutterKicksAnalyzer', mode: 'both', view: 'side',
    make: flutterCycle('L'), mid: 1400, end: 2600, width: 1000, height: 1000 };
  async function feedFlutter(ms, make = FK.make) { const t0 = clock; await feedUntil(clock + ms, (t) => make(t - t0)); }

  test('F1. flutter-kick: 공통 하니스(지원·분석기·양측 readiness·측면 안내·REPS 링·목표 3회 종료·SET_FEEDBACK·Workout·AI 원본, 중복 없음)', async () => {
    await verifyRealRepsExercise(FK);
    assertPilotPayload((await poseItems()).at(-1).payload, FK, 3);
    assert.deepEqual(feedbacks().map((e) => [e.exerciseId, e.actualReps, e.actualDurationSeconds]), [['flutter-kick', 3, undefined]]);
  });

  test('F2. 실제 FlutterKicksAnalyzer 횟수 규칙: 좌→우→좌·우→좌→우 = 1회, 누적, 정지·좌→우만·빠른 교대·일시정지로 끊긴 반쪽 동작은 0', () => {
    const run = (make, ms, analyzer = new poseModule.FlutterKicksAnalyzer(), start = 0) => {
      let r;
      for (let t = 100; t <= ms; t += 100) r = analyzer.pushFrame({ timestampMs: 10000 + start + t, width: 1000, height: 1000, landmarks: make(t) });
      return { analyzer, r };
    };
    assert.equal(run(flutterSeq(['L', 'R', 'L']), 1200).r.count, 1, '좌→우→좌 = 1회');
    assert.equal(run(flutterSeq(['R', 'L', 'R']), 1200).r.count, 1, '우→좌→우 = 1회');
    assert.equal(run(flutterSeq(['L', 'R', 'L', 'R', 'L', 'R', 'L']), 2800).r.count, 3, '이후 교대 한 쌍마다 +1');
    assert.equal(run(flutterSeq(['L']), 4000).r.count, 0, '정지(한쪽 다리 든 채)');
    assert.equal(run(flutterSeq(['L', 'R']), 4000).r.count, 0, '좌→우만 하고 멈춤');
    assert.equal(run(flutterSeq(['L', 'R', 'L', 'R', 'L', 'R', 'L', 'R'], 100), 2000).r.count, 0, '100ms 빠른 교대는 자세 확인 전이라 0');
    // 좌→우 후 일시정지: 재개 뒤 좌 한 번으로 이전 반쪽 동작이 이어지지 않음, 새로 좌→우→좌를 해야 1회
    const { analyzer } = run(flutterSeq(['L', 'R']), 800);
    analyzer.breakContinuity('pause');
    let r = run(flutterSeq(['L']), 800, analyzer, 5000).r;
    assert.equal(r.count, 0, '일시정지 전 반쪽 동작 + 재개 후 좌 = 0');
    r = run(flutterSeq(['L', 'R', 'L']), 1200, analyzer, 6000).r;
    assert.equal(r.count, 1, '재개 후 완전한 교대 1회');
    const s = analyzer.finish()[0].summary;
    assert.deepEqual([s.count, s.holdSeconds, s.engineVersion, s.items.form.compliancePct, s.items.form.unknown], [1, null, 'five-exercise-pilot-0.1', null, 1]);
    assert.throws(() => new poseModule.FlutterKicksAnalyzer({ side: 'left' }), RangeError, '측면 고정 없음(양측)');
  });

  test('F3. 양측 readiness: AI checkedLandmarks 6(양쪽 어깨·골반·발목), 오른발목 누락 → FE 표시 5/6·준비 안 됨', async () => {
    assert.deepEqual(JSON.parse(JSON.stringify(poseModule.READINESS_PROFILES.flutter_kicks)), { mode: 'both', joints: ['shoulder', 'hip', 'ankle'] });
    const hasProfile = (id) => Object.prototype.hasOwnProperty.call(poseModule.READINESS_PROFILES, id);
    assert.deepEqual(readinessAvailability('flutter-kick', hasProfile, 'REPS'), { availability: 'available', poseId: 'flutter_kicks' });
    const { useCameraReadiness } = src('hooks/useCameraReadiness.ts');
    const probe = { r: null, ready: 0 };
    function Probe(props) { probe.r = useCameraReadiness({ ...props, onReady: () => { probe.ready += 1; } }); return null; }
    const view = async (mutate) => {
      probe.r = null; probe.ready = 0;
      const root = createRoot(makeContainer()); liveRoots.add(root);
      await act(async () => { root.render(React.createElement(Probe, { exercise: 'flutter_kicks', stableMs: 300 })); });
      await settle();
      let out;
      for (let t = 0; t <= 1000; t += 100) {
        const lm = flutterLandmarks(true); mutate(lm);
        await act(async () => { out = probe.r.pushFrame({ timestampMs: 1000 + t, width: 1000, height: 1000, landmarks: lm }); });
      }
      await settle();
      const { requiredJointCount, recognizedJointCount, isReady, activeSide, jointStates, detailMessage } = probe.r;
      await unmount(root);
      return { out, ready: probe.ready, requiredJointCount, recognizedJointCount, isReady, activeSide, jointStates, detailMessage };
    };
    const ok = await view(() => {});
    assert.deepEqual([ok.out.evaluatedSide, ok.out.checkedLandmarks], ['both',
      ['left_shoulder', 'left_hip', 'left_ankle', 'right_shoulder', 'right_hip', 'right_ankle']]);
    assert.deepEqual([ok.ready, ok.isReady, ok.requiredJointCount, ok.recognizedJointCount, ok.activeSide], [1, true, 6, 6, 'both']);
    assert.equal(ok.jointStates.left_knee, 'inactive', 'AI가 검사하지 않는 무릎은 표시하지 않음');
    const noAnkle = await view((lm) => { lm[28] = [null, null, null, null, null]; });
    assert.deepEqual([noAnkle.out.ready, noAnkle.out.missingLandmarks], [false, ['right_ankle']], 'AI 판정');
    assert.deepEqual([noAnkle.ready, noAnkle.isReady, noAnkle.requiredJointCount, noAnkle.recognizedJointCount], [0, false, 6, 5], 'FE 표시 = AI 결과');
    assert.equal(noAnkle.jointStates.right_ankle, 'missing');
    assert.match(noAnkle.detailMessage, /\(5\/6 인식\)/);
  });

  test('F4. flutter-kick 세션: 정지·좌→우만·빠른 교대 0회, 정상 교대만 AI count 그대로 HUD 반영', async () => {
    const root = await startWith(routine(REPS(FK, [12, 12])));
    await feedFlutter(3000, flutterSeq(['L']));
    assert.equal(ui.stage.currentReps, 0, '정지');
    await feedFlutter(3000, flutterSeq(['L', 'R']));
    assert.equal(ui.stage.currentReps, 0, '좌→우만');
    await feedFlutter(2000, flutterSeq(Array.from({ length: 20 }, (_, i) => (i % 2 ? 'R' : 'L')), 100));
    assert.equal(ui.stage.currentReps, 0, '빠른 교대');
    await feedFlutter(3000, flutterCycle('R')); // 우→좌→우…: 1.0·1.8·2.6초
    assert.equal(ui.stage.currentReps, 3, '정상 교대 3회');
    assert.equal(ui.hud.reps, 3, 'HUD = AI count');
    assert.deepEqual([ui.hud.kind, ui.hud.target, ui.stage.phase.kind], ['reps', 12, 'exercising']);
    await unmount(root);
  });

  test('F5. flutter-kick: 수동 일시정지·재개 후 누적 count 유지, 일시정지 중 증가 없음, 결과 1건', async () => {
    const root = await startWith(routine(REPS(FK, [4, 4])));
    await feedFlutter(FK.mid);
    assert.equal(ui.stage.currentReps, 1);
    await act(async () => { ui.stage.onPressMenu(); }); await settle();
    assert.equal(ui.stage.pause, 'paused');
    await feedFlutter(3000);
    assert.equal(ui.stage.currentReps, 1, '일시정지 중 증가·손실 없음');
    await resumeWithFrames(() => flutterLandmarks(true));
    assert.equal(ui.stage.currentReps, 1);
    await feedFlutter(FK.end + 300);
    assert.equal(ui.stage.phase.kind, 'resting', '1 + 3 = 목표 4회 → 종료');
    assert.deepEqual((await localSession()).sets.map((x) => [x.actualReps, x.actualDurationSeconds]), [[4, null]]);
    const pose = await poseItems();
    assert.equal(pose.length, 1);
    assertPilotPayload(pose[0].payload, FK, 4);
    await unmount(root);
  });

  test('F8. flutter-kick 자동 일시정지·복귀(실제 Controller): 완료 count 보존, 이탈 중 증가 없음, 복귀 후 이어서 누적', async () => {
    const root = await startWith(routine(REPS(FK, [6, 6])));
    await feedFlutter(FK.end + 300);
    assert.equal(ui.stage.currentReps, 3);
    await feedStatic(() => [], 2100);
    assert.ok(isAutoPauseScreen());
    const frozen = remaining();
    await feedStatic(() => [], 3000);
    assert.equal(ui.stage.currentReps, 3, '이탈 중 증가 없음');
    await feedStatic(() => flutterLandmarks(true), 300 + 5000 + 300);
    assert.equal(ui.stage.pause, 'none');
    assert.equal(remaining(), frozen, '복귀 전까지 타이머 정지');
    assert.equal(ui.stage.currentReps, 3, '복귀 후 3회 유지');
    await feedFlutter(FK.end + 300);
    assert.equal(ui.stage.phase.kind, 'resting', '3 + 3 = 목표 6회');
    assert.deepEqual((await localSession()).sets.map((x) => [x.actualReps, x.actualDurationSeconds]), [[6, null]]);
    assert.equal((await poseItems()).length, 1);
    await unmount(root);
  });

  test('F6. 스쿼트 → flutter-kick 2세트(checkpoint·이어하기) → 플랭크 전환, 세트별 결과 1건·count 오염 없음', async () => {
    const fx = multi([{ exerciseId: 'squat', measurementType: 'REPS', sets: [{ reps: 2 }] }, REPS(FK, [3, 3]), { exerciseId: 'plank', measurementType: 'DURATION', sets: [{ seconds: 20 }] }]);
    let root = await startWith(fx);
    testMeasure.value = { count: 2 }; testMeasure.summary = { count: 2 };
    await pushOneFrame(); // 07-A: Controller 안정화 후 측정
    testMeasure.value = null; testMeasure.summary = null;
    await untilPhase(1, 1);
    { const t0 = clock;
      await feedUntil(t0 + FK.mid, (t) => FK.make(t - t0));
      assert.deepEqual([ui.hud.kind, ui.hud.reps, ui.hud.target], ['reps', 1, 3], '스쿼트 2회가 이어지지 않고 플러터킥 자기 count');
      await feedUntil(t0 + FK.end + 300, (t) => FK.make(t - t0)); }
    assert.equal(ui.stage.phase.kind, 'resting');
    await untilPhase(1, 2);
    await feedFlutter(FK.mid);
    assert.equal(ui.stage.currentReps, 1);
    await stopAndSaveDraft();
    const draft = useWorkoutDraftStore.getState().draft;
    assert.deepEqual([draft.exerciseId, draft.phase, draft.set, draft.targetReps], ['flutter-kick', 'exercising', 2, 3]);
    await unmount(root);
    root = await mount({ resume: '1' });
    assert.deepEqual([ui.stage.phase.set, ui.stage.targetReps], [2, 3]);
    await resumeWithFrames(() => flutterLandmarks(true));
    await feedFlutter(FK.end + 300);
    await untilPhase(2, 1);
    testMeasure.value = { count: null, holdSeconds: 5 }; testMeasure.summary = { count: null, holdSeconds: 5 };
    // 플랭크 단계는 플랭크 readiness(팔꿈치·손목 포함 한쪽 6관절)를 만족하는 선 자세 프레임(K5와 동일)
    await feedFlutter(2000, () => pilotLandmarks('burpee', 'rest'));
    assert.deepEqual([ui.hud.kind, ui.hud.holdSeconds], ['duration', 5], '다음 운동 플랭크는 자기 분석기 값');
    await feedFlutter(18 * 1000 + 500, () => pilotLandmarks('burpee', 'rest'));
    assert.ok(ui.completeRenders > 0);
    const session = await lastSession();
    assert.deepEqual(session.sets.map((x) => [x.routineSetId, x.actualReps, x.actualDurationSeconds]), [
      [fx.exercises[0].sets[0].id, 2, null], [fx.exercises[1].sets[0].id, 3, null], [fx.exercises[1].sets[1].id, 3, null], [fx.exercises[2].sets[0].id, null, 5]]);
    const pose = await poseItems();
    assert.deepEqual(pose.map((i) => i.payload.exercise), ['squat', 'flutter_kicks', 'flutter_kicks', 'plank']);
    for (const item of pose.slice(1, 3)) assertPilotPayload(item.payload, FK, 3);
    await unmount(root);
  });

  test('F7. snapshot 호환: V15 REPS만 연결, V15 이전 DURATION·누락·잘못된 값은 conflict(자동 변환 없음, 결과 없음, 기존 M10 정지)', async () => {
    const hasProfile = (id) => Object.prototype.hasOwnProperty.call(poseModule.READINESS_PROFILES, id);
    assert.deepEqual(poseSupportForSnapshot('flutter-kick', 'REPS'), { status: 'supported', poseId: 'flutter_kicks' });
    for (const bad of ['DURATION', undefined, null, '', 'reps', 'TIME', 'duration', 20, {}]) {
      assert.deepEqual(poseSupportForSnapshot('flutter-kick', bad), { status: 'conflict', poseId: 'flutter_kicks' }, String(bad));
      assert.equal(createExerciseAnalyzer('flutter-kick', bad), null);
    }
    assert.deepEqual(readinessAvailability('flutter-kick', hasProfile, 'DURATION'), { availability: 'contract_conflict', poseId: 'flutter_kicks' });
    for (const id of ['unknown-exercise', 'flutter_kicks', 'scissor-kick', 'toString']) assert.equal(createExerciseAnalyzer(id, 'REPS'), null, `미확인 ID ${id}`);
    const before = stallAlerts().length;
    const root = await startWith(routine({ exerciseId: 'flutter-kick', measurementType: 'DURATION', sets: [{ seconds: 20 }] }));
    await feedFlutter(20 * 1000 + 500);
    assert.equal(ui.hud.kind, 'duration', '과거 snapshot 표시는 DURATION 그대로(REPS로 강제 변환 없음)');
    assert.equal(ui.stage.currentReps, null, '분석기 미연결');
    assert.equal(stallAlerts().length - before, 1, '기존 M10 안내로 정지');
    assert.equal((await poseItems()).length, 0);
    assert.equal((await localSession()).sets.length, 0);
    await unmount(root);
  });
});

// ---------------------------------------------------------------------
// 08-2: 앱을 나갔다 이어할 때 미완료 세트 초기화 · 자정을 넘겨 진행 중인 운동
// ---------------------------------------------------------------------
describe('08-2 — 이어하기 미완료 세트 초기화와 자정 경계', () => {
  beforeEach(() => { testMeasure.value = null; testMeasure.summary = null; });
  afterEach(() => { testMeasure.value = null; testMeasure.summary = null; });
  async function measure(value) { testMeasure.value = value; await pushOneFrame(); await settle(); }
  async function untilExercising(set) {
    testMeasure.value = null; feedFrames = false;
    for (let i = 0; i < 400; i += 1) {
      if (ui.stage?.phase.kind === 'exercising' && ui.stage.phase.set === set) return;
      await advance(250);
    }
    assert.fail(`HARNESS: ${set}세트 운동 단계에 도달하지 않았습니다`);
  }
  async function exitFromMenu() {
    await act(async () => { ui.stage.onPressMenu(); }); await settle();
    await advance(500);
    await act(async () => { ui.stage.onPressStop(); }); await settle();
    await advance(500);
    await act(async () => { ui.stage.onConfirmStop(); }); await settle();
  }

  test('R1. REPS: 1세트 완료 후 2세트 8회에서 종료 → 이어하기는 2세트를 0회·전체 시간부터, 1세트 기록 보존·중복 없음', async () => {
    let root = await startWith(routine({ exerciseId: 'squat', measurementType: 'REPS', sets: [{ reps: 10 }, { reps: 20 }, { reps: 20 }] }));
    testMeasure.summary = { count: 10 };
    await measure({ count: 10 });
    await untilExercising(2);
    testMeasure.summary = null;
    await measure({ count: 8 });
    await advance(20 * 1000);
    assert.equal(ui.stage.currentReps, 8);
    await exitFromMenu();
    const saved = useWorkoutDraftStore.getState().draft;
    assert.deepEqual([saved.phase, saved.set], ['exercising', 2]);
    assert.ok(saved.remainingSeconds < EXERCISE_DURATION_SECONDS, 'HARNESS: 진행 중 잔여 시간 저장');
    assert.equal((await localSession()).status, 'PAUSED');
    await unmount(root);

    root = await mount({ resume: '1' });
    assert.deepEqual([ui.stage.phase.kind, ui.stage.phase.set], ['exercising', 2], '완료한 1세트를 다시 하지 않음');
    assert.equal(ui.stage.remainingSeconds, EXERCISE_DURATION_SECONDS, '미완료 세트 타이머는 전체 시간');
    assert.equal(ui.stage.currentReps, null, '미완료 세트 횟수는 0부터(이전 8회 이어받지 않음)');
    const before = await localSession();
    assert.equal(before.sets.length, 1);
    assert.equal(before.sets[0].actualReps, 10, '1세트 결과 보존');
    await resumeLikeUser();
    testMeasure.summary = { count: 20 };
    await measure({ count: 20 });
    assert.equal(ui.stage.phase.kind, 'resting');
    const after = await localSession();
    assert.equal(after.sets.length, 2);
    assert.deepEqual(after.sets.map((s) => s.actualReps), [10, 20]);
    assert.equal(new Set(after.sets.map((s) => s.routineSetId)).size, 2, '세트 중복 저장 없음');
    await unmount(root);
  });

  test('R2. DURATION: 60초 중 25초 진행 후 종료 → 이어하기는 같은 세트를 유지 시간 0·전체 시간부터', async () => {
    let root = await startWith(PLANK_60());
    testMeasure.value = { count: null, holdSeconds: 25 }; feedFrames = true;
    await advance(25 * 1000);
    assert.equal(ui.hud.holdSeconds, 25);
    feedFrames = false; testMeasure.value = null;
    await exitFromMenu();
    assert.ok(useWorkoutDraftStore.getState().draft.remainingSeconds <= 35);
    await unmount(root);

    root = await mount({ resume: '1' });
    assert.deepEqual([ui.stage.phase.kind, ui.stage.phase.set], ['exercising', 1]);
    assert.equal(ui.stage.remainingSeconds, 60, '목표 시간 전체에서 다시 시작(잔여 35초와 측정 0의 불일치 없음)');
    assert.equal(ui.stage.currentReps, null, '유효 유지 시간 0부터');
    assert.equal((await localSession()).sets.length, 0);
    await unmount(root);
  });

  test('R3. 휴식 중 종료 → 이어하기는 남은 휴식 시간을 이어가고 완료 세트를 다시 하지 않음', async () => {
    let root = await startWith(routine({ exerciseId: 'squat', measurementType: 'REPS', sets: [{ reps: 10, rest: 30 }, { reps: 10 }] }));
    await measure({ count: 10 });
    assert.equal(ui.stage.phase.kind, 'resting');
    testMeasure.value = null;
    await advance(10 * 1000);
    await exitFromMenu();
    const saved = useWorkoutDraftStore.getState().draft;
    assert.deepEqual([saved.phase, saved.set], ['resting', 1]);
    await unmount(root);
    root = await mount({ resume: '1' });
    assert.deepEqual([ui.stage.phase.kind, ui.stage.phase.completedSet], ['resting', 1]);
    assert.equal(ui.stage.remainingSeconds, saved.remainingSeconds, '측정 없는 휴식은 남은 시간 유지');
    await unmount(root);
  });

  test('R4. 자정(KST)을 넘겨 화면에서 진행 중인 운동은 foreground 복귀 후에도 ABANDONED 없이 정상 완료', async () => {
    mock.timers.setTime(Date.parse('2026-11-25T14:59:30Z')); // 2026-11-25 23:59:30 KST
    const root = await startWith(routine({ exerciseId: 'squat', measurementType: 'REPS', sets: [{ reps: 5, rest: 30 }, { reps: 5 }] }));
    await measure({ count: 5 });
    await untilExercising(2);
    assert.ok(Date.now() >= Date.parse('2026-11-25T15:00:00Z'), 'HARNESS: KST 자정을 넘김');
    await emitAppState('background');
    await emitAppState('active');
    await resumeLikeUser();
    await measure({ count: 5 });
    await advance(2000);
    const sessions = (await storedQueue()).filter((i) => i.session).map((i) => i.session.status);
    assert.equal(sessions.at(-1), 'COMPLETED');
    assert.ok(!sessions.includes('ABANDONED'), '진행 중 운동을 날짜 변경으로 종료하지 않음');
    assert.equal(await offline.settleStaleWorkout(owner, Date.now()), null, '완료 후 날짜 경계 정리 대상 없음');
    await unmount(root);
  });
});

// ---------------------------------------------------------------------
// 08-3: 운동 종료 조건 · 세트 저장 실패 복구 · 신체 인식 대기 중 타이머
// ---------------------------------------------------------------------
describe('08-3 — 종료 조건과 세트 저장 실패 복구', () => {
  beforeEach(() => { testMeasure.value = null; testMeasure.summary = null; });
  afterEach(() => { testMeasure.value = null; testMeasure.summary = null; stores.tts.setState({ sendCoachEvent: () => false }); });
  async function measure(value) { testMeasure.value = value; await pushOneFrame(); await settle(); }
  const poseItems = async () => (await storedQueue()).filter((i) => i.kind === 'pose');
  const withTimeLimit = (fixture, seconds) => {
    fixture.exercise.sets.forEach((set) => { set.timeLimitSeconds = seconds; });
    return fixture;
  };

  test('E1. 세트 결과 기기 저장 실패 → 다음 단계로 넘어가지 않고 일시정지·안내, 재개 시 같은 결과로 다시 저장(중복 없음)', async () => {
    const root = await startWith(routine({ exerciseId: 'squat', measurementType: 'REPS', sets: [{ reps: 3 }, { reps: 3 }] }));
    testMeasure.summary = { count: 3 };
    diskFailures = 1;
    await measure({ count: 3 });
    await advance(250);
    assert.equal(ui.stage.phase.kind, 'exercising', '저장되지 않은 세트를 완료로 처리하지 않음');
    assert.equal(ui.stage.phase.set, 1);
    assert.equal(ui.stage.pause, 'paused', '멈춘 화면이 아니라 일시정지 화면(운동 재개·운동 종료)');
    assert.ok(alerts.some((a) => a.title === '세트 기록 저장 실패'));
    assert.equal((await localSession()).sets.length, 0);
    assert.equal((await poseItems()).length, 0);
    await advance(500);
    await act(async () => { ui.stage.onPressResume(); }); await settle();
    await advance(250);
    assert.equal(ui.stage.phase.kind, 'resting', '재저장 성공 후에만 다음 단계');
    const sets = (await localSession()).sets;
    assert.equal(sets.length, 1);
    assert.equal(sets[0].actualReps, 3, '확정된 AI 결과(실패 전 측정값) 그대로 저장');
    assert.equal((await poseItems()).length, 1, 'AI 결과 1회만 큐에');
    await unmount(root);
  });

  test('E2. 저장 후 다른 오류로 결과가 불확실하면 기기 기록으로 확인해 중복 저장 없이 진행', async () => {
    const root = await startWith(routine({ exerciseId: 'squat', measurementType: 'REPS', sets: [{ reps: 3 }, { reps: 3 }] }));
    testMeasure.summary = { count: 3 };
    let thrown = 0;
    stores.tts.setState({ sendCoachEvent: (event) => { if (event.eventType === 'SET_FEEDBACK' && thrown++ === 0) throw new Error('HARNESS: 코치 이벤트 실패'); return false; } });
    await measure({ count: 3 });
    await advance(250);
    assert.equal(thrown, 1, 'HARNESS: 세트 저장 뒤 오류 발생');
    assert.equal(ui.stage.phase.kind, 'resting', '이미 저장된 세트는 다음 단계로');
    assert.notEqual(ui.stage.pause, 'paused');
    assert.equal((await localSession()).sets.length, 1);
    assert.equal((await poseItems()).length, 1);
    await unmount(root);
  });

  test('E3. REPS: 세트 제한 시간(timeLimitSeconds) 만료 → 목표 미달 실제 횟수 그대로 저장, 미설정이면 기존 60초', async () => {
    let root = await startWith(withTimeLimit(routine({ exerciseId: 'squat', measurementType: 'REPS', sets: [{ reps: 10 }, { reps: 10 }] }), 30));
    assert.equal(remaining(), 30, '제한 시간 30초');
    testMeasure.summary = { count: 4 };
    await measure({ count: 4 });
    feedFrames = true; testMeasure.value = { count: 4 };
    await advance(31 * 1000);
    assert.equal(ui.stage.phase.kind, 'resting', '제한 시간 만료로 세트 종료');
    assert.equal((await localSession()).sets[0].actualReps, 4, '목표(10) 미달 횟수를 보정하지 않음');
    await unmount(root);
    root = await startWith(routine({ exerciseId: 'squat', measurementType: 'REPS', sets: [{ reps: 10 }] }));
    assert.equal(remaining(), EXERCISE_DURATION_SECONDS, 'timeLimitSeconds 없는 기존 데이터 = 기존 기본값');
    await unmount(root);
  });

  test('E4. REPS: 목표 도달과 제한 시간 만료가 겹쳐도 세트 결과 1회·다음 단계 1번만', async () => {
    const root = await startWith(withTimeLimit(routine({ exerciseId: 'squat', measurementType: 'REPS', sets: [{ reps: 5, rest: 30 }, { reps: 5 }] }), 10));
    feedFrames = true; testMeasure.value = { count: 2 };
    await advance(9750);
    testMeasure.summary = { count: 5 };
    testMeasure.value = { count: 5 };
    await advance(1000); // 목표 도달 프레임과 타이머 만료가 같은 구간
    assert.equal(ui.stage.phase.kind, 'resting');
    assert.equal(ui.stage.phase.completedSet, 1, '2세트를 건너뛰지 않음');
    assert.equal((await localSession()).sets.length, 1);
    assert.equal((await poseItems()).length, 1);
    await unmount(root);
  });

  test('E5. 세트 시작 후 신체 인식 대기(측정 전) 동안은 운동 타이머·운동 시간이 줄지 않고, 인식 후 진행', async () => {
    const root = await startWith(PLANK_60());
    bodyVisible = false; feedFrames = true;
    await advance(10 * 1000);
    assert.equal(remaining(), 60, '인식 대기 10초는 목표 시간을 소모하지 않음');
    assert.equal(isAutoPauseScreen(), false, '측정 시작 전 대기는 자동 일시정지(이탈) 아님');
    bodyVisible = true; testMeasure.value = { count: null, holdSeconds: 1 };
    await advance(5 * 1000);
    assert.ok(remaining() <= 56 && remaining() >= 55, `인식 후 타이머 진행 (${remaining()})`);
    await unmount(root);
  });
});

// ---------------------------------------------------------------------
// 09: 준비 안내 · 최초 인식 대기 안내 · 종목 전환과 readiness · 휴식 · 오늘의 운동 루틴 실제 데이터 · 완료 화면
// ---------------------------------------------------------------------
describe('09 — 화면 상태와 실제 세션 데이터', () => {
  beforeEach(() => { testMeasure.value = null; testMeasure.summary = null; });
  afterEach(() => { testMeasure.value = null; testMeasure.summary = null; });
  async function measure(value) { testMeasure.value = value; await pushOneFrame(); await settle(); }
  /** 스쿼트(REPS 2세트, 휴식 15초) → 플랭크(DURATION 1세트 20초). 종목 간 휴식 25초 */
  function twoExercises() {
    const squat = routine({ exerciseId: 'squat', measurementType: 'REPS', sets: [{ reps: 3, rest: 15 }, { reps: 3, rest: 15 }] });
    const plank = routine({ exerciseId: 'plank', measurementType: 'DURATION', sets: [{ seconds: 20 }] });
    squat.exercise.preparation = '발을 어깨너비로 벌리고 서세요.';
    plank.exercise.preparation = '팔꿈치를 어깨 아래에 두세요.';
    plank.exercise.order = 2;
    const snapshot = { ...squat.snapshot, interExerciseRestSeconds: 25, exercises: [squat.exercise, plank.exercise] };
    return { snapshot, sessions: [...squat.sessions, ...plank.sessions], exercise: squat.exercise };
  }

  test('G1. 준비 카운트다운: 이번 종목 준비 안내(Routine 가이드), 준비 시간과 운동 타이머 구분', async () => {
    const fixture = twoExercises();
    stores.today.setState({ sessions: fixture.sessions, routineSnapshot: fixture.snapshot });
    const root = await mount();
    assert.equal(ui.stage.phase.kind, 'countdown');
    assert.equal(ui.hud.title, '준비');
    assert.equal(ui.hud.seconds, START_COUNTDOWN_SECONDS, '준비 카운트다운은 운동 타이머와 별도');
    assert.equal(ui.stage.guide, '발을 어깨너비로 벌리고 서세요.');
    assert.equal(ui.pill.subtitle, '세트 1 준비');
    await advance(START_COUNTDOWN_SECONDS * 1000 + 250);
    assert.equal(ui.stage.phase.kind, 'exercising');
    assert.equal(ui.stage.guide, null, '운동 중에는 준비 안내 없음');
    assert.equal(remaining(), EXERCISE_DURATION_SECONDS);
    await unmount(root);
  });

  test('G2. 최초 인식 대기: 사유별 안내·타이머 정지, 안정화(STABILIZING)는 안내 없음, 인식 후 정상 HUD', async () => {
    const root = await startWith(PLANK_60());
    bodyVisible = false; feedFrames = true;
    await advance(3000);
    assert.equal(ui.stage.recognitionGuide, '카메라에 전신이 나오도록\n위치해 주세요', 'Pose readiness NO_PERSON 안내');
    assert.equal(ui.hud.title, '자세 인식 중');
    assert.equal(ui.pill.subtitle, '세트 1 준비');
    assert.equal(remaining(), 60, '인식 대기 중 운동 타이머 정지');
    assert.equal(isAutoPauseScreen(), false, '측정 전 대기는 자동 일시정지(이탈) 화면이 아님');
    bodyVisible = true; testMeasure.value = { count: null, holdSeconds: 2 };
    await advance(3000);
    assert.equal(ui.stage.recognitionGuide, null);
    assert.equal(ui.hud.kind, 'duration', '인식 후 시간형 HUD');
    assert.ok(remaining() < 60);
    // 측정 시작 후의 짧은 이탈은 기존 07-B 동작(안내 없이 측정만 차단, 2초 후 자동 일시정지)
    testTracking.user = 'lost';
    await advance(1000);
    assert.equal(ui.stage.recognitionGuide, null);
    await advance(1500);
    assert.ok(isAutoPauseScreen(), '2초 이탈 → 기존 자동 일시정지');
    await unmount(root);
  });

  test('G3. 세트 완료 → 세트 간 휴식(restSeconds, 다음 세트 안내) → 같은 종목 다음 세트는 준비 화면 없이 기존 흐름', async () => {
    const fixture = twoExercises();
    const root = await startWith(fixture);
    testMeasure.summary = { count: 3 };
    await measure({ count: 3 });
    assert.equal(ui.stage.phase.kind, 'resting');
    assert.deepEqual([ui.hud.kind, ui.hud.title], ['check', '세트 1 완료!'], '세트 저장 성공 후 완료 표시');
    assert.equal((await localSession()).sets.length, 1);
    await advance(4000);
    assert.equal(ui.hud.title, '휴식');
    assert.equal(ui.pill.subtitle, '세트 간 휴식 · 다음 세트 2');
    assert.ok(ui.hud.seconds <= 15 && ui.hud.seconds > 10, 'Routine 세트별 restSeconds');
    await advance(12 * 1000);
    assert.deepEqual([ui.stage.phase.kind, ui.stage.phase.set], ['countdown', 2]);
    assert.equal(ui.hud.title, '준비', '같은 종목 다음 세트는 기존 시작 카운트다운');
    await unmount(root);
  });

  test('G4. 종목 전환: 종목 간 휴식(interExerciseRestSeconds)이 다음 종목 안내를 겸하고 추가 카운트다운 없음, 새 종목 HUD·readiness', async () => {
    const fixture = twoExercises();
    const root = await startWith(fixture);
    testMeasure.summary = { count: 3 };
    await measure({ count: 3 });
    for (let i = 0; i < 200 && !(ui.stage.phase.kind === 'exercising' && ui.stage.phase.set === 2); i += 1) await advance(250);
    await measure({ count: 3 });
    assert.deepEqual([ui.stage.phase.kind, ui.stage.phase.exerciseIndex, ui.stage.phase.set], ['countdown', 1, 1]);
    assert.equal(ui.hud.title, '휴식', '종목 간 휴식');
    assert.equal(ui.hud.seconds, 25, 'interExerciseRestSeconds 그대로(두 번 세지 않음)');
    assert.equal(ui.stage.exerciseName, 'plank', '다음 종목명');
    assert.equal(ui.stage.guide, '팔꿈치를 어깨 아래에 두세요.', '다음 종목 준비 안내');
    assert.equal(ui.pill.subtitle, '다음 운동 · 세트 1 준비');
    testMeasure.value = null; testMeasure.summary = null; feedFrames = false;
    await advance(25 * 1000 + 250);
    assert.deepEqual([ui.stage.phase.kind, ui.stage.phase.exerciseIndex], ['exercising', 1], '휴식 뒤 바로 다음 종목(추가 준비 카운트다운 없음)');
    assert.equal(ui.stage.isDuration, true, '측정 타입 전환');
    assert.equal(ui.stage.currentReps, null, '이전 종목 측정값이 남지 않음');
    assert.equal(remaining(), 20, '다음 종목 목표 시간');
    // 새 종목 Controller: 다시 신체 인식을 확인하기 전에는 측정·타이머가 시작되지 않음
    bodyVisible = false; feedFrames = true;
    await advance(4000);
    assert.equal(remaining(), 20, '새 종목 readiness 전 타이머 정지');
    assert.ok(ui.stage.recognitionGuide);
    assert.notEqual(controllerLog.instances.length, 0);
    await unmount(root);
  });

  test('G5. 오늘의 운동 루틴: 진행 중 세션 snapshot과 실제 완료 기록, 메뉴를 닫으면 Controller 상태 유지', async () => {
    const fixture = twoExercises();
    const root = await startWith(fixture);
    testMeasure.summary = { count: 3 };
    await measure({ count: 3 });
    for (let i = 0; i < 200 && !(ui.stage.phase.kind === 'exercising' && ui.stage.phase.set === 2); i += 1) await advance(250);
    testMeasure.summary = null;
    await measure({ count: 1 });
    await act(async () => { ui.pill.onPressMenu(); }); await settle();
    assert.equal(ui.stage.pause, 'paused', '우하단 루틴 버튼 → 오늘의 운동 루틴');
    const summary = ui.stage.getPauseSummary();
    assert.deepEqual([summary.completedSets, summary.totalSets], [1, 3], '저장된 세트만 완료로 셈(진행 중 2세트 1회는 미완료)');
    assert.deepEqual(summary.exercises.map((e) => [e.name, e.detail, e.current]), [
      ['squat', '2세트 · 3회 · 1/2세트 완료', true],
      ['plank', '1세트 · 20초', false],
    ]);
    const instances = controllerLog.instances.length;
    await resumeWithFrames(() => VISIBLE_BODY(), 480, 640); // 운동 재개: Controller 재인식 → 5초 복귀 → active
    await measure({ count: 2 });
    assert.equal(ui.stage.currentReps, 2, '닫은 뒤 같은 세트 측정 이어감');
    assert.equal(controllerLog.instances.length, instances, '루틴 화면 진입·종료로 Controller를 새로 만들지 않음');
    await unmount(root);
  });
});

// ---------------------------------------------------------------------
// 8단계 TTS (BAROFIT_TTS_IMPLEMENTATION_POLICY.md): 화면이 어떤 TTS를 언제 요청하는지만 기록해 검증한다.
// 재생 자체(세대·onDone·MP3/Speech 경합)는 scripts/test-tts-store.cjs가 실제 useTtsStore로 검증한다.
// ---------------------------------------------------------------------
describe('8단계 TTS — 화면 흐름', () => {
  let connected = false;
  /** true면 awaitReply의 next를 바로 부르지 않고 기록만 한다(SET_FEEDBACK 응답 대기 중 상태 재현) */
  let holdReply = false;
  beforeEach(() => {
    ttsLog.length = 0; connected = false; holdReply = false; testMeasure.value = null; testMeasure.summary = null;
    stores.tts.setState({
      isPlaying: false,
      sendCoachEvent: (event, fallback) => { ttsLog.push({ op: 'send', event, fallback }); return connected; },
      playSpeech: (text, type, onDone) => { ttsLog.push({ op: 'speech', text, type, onDone }); },
      stop: () => { ttsLog.push({ op: 'stop' }); },
      awaitReply: (type, limits, next) => { ttsLog.push({ op: 'await', type, limits, next }); if (!holdReply) next(); },
    });
  });
  afterEach(() => {
    testMeasure.value = null; testMeasure.summary = null;
    stores.tts.setState({ isPlaying: false, sendCoachEvent: () => false, playSpeech: () => {}, stop: () => {}, awaitReply: (type, limits, next) => next() });
  });
  const SQUAT_TIP = '무릎이 발끝 방향을 향하게 앉으세요.';
  const PLANK_TIP = '팔꿈치를 어깨 아래에 두고 버티세요.';
  const REST_TEXT = '가볍게 스트레칭하며 천천히 호흡하세요.';
  /** 스쿼트(REPS 2세트, 세트 간 휴식 15초) → 플랭크(DURATION 1세트 20초), 종목 간 휴식 interRest초 */
  function tipRoutine({ squatTip = SQUAT_TIP, plankTip = PLANK_TIP, interRest = 25 } = {}) {
    const squat = routine({ exerciseId: 'squat', measurementType: 'REPS', sets: [{ reps: 3, rest: 15 }, { reps: 3, rest: 15 }] });
    const plank = routine({ exerciseId: 'plank', measurementType: 'DURATION', sets: [{ seconds: 20 }] });
    squat.exercise.introTtsText = squatTip;
    plank.exercise.introTtsText = plankTip;
    plank.exercise.order = 2;
    const snapshot = { ...squat.snapshot, interExerciseRestSeconds: interRest, exercises: [squat.exercise, plank.exercise] };
    return { snapshot, sessions: [...squat.sessions, ...plank.sessions] };
  }
  const speeches = (type) => ttsLog.filter((e) => e.op === 'speech' && (!type || e.type === type));
  const sends = (eventType) => ttsLog.filter((e) => e.op === 'send' && e.event.eventType === eventType);
  const mp3s = () => ttsLog.filter((e) => e.op === 'mp3');
  async function cameraReady() { await act(async () => { ui.camera.onCameraReady(); }); await settle(); }
  async function mountReady(fixture) {
    stores.today.setState({ sessions: fixture.sessions, routineSnapshot: fixture.snapshot });
    const root = await mount();
    await cameraReady();
    return root;
  }
  /** 발화가 끝까지 재생됨(playSpeech onDone(completed=true)) */
  async function done(entry) { await act(async () => { entry.onDone(true); }); await settle(); }
  async function measure(value) { testMeasure.value = value; await pushOneFrame(); await settle(); }
  async function until(predicate, limit = 400) { for (let i = 0; i < limit && !predicate(); i += 1) await advance(250); assert.ok(predicate(), 'HARNESS: 기대 단계에 도달하지 못했습니다'); }
  const at = (kind, exerciseIndex, set) => () => ui.stage.phase.kind === kind && ui.stage.phase.exerciseIndex === exerciseIndex && (set === undefined || ui.stage.phase.set === set);
  /** 스쿼트 1·2세트를 측정 완료(3회)하고 종목 간 휴식(플랭크 준비)까지 */
  async function toInterExerciseRest() {
    testMeasure.summary = { count: 3 };
    await until(at('exercising', 0, 1));
    await measure({ count: 3 });
    await until(at('exercising', 0, 2));
    await measure({ count: 3 });
    testMeasure.value = null; testMeasure.summary = null;
    await until(at('countdown', 1, 1));
  }

  describe('8-2 GGZJ-210 핵심 팁', () => {
    test('T210-1. 첫 종목: 이름(+#96 방향) 안내 → (onDone) 핵심 팁 요청, 서버 미연결이면 introTtsText 로컬 1회', async () => {
      const root = await mountReady(tipRoutine());
      const intro = speeches('EXERCISE_INTRO');
      assert.deepEqual(intro.map((e) => e.text), ['첫 운동은 squat입니다. 측면 운동입니다.'], '팁에 이름이 없어 이름·방향 묶음');
      assert.equal(ttsLog[ttsLog.indexOf(intro[0]) - 1].op, 'stop', '안내 전 이전 음성 정리');
      assert.equal(sends('EXERCISE_START').length, 0, '이름 안내가 끝나기 전에는 팁 요청 안 함');
      await done(intro[0]);
      assert.equal(sends('EXERCISE_START').length, 1);
      assert.equal(sends('EXERCISE_START')[0].event.exerciseId, 'squat');
      assert.deepEqual(speeches('EXERCISE_START').map((e) => e.text), [SQUAT_TIP], '미연결 → 로컬 팁');
      await unmount(root);
    });

    test('T210-2. 서버 연결: 팁은 서버 요청 + 3초 무응답 대체(introTtsText), 대체 가능 여부는 현재 준비 단계에서만 true', async () => {
      connected = true;
      const root = await mountReady(tipRoutine());
      await done(speeches('EXERCISE_INTRO')[0]);
      const [{ fallback }] = sends('EXERCISE_START');
      assert.deepEqual([fallback.text, fallback.timeoutMs], [SQUAT_TIP, 3000]);
      assert.equal(speeches('EXERCISE_START').length, 0, '서버 응답 대기(로컬 즉시 재생 안 함)');
      assert.equal(fallback.canPlay(), true, '준비시간 안: 대체 가능');
      await until(at('exercising', 0, 1));
      assert.equal(fallback.canPlay(), false, '운동 시작 이후: 준비 안내 대체 금지');
      await unmount(root);
    });

    test('T210-3. 같은 종목 다음 세트: 이름·팁 반복 없음', async () => {
      const root = await mountReady(tipRoutine());
      await done(speeches('EXERCISE_INTRO')[0]);
      testMeasure.summary = { count: 3 };
      await until(at('exercising', 0, 1));
      await measure({ count: 3 });
      await until(at('countdown', 0, 2));
      await until(at('exercising', 0, 2));
      assert.equal(speeches('EXERCISE_INTRO').length, 1);
      assert.equal(sends('EXERCISE_START').length, 1);
      await unmount(root);
    });

    test('T210-4. 다음 종목: 종목 간 휴식 안내 + 다음 종목 이름 → 다음 종목 팁', async () => {
      const root = await mountReady(tipRoutine());
      await done(speeches('EXERCISE_INTRO')[0]);
      await toInterExerciseRest();
      const intros = speeches('EXERCISE_INTRO');
      assert.deepEqual(intros.map((e) => e.text), ['첫 운동은 squat입니다. 측면 운동입니다.', `${REST_TEXT} 다음 운동은 plank입니다.`],
        '#96: 같은 측면 구간에서 정상 완료한 방향은 다음 종목에서 반복하지 않음');
      await done(intros[1]);
      assert.deepEqual(sends('EXERCISE_START').map((e) => e.event.exerciseId), ['squat', 'plank']);
      assert.deepEqual(speeches('EXERCISE_START').map((e) => e.text), [SQUAT_TIP, PLANK_TIP]);
      await unmount(root);
    });

    test('T210-5. (#96 D1) 준비시간 안에 못 읽는 팁은 예약 제외 → 팁 요청 없이 이름·방향 묶음(타이머 그대로)', async () => {
      const longTip = '무릎이 발끝과 같은 방향을 향하도록 유지하고 엉덩이를 뒤로 빼면서 허벅지가 바닥과 평행해질 때까지 천천히 앉았다가 일어나세요.';
      const root = await mountReady(tipRoutine({ squatTip: longTip }));
      assert.deepEqual(speeches('EXERCISE_INTRO').map((e) => e.text), ['첫 운동은 squat입니다. 측면 운동입니다.']);
      await done(speeches('EXERCISE_INTRO')[0]);
      assert.equal(sends('EXERCISE_START').length, 0, '못 읽는 팁은 서버에도 요청하지 않음');
      assert.equal(speeches('EXERCISE_START').length, 0, '로컬 팁도 없음');
      assert.equal(ui.hud.seconds, START_COUNTDOWN_SECONDS, '카운트다운 연장·변경 없음');
      await unmount(root);
    });

    test('T210-6. introTtsText 없음: 팁 요청·로컬 팁 없음(새 문구 생성 안 함), 이름 안내만', async () => {
      const root = await mountReady(tipRoutine({ squatTip: '' }));
      await done(speeches('EXERCISE_INTRO')[0]);
      assert.equal(sends('EXERCISE_START').length, 0);
      assert.equal(speeches('EXERCISE_START').length, 0);
      await unmount(root);
    });

    test('T210-7. 이름 안내 중 운동 시작 → 이후 onDone이 와도 팁 미요청·미재생', async () => {
      const root = await mountReady(tipRoutine());
      const intro = speeches('EXERCISE_INTRO')[0];
      await until(at('exercising', 0, 1));
      await done(intro);
      assert.equal(sends('EXERCISE_START').length, 0);
      assert.equal(speeches('EXERCISE_START').length, 0);
      await unmount(root);
    });

    test('T210-8. 이름 안내 중 일시정지(백그라운드) → 음성 중단, 팁 미요청, 재개 후에도 같은 단계 안내 반복 없음', async () => {
      const root = await mountReady(tipRoutine());
      const intro = speeches('EXERCISE_INTRO')[0];
      const stopsBefore = ttsLog.filter((e) => e.op === 'stop').length;
      await emitAppState('background');
      assert.ok(ttsLog.filter((e) => e.op === 'stop').length > stopsBefore, '일시정지 시 음성 중단');
      await done(intro);
      assert.equal(sends('EXERCISE_START').length, 0);
      await emitAppState('active');
      await advance(500);
      await act(async () => { ui.stage.onPressResume(); }); await settle();
      await advance(1000);
      assert.equal(speeches('EXERCISE_INTRO').length, 1, '같은 phase 재안내 없음');
      await unmount(root);
    });
  });
  describe('8-3 GGZJ-211 시작 효과음', () => {
    test('T211-1. 첫 세트 시작: 이전 음성 정리 후 session_start.wav 1회(문구 없음), 재생 직전 유효성 검사', async () => {
      const root = await mountReady(tipRoutine());
      await until(at('exercising', 0, 1));
      assert.equal(mp3s().length, 1);
      const [sound] = mp3s();
      assert.deepEqual([sound.asset, sound.text], [1, ''], 'session_start.wav, Speech 폴백 문구 없음');
      assert.equal(ttsLog[ttsLog.indexOf(sound) - 1].op, 'stop', '효과음 전 남은 준비 안내·늦은 응답 정리');
      assert.equal(sound.canPlay(), true);
      stores.tts.setState({ isPlaying: true });
      assert.equal(sound.canPlay(), false, '로딩 중 다른 음성이 시작됐으면 끊지 않음');
      stores.tts.setState({ isPlaying: false });
      await emitAppState('background');
      assert.equal(sound.canPlay(), false, '일시정지 후 늦게 로딩되면 재생 안 함');
      await unmount(root);
    });

    test('T211-1b. 효과음 로딩 중 화면 이탈(언마운트) → 늦게 로딩돼도 재생 안 함', async () => {
      const root = await mountReady(tipRoutine());
      await until(at('exercising', 0, 1));
      const [sound] = mp3s();
      assert.equal(sound.canPlay(), true);
      await unmount(root);
      assert.equal(sound.canPlay(), false);
    });

    test('T211-2. 같은 종목 다음 세트·다음 종목 첫 세트 시작마다 1회씩, 이전 단계에서 늦게 로딩되면 무효', async () => {
      const root = await mountReady(tipRoutine());
      await until(at('exercising', 0, 1));
      const first = mp3s()[0];
      await toInterExerciseRest();
      assert.equal(mp3s().length, 2, '2세트 시작 1회 추가(중복 없음)');
      assert.equal(first.canPlay(), false, '1세트 효과음이 지금 로딩돼도 재생 안 함');
      await until(at('exercising', 1, 1));
      assert.equal(mp3s().length, 3, '다음 종목 첫 세트 시작');
      await unmount(root);
    });

    test('T211-3. 수동 일시정지 후 재개·자동 일시정지 후 복귀: 효과음 추가 없음', async () => {
      const { root } = await loseAt23s();
      assert.equal(mp3s().length, 1);
      await recoverToCountdown();
      await advance(5 * 1000);
      assert.equal(ui.stage.pause, 'none');
      await act(async () => { ui.pill.onPressMenu(); }); await settle();
      assert.equal(ui.stage.pause, 'paused');
      await resumeWithFrames(() => VISIBLE_BODY(), 480, 640);
      assert.equal(mp3s().length, 1, '복귀·재개에는 효과음 없음');
      await unmount(root);
    });

    test('T211-4. M10 세트 재시도: 효과음 추가 없음', async () => {
      const root = await startWith(SQUAT_60());
      const stuck = ui.stage.phase;
      await advance(EXERCISE_DURATION_SECONDS * 1000 + 250);
      assert.equal(ui.stage.pause, 'paused');
      await advance(500);
      await act(async () => { ui.stage.onPressResume(); }); await settle();
      assert.equal(ui.stage.phase.id, stuck.id + 1, '재시도');
      await advance(5 * 1000);
      assert.equal(mp3s().length, 1);
      await unmount(root);
    });

    test('T211-5. 미완료 세트 이어하기: 효과음 없음', async () => {
      let root = await startWith(SQUAT_60());
      await act(async () => { ui.pill.onPressMenu(); }); await settle();
      await advance(500);
      await act(async () => { ui.stage.onPressStop(); }); await settle();
      await advance(500);
      await act(async () => { ui.stage.onConfirmStop(); }); await settle();
      assert.ok(useWorkoutDraftStore.getState().draft, 'HARNESS: 임시저장 없음');
      await unmount(root);
      ttsLog.length = 0;
      root = await mount({ resume: '1' });
      await cameraReady();
      await resumeLikeUser();
      assert.equal(ui.stage.phase.kind, 'exercising');
      assert.equal(mp3s().length, 0);
      assert.equal(speeches('EXERCISE_INTRO').length, 0, '이어하기는 종목 안내도 없음(기존 정책)');
      await unmount(root);
    });
  });
  describe('8-4 GGZJ-212 자세 교정', () => {
    const SHALLOW_TEXT = '가능한 범위에서 조금 더 깊게 움직여 주세요.';
    /** 스쿼트 운동 중 얕은 자세 코드가 계속 나오는 프레임(실제 Controller·분석기, 코드만 지정) */
    async function shallowSquat(fixture = SQUAT_60()) {
      const root = await startWith(fixture);
      testTracking.user = 'present'; feedFrames = true;
      testMeasure.value = { currentCodes: ['SQUAT_SHALLOW'], tracking: 'tracking', ignored: false };
      await advance(1000);
      return root;
    }
    const repSends = () => sends('REP_FEEDBACK');

    test('T212-1. 서버 연결: REP_FEEDBACK + 3초 무응답 대체(기존 로컬 문구), 즉시 로컬 재생 없음, 기존 10초 간격 유지', async () => {
      connected = true;
      const root = await shallowSquat();
      assert.equal(repSends().length, 1);
      const [{ event, fallback }] = repSends();
      assert.deepEqual([event.feedbackCode, fallback.text, fallback.timeoutMs], ['SQUAT_SHALLOW', SHALLOW_TEXT, 3000]);
      assert.equal(speeches('REP_FEEDBACK').length, 0);
      assert.equal(fallback.canPlay(), true, '운동 수행 중: 대체 가능');
      await advance(5000);
      assert.equal(repSends().length, 1, '같은 피드백 즉시 반복 요청 없음(10초 간격)');
      await advance(5500);
      assert.equal(repSends().length, 2);
      await unmount(root);
    });

    test('T212-2. 서버 미연결: 기존 로컬 문구 즉시(운동 수행 중)', async () => {
      const root = await shallowSquat();
      assert.deepEqual(speeches('REP_FEEDBACK').map((e) => e.text), [SHALLOW_TEXT]);
      await unmount(root);
    });

    test('T212-3. 대체 대기 중 수동 일시정지 → 음성 중단, 대체 무효', async () => {
      connected = true;
      const root = await shallowSquat();
      const [{ fallback }] = repSends();
      const stops = ttsLog.filter((e) => e.op === 'stop').length;
      await act(async () => { ui.pill.onPressMenu(); }); await settle();
      assert.ok(ttsLog.filter((e) => e.op === 'stop').length > stops);
      assert.equal(fallback.canPlay(), false);
      await unmount(root);
    });

    test('T212-4. 대체 대기 중 자동 일시정지(LOST) → 대체 무효', async () => {
      connected = true;
      const root = await shallowSquat();
      const [{ fallback }] = repSends();
      testTracking.user = 'lost';
      await advance(2250);
      assert.ok(isAutoPauseScreen());
      assert.equal(fallback.canPlay(), false, 'LOST 중 대체 금지');
      await unmount(root);
    });

    test('T212-5. 대체 대기 중 세트 종료·휴식 진입 → 대체 무효, 타이머·단계 진행은 TTS와 무관', async () => {
      connected = true;
      const root = await shallowSquat(routine({ exerciseId: 'squat', measurementType: 'REPS', sets: [{ reps: 3 }, { reps: 3 }] }));
      const [{ fallback }] = repSends();
      const before = remaining();
      await advance(1000);
      assert.equal(remaining(), before - 1, 'TTS 대기 중에도 운동 타이머 진행');
      testMeasure.summary = { count: 3 };
      await measure({ count: 3 });
      assert.equal(ui.stage.phase.kind, 'resting', '세트 종료(TTS가 막지 않음)');
      assert.equal(fallback.canPlay(), false, '휴식 중 이전 세트 교정 금지');
      await unmount(root);
    });
  });
  describe('8-5 GGZJ-213 신체 인식 실패 안내', () => {
    const LOST_TEXT = '카메라에 전신이 감지되지 않습니다.';
    const lostSpeeches = () => speeches('BODY_LOST');

    test('T213-1. TRACKING → LOST: 기존 음성 중단 후 안내 1회, LOST 지속 중 반복 없음', async () => {
      const { root } = await loseAt23s();
      assert.deepEqual(lostSpeeches().map((e) => e.text), [LOST_TEXT]);
      assert.equal(ttsLog[ttsLog.indexOf(lostSpeeches()[0]) - 1].op, 'stop');
      await advance(30 * 1000);
      assert.equal(lostSpeeches().length, 1);
      await unmount(root);
    });

    test('T213-2. LOST → RECOVERING → 다시 LOST(같은 장애 구간): 추가 안내 없음, 복귀 음성 없음', async () => {
      const { root } = await loseAt23s();
      await recoverToCountdown();
      testTracking.user = 'lost';
      await advance(250);
      assert.ok(isAutoPauseScreen(), 'HARNESS: 복귀 중 재이탈');
      await recoverToCountdown();
      testTracking.user = 'lost';
      await advance(250);
      assert.equal(lostSpeeches().length, 1);
      const before = ttsLog.filter((e) => e.op === 'speech' || e.op === 'mp3').length;
      await recoverToCountdown();
      await advance(5 * 1000);
      assert.equal(ui.stage.pause, 'none', 'HARNESS: 정상 운동 복귀');
      assert.equal(ttsLog.filter((e) => e.op === 'speech' || e.op === 'mp3').length, before, '재인식 성공 음성·복귀 효과음 없음');
      await unmount(root);
    });

    test('T213-3. 정상 운동 복귀(active) 후 새 LOST: 다시 1회 안내', async () => {
      const { root } = await loseAt23s();
      await recoverToCountdown();
      await advance(5 * 1000);
      assert.equal(ui.stage.pause, 'none');
      await advance(3000); // 정상 수행
      testTracking.user = 'lost';
      await advance(2250);
      assert.ok(isAutoPauseScreen());
      assert.equal(lostSpeeches().length, 2);
      await unmount(root);
    });

    test('T213-4. 수동 일시정지 중 이탈: LOST 안내 없음', async () => {
      const root = await startWith(SQUAT_60());
      testTracking.user = 'present'; feedFrames = true;
      await advance(3000);
      await act(async () => { ui.pill.onPressMenu(); }); await settle();
      testTracking.user = 'lost';
      await advance(5000);
      assert.equal(lostSpeeches().length, 0, '수동 일시정지 중 이탈은 자동 일시정지 안내 대상 아님');
      await unmount(root);
    });

    test('T213-4b. LOST 중 수동 일시정지 → 재개 중 재이탈: active 복귀 전이라 같은 장애 구간(추가 안내 없음)', async () => {
      const { root } = await loseAt23s();
      await act(async () => { ui.pill.onPressMenu(); }); await settle();
      assert.equal(ui.stage.pause, 'paused');
      await advance(500);
      await act(async () => { ui.stage.onPressResume(); }); await settle();
      await advance(3000);
      assert.equal(lostSpeeches().length, 1, 'active 복귀 전이라 같은 장애 구간');
      await unmount(root);
    });

    test('T213-5. 세트 전환: 이전 세트 장애 구간이 다음 세트로 넘어가지 않음(다음 세트 LOST 안내 1회)', async () => {
      const fixture = routine({ exerciseId: 'squat', measurementType: 'REPS', sets: [{ reps: 3 }, { reps: 3 }] });
      const { root } = await loseAt23s(fixture);
      await recoverToCountdown();
      await advance(5 * 1000);
      testMeasure.summary = { count: 3 };
      await measure({ count: 3 });
      testMeasure.value = null; testMeasure.summary = null;
      await until(at('exercising', 0, 2));
      testTracking.user = 'present'; feedFrames = true;
      await advance(3000);
      testTracking.user = 'lost';
      await advance(2250);
      assert.ok(isAutoPauseScreen());
      assert.equal(lostSpeeches().length, 2);
      await unmount(root);
    });

    test('T213-6. 언마운트(운동 종료·이탈) 시 음성 정리(stop), 이후 LOST 안내 없음', async () => {
      const { root } = await loseAt23s();
      const count = ttsLog.length;
      await unmount(root);
      assert.ok(ttsLog.slice(count).some((e) => e.op === 'stop'), '언마운트 시 stop');
      assert.equal(lostSpeeches().length, 1);
    });
  });
  describe('8-6 GGZJ-214 종목 간 휴식 안내', () => {
    const restSpeeches = () => speeches('EXERCISE_INTRO').filter((e) => e.text.includes(REST_TEXT));

    test('T214-1. 종목 간 휴식 진입 시 1회: 휴식 안내 → 다음 종목 이름(한 발화) → onDone 후 팁, 일시정지·재개로 effect가 다시 돌아도 중복 없음', async () => {
      const root = await mountReady(tipRoutine());
      await done(speeches('EXERCISE_INTRO')[0]); // #96: 첫 종목 이름·방향 정상 완료(다음 종목 방향 재시도 없음)
      await toInterExerciseRest();
      assert.equal(restSpeeches().length, 1);
      assert.equal(restSpeeches()[0].text, `${REST_TEXT} 다음 운동은 plank입니다.`, '휴식 안내와 이름을 한 발화로 순서대로');
      await done(restSpeeches()[0]);
      assert.deepEqual(speeches('EXERCISE_START').map((e) => e.text).at(-1), PLANK_TIP);
      await emitAppState('background');
      await emitAppState('active');
      await advance(500);
      await act(async () => { ui.stage.onPressResume(); }); await settle();
      await advance(1000);
      assert.equal(restSpeeches().length, 1, '같은 phase effect 재실행에도 1회');
      assert.equal(sends('EXERCISE_START').filter((e) => e.event.exerciseId === 'plank').length, 1);
      await unmount(root);
    });

    test('T214-2. 세트 간 휴식·같은 종목 다음 세트 준비: 휴식 안내 없음(SET_FEEDBACK만 기존대로)', async () => {
      const root = await mountReady(tipRoutine());
      testMeasure.summary = { count: 3 };
      await until(at('exercising', 0, 1));
      await measure({ count: 3 });
      assert.equal(ui.stage.phase.kind, 'resting');
      assert.equal(sends('SET_FEEDBACK').length, 1, '기존 SET_FEEDBACK 유지');
      await until(at('exercising', 0, 2));
      assert.equal(restSpeeches().length, 0);
      await unmount(root);
    });

    test('T214-3. SET_FEEDBACK 직후 종목 간 안내: 안내 전에 stop으로 SET_FEEDBACK 대기 응답 무효(겹침 방지)', async () => {
      connected = true;
      const root = await mountReady(tipRoutine());
      await toInterExerciseRest();
      const lastSetFeedback = sends('SET_FEEDBACK').at(-1);
      const rest = restSpeeches()[0];
      const between = ttsLog.slice(ttsLog.indexOf(lastSetFeedback) + 1, ttsLog.indexOf(rest));
      assert.ok(between.some((e) => e.op === 'stop'), 'SET_FEEDBACK 대기 → stop → 휴식 안내');
      await unmount(root);
    });

    test('T214-4. 종목 간 휴식이 짧으면 핵심 팁 > 다음 종목 이름 > 휴식 안내 순으로 남김(휴식시간 설정 그대로)', async () => {
      const root = await mountReady(tipRoutine({ interRest: 6 }));
      await done(speeches('EXERCISE_INTRO')[0]); // #96: 첫 종목 이름·방향 정상 완료(다음 종목 방향 재시도 없음)
      await toInterExerciseRest();
      assert.equal(ui.hud.seconds <= 6, true, 'interExerciseRestSeconds 그대로');
      const intros = speeches('EXERCISE_INTRO');
      assert.equal(intros.at(-1).text, '다음 운동은 plank입니다.', '휴식 안내는 생략, 이름은 유지');
      assert.equal(restSpeeches().length, 0);
      await done(intros.at(-1));
      assert.equal(speeches('EXERCISE_START').at(-1).text, PLANK_TIP, '핵심 팁 유지');
      await unmount(root);
    });

    test('T214-5. 휴식 안내 재생 중 운동 시작 → 이후 onDone이 와도 다음 종목 팁 미요청', async () => {
      const root = await mountReady(tipRoutine());
      await toInterExerciseRest();
      const rest = restSpeeches()[0];
      await until(at('exercising', 1, 1));
      await done(rest);
      assert.equal(sends('EXERCISE_START').filter((e) => e.event.exerciseId === 'plank').length, 0);
      await unmount(root);
    });

    test('T214-6. 마지막 종목 종료: 종목 간 휴식 안내 없음, 기존 WORKOUT_FINISH 유지', async () => {
      const root = await mountReady(tipRoutine());
      await toInterExerciseRest();
      await until(at('exercising', 1, 1));
      testTracking.user = 'present'; feedFrames = true;
      testMeasure.summary = { holdSeconds: 20 };
      await until(() => ui.stage === null || ui.completeRenders > 0 || sends('WORKOUT_FINISH').length > 0 || ui.stage.phase.kind === 'completed', 200);
      await advance(1000);
      assert.equal(restSpeeches().length, 1, '마지막 종목 뒤 휴식 안내 추가 없음');
      assert.equal(sends('WORKOUT_FINISH').length, 1, '기존 WORKOUT_FINISH');
      await unmount(root);
    });
  });
  describe('이슈 #96 촬영 방향 안내', () => {
    const directionOnly = () => speeches('EXERCISE_DIRECTION');
    /**
     * 11-B-7-4: 현재 준비 단계가 끝날 때까지 250ms마다 HUD를 기록한다(연속 중복 제거).
     * 방향을 보여 준 남은 초와, 표시와 무관하게 HUD 초가 실제 타이머와 같은지 함께 확인한다
     */
    async function traceCountdown(exerciseIndex, set) {
      const seen = [];
      const record = () => {
        assert.equal(ui.hud.seconds, ui.stage.remainingSeconds, '방향 표시 중에도 HUD 초 = 실제 타이머');
        const key = `${ui.hud.seconds}:${ui.hud.showDirection ? 'D' : 'T'}`;
        if (seen.at(-1) !== key) seen.push(key);
      };
      const inPhase = at('countdown', exerciseIndex, set);
      if (inPhase() && ui.stage.pause === 'none') record();
      while (!at('exercising', exerciseIndex, set)()) {
        await advance(250);
        if (inPhase() && ui.stage.pause === 'none') record();
      }
      return { seen, direction: seen.filter((k) => k.endsWith('D')).map((k) => Number(k.split(':')[0])) };
    }
    async function finishSquatSets() {
      testMeasure.summary = { count: 3 };
      await until(at('exercising', 0, 1));
      await measure({ count: 3 });
      await until(at('exercising', 0, 2));
      await measure({ count: 3 });
      testMeasure.value = null; testMeasure.summary = null;
    }

    test('D96-1. 준비 HUD: 종료 직전 남은 4~2초에 방향 1회, 마지막 1초·그 전은 타이머, 실제 타이머 불변, 같은 종목 다음 세트도 1회(D5)', async () => {
      const root = await mountReady(tipRoutine());
      await done(speeches('EXERCISE_INTRO')[0]);
      assert.deepEqual([ui.hud.kind, ui.hud.direction, ui.hud.showDirection], ['title-timer', 'side', false], '준비 진입은 타이머');
      const first = await traceCountdown(0, 1);
      assert.deepEqual(first.direction, [4, 3, 2]);
      assert.equal(first.seen.at(-1), '1:T', '마지막 1초는 타이머');
      assert.ok(first.seen.slice(0, first.seen.indexOf('4:D')).every((k) => k.endsWith('T')), '4초 전까지 타이머만');
      assert.equal(ui.hud.direction, undefined, '운동 중 방향 표시 없음');
      testMeasure.summary = { count: 3 };
      await measure({ count: 3 });
      testMeasure.value = null; testMeasure.summary = null;
      await until(at('countdown', 0, 2));
      assert.deepEqual((await traceCountdown(0, 2)).direction, [4, 3, 2], '같은 종목 다음 세트 준비도 1회');
      assert.equal(speeches('EXERCISE_INTRO').length, 1, '같은 종목 다음 세트: 이름·팁·방향 음성 반복 없음');
      assert.equal(directionOnly().length, 0);
      await unmount(root);
    });

    test('D96-1b. 방향 표시 중 일시정지 → 복귀 후 같은 준비 단계에서 다시 표시하지 않음(남은 시간은 타이머)', async () => {
      const root = await mountReady(tipRoutine());
      await done(speeches('EXERCISE_INTRO')[0]);
      await until(() => ui.hud.showDirection === true && ui.hud.seconds === 3);
      await act(async () => { ui.pill.onPressMenu(); }); await settle();
      assert.equal(ui.stage.pause, 'paused');
      await advance(500);
      await act(async () => { ui.stage.onPressResume(); }); await settle();
      assert.equal(ui.stage.pause, 'none');
      const after = await traceCountdown(0, 1);
      assert.deepEqual(after.direction, [], '이미 표시한 방향은 반복 없음');
      assert.ok(after.seen.length > 0, 'HARNESS: 복귀 후 준비 단계 기록');
      await unmount(root);
    });

    test('D96-1c. 표시 전에 일시정지 → 복귀 후 표시 구간에서 1회 표시', async () => {
      const root = await mountReady(tipRoutine());
      await done(speeches('EXERCISE_INTRO')[0]);
      await until(() => ui.hud.seconds === 7);
      await act(async () => { ui.pill.onPressMenu(); }); await settle();
      await advance(500);
      await act(async () => { ui.stage.onPressResume(); }); await settle();
      assert.deepEqual((await traceCountdown(0, 1)).direction, [4, 3, 2]);
      await unmount(root);
    });

    for (const [interRest, expected] of [[3, [3, 2]], [2, [2]], [1, []], [0, []]]) {
      test(`D96-1d. 종목 간 준비 ${interRest}초: 방향 표시 ${JSON.stringify(expected)}초, 마지막 1초는 타이머`, async () => {
        const root = await mountReady(tipRoutine({ interRest }));
        await done(speeches('EXERCISE_INTRO')[0]);
        await finishSquatSets();
        const trace = await traceCountdown(1, 1);
        assert.deepEqual(trace.direction, expected);
        if (trace.seen.length) assert.ok(!trace.seen.includes('1:D') && !trace.seen.includes('0:D'), '0~1초는 타이머');
        await unmount(root);
      });
    }

    test('D96-2. (D4) 첫 종목 방향 음성이 운동 시작으로 중단 → 같은 측면 다음 종목 첫 준비에서 재시도', async () => {
      const root = await mountReady(tipRoutine());
      assert.equal(speeches('EXERCISE_INTRO')[0].text, '첫 운동은 squat입니다. 측면 운동입니다.');
      await toInterExerciseRest();
      assert.equal(speeches('EXERCISE_INTRO').at(-1).text, `${REST_TEXT} 다음 운동은 plank입니다. 측면 운동입니다.`);
      await unmount(root);
    });

    test('D96-3. (D4) 방향 음성 오류(onDone false)는 성공으로 기록하지 않음 → 다음 종목 재시도', async () => {
      const root = await mountReady(tipRoutine());
      await act(async () => { speeches('EXERCISE_INTRO')[0].onDone(false); }); await settle();
      assert.equal(sends('EXERCISE_START').length, 1, '오류여도 다음 안내(팁)는 이어감(기존 정책)');
      await toInterExerciseRest();
      assert.ok(speeches('EXERCISE_INTRO').at(-1).text.endsWith('측면 운동입니다.'));
      await unmount(root);
    });

    test('D96-4. (D6) 준비시간 중 일시정지 후 복귀: 새 방향 음성 없음, HUD 방향 표시는 유지', async () => {
      const root = await mountReady(tipRoutine());
      await done(speeches('EXERCISE_INTRO')[0]);
      await act(async () => { ui.pill.onPressMenu(); }); await settle();
      assert.equal(ui.stage.pause, 'paused');
      await advance(500);
      await act(async () => { ui.stage.onPressResume(); }); await settle();
      await advance(1000);
      assert.equal(ui.stage.pause, 'none');
      assert.equal(ui.hud.direction, 'side');
      assert.equal(speeches('EXERCISE_INTRO').length, 1);
      assert.equal(directionOnly().length, 0, '일시정지 복귀는 재안내 없음');
      await unmount(root);
    });

    test('D96-5. (D6) 홈에서 이어하기: 운동 중 복원은 방향 음성 없이 진행 → 복원 후 첫 준비시간에 방향만 1회(이름·팁 생략 유지)', async () => {
      let root = await startWith(SQUAT_60());
      await act(async () => { ui.pill.onPressMenu(); }); await settle();
      await advance(500);
      await act(async () => { ui.stage.onPressStop(); }); await settle();
      await advance(500);
      await act(async () => { ui.stage.onConfirmStop(); }); await settle();
      assert.ok(useWorkoutDraftStore.getState().draft, 'HARNESS: 임시저장 없음');
      await unmount(root);
      ttsLog.length = 0;
      root = await mount({ resume: '1' });
      await cameraReady();
      await resumeLikeUser();
      assert.equal(ui.stage.phase.kind, 'exercising');
      assert.equal(directionOnly().length, 0, '운동 중에는 준비 음성 없음');
      testMeasure.summary = { count: 12 };
      await measure({ count: 12 });
      testMeasure.value = null; testMeasure.summary = null;
      await until(at('countdown', 0, 2));
      assert.deepEqual(directionOnly().map((e) => e.text), ['측면 운동입니다.']);
      assert.equal(speeches('EXERCISE_INTRO').length, 0, '이어하기 이름·팁 생략(기존 정책)');
      await act(async () => { ui.pill.onPressMenu(); }); await settle();
      await advance(500);
      await act(async () => { ui.stage.onPressResume(); }); await settle();
      await advance(1000);
      assert.equal(directionOnly().length, 1, '이후 일시정지 복귀에서는 반복 없음');
      await unmount(root);
    });
  });
  describe('이슈 #96 회귀 경계(11-B-7-1)', () => {
    const directionOnly = () => speeches('EXERCISE_DIRECTION');
    test('R96-1. (D3·이름 중복 방지) 팁 원문에 이름이 있고 팁이 들어가면 별도 이름 없이 방향 → 서버 이름+팁', async () => {
      const tipWithName = 'squat을 시작할게요. 무릎을 펴세요.';
      const root = await mountReady(tipRoutine({ squatTip: tipWithName }));
      assert.deepEqual(speeches('EXERCISE_INTRO').map((e) => e.text), ['측면 운동입니다.'], '이름은 팁에만(중복 없음)');
      await done(speeches('EXERCISE_INTRO')[0]);
      assert.deepEqual(speeches('EXERCISE_START').map((e) => e.text), [tipWithName], '기존 원문 그대로');
      await unmount(root);
    });

    test('R96-2. (D1·D3) 이름이 든 팁이 10초를 넘으면 예약 제외 → 별도 이름·방향 묶음, 팁 미요청(이름 1회)', async () => {
      const longWithName = `squat을 시작할게요. ${'무릎을 발끝 방향으로 천천히 굽혔다가 펴세요. '.repeat(3)}`.trim();
      const root = await mountReady(tipRoutine({ squatTip: longWithName }));
      assert.deepEqual(speeches('EXERCISE_INTRO').map((e) => e.text), ['첫 운동은 squat입니다. 측면 운동입니다.']);
      await done(speeches('EXERCISE_INTRO')[0]);
      assert.equal(sends('EXERCISE_START').length, 0);
      await unmount(root);
    });

    for (const interRest of [0, 5]) {
      test(`R96-3. 종목 간 휴식 ${interRest}초: 예산에 맞는 안내만, 준비시간·단계 진행 불변`, async () => {
        const root = await mountReady(tipRoutine({ interRest }));
        await done(speeches('EXERCISE_INTRO')[0]);
        testMeasure.summary = { count: 3 };
        await until(at('exercising', 0, 1));
        await measure({ count: 3 });
        await until(at('exercising', 0, 2));
        await measure({ count: 3 });
        testMeasure.value = null; testMeasure.summary = null;
        await until(at('exercising', 1, 1));
        const plankLead = speeches('EXERCISE_INTRO').slice(1);
        if (interRest === 0) {
          assert.equal(plankLead.length, 0, '0초: 안내 없음');
          assert.equal(sends('EXERCISE_START').filter((e) => e.event.exerciseId === 'plank').length, 0);
        } else {
          for (const e of plankLead) assert.ok(e.text.length / 6 <= interRest, `5초 안에 읽을 수 있는 안내만: ${e.text}`);
          assert.ok(!plankLead.some((e) => e.text.includes('측면')), '같은 측면 구간은 반복 없음');
          assert.equal(sends('EXERCISE_START').filter((e) => e.event.exerciseId === 'plank').length, 1, '팁(약 3.2초)이 최우선으로 선정');
          assert.equal(plankLead.length, 0, '이름(약 2.7초)은 남은 예산(약 1.8초)에 못 들어가 생략, 휴식 안내도 생략');
        }
        await unmount(root);
      });
    }

    test('R96-4. (D6) 홈 이어하기(첫 준비 카운트다운 중 저장): 재개 즉시 방향만 1회, 이름·팁 없음', async () => {
      let root = await mountReady(tipRoutine());
      await act(async () => { ui.pill.onPressMenu(); }); await settle();
      await advance(500);
      await act(async () => { ui.stage.onPressStop(); }); await settle();
      await advance(500);
      await act(async () => { ui.stage.onConfirmStop(); }); await settle();
      assert.equal(useWorkoutDraftStore.getState().draft?.phase, 'countdown', 'HARNESS: 준비 중 임시저장');
      await unmount(root);
      ttsLog.length = 0;
      root = await mount({ resume: '1' });
      await cameraReady();
      assert.equal(directionOnly().length, 0, '재개 전(일시정지 화면)에는 안내 없음');
      await advance(500);
      await act(async () => { ui.stage.onPressResume(); }); await settle();
      assert.equal(ui.stage.phase.kind, 'countdown');
      assert.deepEqual(directionOnly().map((e) => e.text), ['측면 운동입니다.']);
      assert.equal(speeches('EXERCISE_INTRO').length, 0);
      assert.equal(sends('EXERCISE_START').length, 0, '이어하기 이름·팁 생략(기존 정책)');
      // 11-B-7-4: 새 세션의 준비 단계에도 같은 HUD 규칙(종료 직전 4~2초 1회)
      const trace = [];
      while (!at('exercising', 0, 1)()) {
        if (ui.stage.phase.kind === 'countdown' && ui.hud.showDirection && trace.at(-1) !== ui.hud.seconds) trace.push(ui.hud.seconds);
        await advance(250);
      }
      assert.deepEqual(trace, [4, 3, 2]);
      await unmount(root);
    });
  });
  describe('8-8 SET_FEEDBACK 정상 응답 후 종목 간 안내', () => {
    const awaits = () => ttsLog.filter((e) => e.op === 'await');

    test('T88-1. 종목 종료: SET_FEEDBACK 응답을 기다린 뒤(최대 3초, 준비시간 예약) 휴식 안내 → 이름 → 팁, 기다리는 동안 stop·안내 없음', async () => {
      connected = true; holdReply = true;
      const root = await mountReady(tipRoutine());
      await done(speeches('EXERCISE_INTRO')[0]); // #96: 첫 종목 이름·방향 정상 완료(다음 종목 방향 재시도 없음)
      await toInterExerciseRest();
      const lastSetFeedback = sends('SET_FEEDBACK').at(-1);
      const [wait] = awaits();
      assert.equal(wait.type, 'SET_FEEDBACK');
      assert.equal(wait.limits.replyMs, 3000);
      const reserve = PLANK_TIP.length / 6 + '다음 운동은 plank입니다.'.length / 6 + 3;
      assert.equal(wait.limits.maxMs, Math.floor((25 - reserve) * 1000), '다음 종목 이름·팁·팁 서버 대기 시간을 남김');
      const after = ttsLog.slice(ttsLog.indexOf(lastSetFeedback) + 1);
      assert.equal(after.some((e) => e.op === 'stop'), false, 'SET_FEEDBACK 응답 기회를 지우지 않음');
      assert.equal(restOrIntro().length, 1, '대기 중에는 첫 종목 안내 외 추가 안내 없음');
      assert.equal(ui.hud.seconds, 25, '휴식시간 그대로');
      await act(async () => { wait.next(); }); await settle();
      const rest = speeches('EXERCISE_INTRO').at(-1);
      assert.equal(rest.text, `${REST_TEXT} 다음 운동은 plank입니다.`);
      assert.equal(ttsLog[ttsLog.indexOf(rest) - 1].op, 'stop', '안내 직전 남은 피드백 정리(동시 재생 없음)');
      await done(rest);
      assert.equal(sends('EXERCISE_START').at(-1).event.exerciseId, 'plank');
      await unmount(root);
    });

    test('T88-2. 대기 중 카운트다운 종료(운동 시작) → 늦게 next가 와도 준비 안내 미재생, 시작 효과음은 정상', async () => {
      connected = true; holdReply = true;
      const root = await mountReady(tipRoutine());
      await toInterExerciseRest();
      const [wait] = awaits();
      const sounds = mp3s().length;
      await until(at('exercising', 1, 1));
      assert.equal(mp3s().length, sounds + 1, '다음 종목 시작 효과음');
      await act(async () => { wait.next(); }); await settle();
      assert.equal(restOrIntro().length, 1, '이전 준비 안내 재생 안 함');
      assert.equal(sends('EXERCISE_START').filter((e) => e.event.exerciseId === 'plank').length, 0);
      await unmount(root);
    });

    test('T88-3. 대기 중 일시정지(백그라운드) → stop, 이후 next가 와도 안내 없음', async () => {
      connected = true; holdReply = true;
      const root = await mountReady(tipRoutine());
      await toInterExerciseRest();
      const [wait] = awaits();
      const stops = ttsLog.filter((e) => e.op === 'stop').length;
      await emitAppState('background');
      assert.ok(ttsLog.filter((e) => e.op === 'stop').length > stops);
      await act(async () => { wait.next(); }); await settle();
      assert.equal(restOrIntro().length, 1);
      await unmount(root);
    });

    test('T88-4. 짧은 종목 간 휴식: 이름·팁 시간이 모자라면 SET_FEEDBACK을 기다리지 않음(maxMs ≤ 0)', async () => {
      connected = true;
      const root = await mountReady(tipRoutine({ interRest: 6 }));
      await toInterExerciseRest();
      assert.ok(awaits()[0].limits.maxMs <= 0);
      await unmount(root);
    });

    test('T88-5. 같은 종목 세트 종료: 대기·안내 없이 SET_FEEDBACK이 휴식 중 재생될 수 있음(다음 세트 시작 때만 stop)', async () => {
      connected = true;
      const root = await mountReady(tipRoutine());
      await done(speeches('EXERCISE_INTRO')[0]);
      testMeasure.summary = { count: 3 };
      await until(at('exercising', 0, 1));
      await measure({ count: 3 });
      const feedback = sends('SET_FEEDBACK')[0];
      await until(at('countdown', 0, 2));
      assert.equal(awaits().length, 0);
      assert.equal(ttsLog.slice(ttsLog.indexOf(feedback) + 1).some((e) => e.op === 'stop'), false, '휴식·준비 중 피드백을 끊지 않음');
      await until(at('exercising', 0, 2));
      const stopAt = ttsLog.findIndex((e, i) => i > ttsLog.indexOf(feedback) && e.op === 'stop');
      assert.ok(stopAt > 0 && ttsLog[stopAt + 1].op === 'mp3', '다음 세트 시작: 이전 피드백 정리 → 효과음');
      await unmount(root);
    });

    test('T88-6. 첫 종목은 SET_FEEDBACK 대기 없음', async () => {
      const root = await mountReady(tipRoutine());
      assert.equal(awaits().length, 0);
      assert.equal(speeches('EXERCISE_INTRO').length, 1);
      await unmount(root);
    });

    function restOrIntro() { return speeches('EXERCISE_INTRO'); }
  });
});
