// useTtsStore 재생 제어: 늦은/무효 서버 응답 차단, 연결 해제 정리, playSpeech onDone
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('../node_modules/typescript');

const players = [];
const spoken = [];
let speakThrows = false;
const telemetryReports = [];
const speech = {
  speak: (text, options) => { if (speakThrows) throw new Error('speech unavailable'); spoken.push({ text, options }); },
  stop: () => Promise.resolve(),
};
/** 설정되면 setAudioModeAsync가 이 promise가 풀릴 때까지 대기(오디오 모드 준비 중 경합 재현) */
let modeGate = null;
const audio = {
  createAudioPlayer: (source) => {
    const player = {
      source, muted: false, playing: false, removed: false, listeners: [],
      play() { this.playing = true; }, pause() { this.playing = false; }, remove() { this.removed = true; },
      addListener(_, fn) { this.listeners.push(fn); },
      emit(status) { for (const fn of this.listeners) fn({ currentTime: 0, duration: 0, playing: false, didJustFinish: false, ...status }); },
    };
    players.push(player);
    return player;
  },
  setAudioModeAsync: () => (modeGate ? modeGate.promise : Promise.resolve()),
  setIsAudioActiveAsync: () => Promise.resolve(),
};
const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
class FakeSocket {
  static OPEN = 1;
  constructor() { this.readyState = FakeSocket.OPEN; this.sent = []; this.closed = false; sockets.push(this); }
  send(data) { this.sent.push(JSON.parse(data)); }
  close() { this.closed = true; this.readyState = 3; }
}
const sockets = [];
global.WebSocket = FakeSocket;
global.__DEV__ = false;

const source = fs.readFileSync(path.join(__dirname, '../src/stores/useTtsStore.ts'), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const deps = {
  'expo-audio': audio,
  'expo-speech': speech,
  zustand: require('../node_modules/zustand'),
  '@/services/aiFailureTelemetry': { reportAiFailure: code => telemetryReports.push(code) },
  '@/utils/devLog': { devLog() {}, devWarn() {} },
};
const mod = { exports: {} };
new Function('require', 'module', 'exports', compiled)(name => { if (!(name in deps)) throw Error(name); return deps[name]; }, mod, mod.exports);
const { useTtsStore } = mod.exports;
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

(async () => {
  const store = () => useTtsStore.getState();
  const connect = () => {
    store().connectWebSocket('ws://test', { accessToken: 't', sessionId: 's' });
    const ws = sockets.at(-1);
    ws.onopen();
    ws.onmessage({ data: JSON.stringify({ type: 'AUTH_OK', text: '연결되었습니다.' }) });
    return ws;
  };
  const reply = (ws, type) => ws.onmessage({ data: JSON.stringify({ type, text: `${type} 문구`, audioBase64: 'AAAA' }) });

  let ws = connect();
  assert.equal(store().socketStatus, 'connected');

  // 요청하지 않은 응답은 재생하지 않는다
  reply(ws, 'EXERCISE_START');
  await tick();
  assert.equal(players.length, 0);

  // 정상 응답은 1회만 재생
  assert.equal(store().sendCoachEvent({ eventType: 'EXERCISE_START', exerciseId: 'squat' }), true);
  reply(ws, 'EXERCISE_START');
  await tick();
  assert.equal(players.length, 1);
  reply(ws, 'EXERCISE_START');
  await tick();
  assert.equal(players.length, 1, '같은 응답 중복 재생 금지');

  // 일시정지·단계 전환(stop) 이후 도착한 늦은 응답은 버린다
  store().sendCoachEvent({ eventType: 'REP_FEEDBACK', feedbackCode: 'HIP_DROP' });
  store().stop();
  reply(ws, 'REP_FEEDBACK');
  await tick();
  assert.equal(players.length, 1, 'stop 이후 늦은 응답 무시');

  // 새 요청이 나가면 이전 종류의 늦은 응답은 버리고 새 응답만 재생
  store().sendCoachEvent({ eventType: 'REP_FEEDBACK', feedbackCode: 'HIP_DROP' });
  store().sendCoachEvent({ eventType: 'SET_FEEDBACK', exerciseId: 'squat' });
  reply(ws, 'REP_FEEDBACK');
  await tick();
  assert.equal(players.length, 1);
  reply(ws, 'SET_FEEDBACK');
  await tick();
  assert.equal(players.length, 2);

  // 서버가 오디오 없이 text만 보내면(TTS 실패) 로컬 Speech 1회
  store().sendCoachEvent({ eventType: 'SET_FEEDBACK', exerciseId: 'squat' });
  ws.onmessage({ data: JSON.stringify({ type: 'SET_FEEDBACK', text: '한 세트를 마쳤습니다.' }) });
  await tick();
  assert.equal(spoken.at(-1).text, '한 세트를 마쳤습니다.');

  // 기존 WORKOUT_FINISH 서버 응답은 그대로 재생
  store().sendCoachEvent({ eventType: 'WORKOUT_FINISH' });
  reply(ws, 'WORKOUT_FINISH');
  await tick();
  assert.equal(players.length, 3);

  // 화면 이탈(연결 해제): 소켓을 닫고 대기 중이던 응답은 무효, 이후 전송 불가
  store().sendCoachEvent({ eventType: 'REP_FEEDBACK', feedbackCode: 'HIP_DROP' });
  store().disconnectWebSocket();
  assert.equal(ws.closed, true);
  assert.equal(store().socketStatus, 'disconnected');
  ws.onmessage?.({ data: JSON.stringify({ type: 'REP_FEEDBACK', text: '늦은 응답', audioBase64: 'AAAA' }) });
  await tick();
  assert.equal(players.length, 3, '연결 해제 후 응답 무시');
  assert.equal(store().sendCoachEvent({ eventType: 'WORKOUT_FINISH' }), false);

  // playSpeech onDone: 끝까지 재생됐을 때만 호출, 중단되면 호출하지 않음
  let done = 0;
  store().playSpeech('휴식 안내', 'EXERCISE_INTRO', () => { done += 1; });
  await tick();
  spoken.at(-1).options.onDone();
  assert.equal(done, 1);
  store().playSpeech('휴식 안내', 'EXERCISE_INTRO', () => { done += 1; });
  await tick();
  const interrupted = spoken.at(-1);
  store().stop();
  interrupted.options.onDone();
  assert.equal(done, 1, 'stop 이후 onDone 미호출');

  // ---------- 8-1 BUG-01: MP3·Speech·효과음 동시 재생 방지 ----------
  let count = 0;
  const check = (name, fn) => fn().then(() => { count += 1; }, (err) => { err.message = `${name}: ${err.message}`; throw err; });
  const reset = () => { store().stop(); players.length = 0; spoken.length = 0; modeGate = null; };

  await check('B1 오디오 모드 준비 중 stop → 플레이어를 만들지 않음', async () => {
    reset();
    modeGate = deferred();
    const pending = store().playAudio({ uri: 'a.mp3' }, '준비 안내', 'LOCAL_MP3');
    store().stop();
    modeGate.resolve(); modeGate = null;
    await pending;
    assert.equal(players.length, 0);
    assert.equal(store().isPlaying, false);
  });

  await check('B2 오디오 모드 준비 중 새 Speech → 이전 MP3 무효, Speech만 재생', async () => {
    reset();
    modeGate = deferred();
    const pending = store().playAudio({ uri: 'b.mp3' }, '이전 안내', 'LOCAL_MP3');
    store().playSpeech('새 안내', 'PREP_GUIDE');
    modeGate.resolve(); modeGate = null;
    await pending; await tick();
    assert.equal(players.length, 0, '늦게 만든 플레이어 없음');
    assert.deepEqual(spoken.map((s) => s.text), ['새 안내']);
    assert.equal(store().currentText, '새 안내');
  });

  await check('B3 MP3 오류 → Speech 폴백 시 이전 MP3 무음·정지, 늦은 재생 이벤트도 다시 정지', async () => {
    reset();
    await store().playAudio({ uri: 'c.mp3' }, '서버 문구', 'REP_FEEDBACK');
    const player = players[0];
    player.emit({ error: 'decode failed' });
    await tick();
    assert.equal(spoken.at(-1).text, '서버 문구', 'Speech 폴백');
    assert.deepEqual([player.muted, player.playing, player.removed], [true, false, true], '폴백 전에 MP3 무음·정지·해제');
    player.playing = true; // iOS 네이티브 플레이어가 늦게 재생을 시작한 경우
    player.emit({ playing: true, currentTime: 0.4, duration: 2 });
    assert.equal(player.playing, false, '해제된 플레이어의 늦은 재생 → 다시 정지');
    assert.equal(store().currentText, '서버 문구', '늦은 이벤트가 Speech 상태를 바꾸지 않음');
  });

  await check('B4 900ms 미시작 폴백 후 기존 플레이어의 늦은 재생·완료 이벤트', async () => {
    reset();
    await store().playAudio({ uri: 'd.mp3' }, '준비 안내', 'LOCAL_MP3');
    const player = players[0];
    await sleep(950);
    assert.equal(spoken.at(-1).text, '준비 안내', '900ms 폴백');
    assert.equal(player.muted, true);
    player.playing = true;
    player.emit({ playing: true, currentTime: 0.3, duration: 2.5 });
    player.emit({ didJustFinish: true, duration: 2.5, currentTime: 2.5 });
    assert.equal(player.playing, false);
    assert.equal(store().isPlaying, true, '이전 플레이어 완료가 Speech 재생 상태를 끄지 않음');
    assert.equal(spoken.length, 1, '폴백 Speech 1회');
  });

  await check('B5 이전 플레이어의 완료 이벤트가 새 MP3를 해제하지 않음', async () => {
    reset();
    await store().playAudio({ uri: 'e1.mp3' }, '첫 문구', 'A');
    await store().playAudio({ uri: 'e2.mp3' }, '둘째 문구', 'B');
    const [first, second] = players;
    first.emit({ didJustFinish: true, duration: 1, currentTime: 1 });
    assert.equal(second.removed, false);
    assert.equal(second.muted, false);
    assert.equal(store().currentText, '둘째 문구');
    assert.equal(store().isPlaying, true);
    second.emit({ currentTime: 0.5, duration: 1, playing: true });
    second.emit({ didJustFinish: true, duration: 1, currentTime: 1 });
    assert.equal(second.removed, true, '자기 완료에서만 해제');
    assert.equal(store().isPlaying, false);
  });

  await check('B6 연속 MP3 → Speech → MP3: 마지막 요청만 소리 남음', async () => {
    reset();
    let speechDone = 0;
    await store().playAudio({ uri: 'f1.mp3' }, 'MP3 1', 'A');
    store().playSpeech('Speech 1', 'B', () => { speechDone += 1; });
    await tick();
    await store().playAudio({ uri: 'f2.mp3' }, 'MP3 2', 'C');
    const [first, last] = players;
    assert.deepEqual([first.muted, first.playing], [true, false]);
    assert.deepEqual([last.muted, last.playing], [false, true]);
    spoken.at(-1).options.onDone(); // 중단된 Speech의 늦은 완료
    assert.equal(speechDone, 0, '중단된 Speech onDone 미호출');
    assert.equal(store().currentText, 'MP3 2');
  });

  await check('B7 onDone 중복 실행 방지(완료 후 오류 콜백) · 오류도 1회', async () => {
    reset();
    const beforeReports = telemetryReports.length;
    let doneCount = 0;
    store().playSpeech('안내 1', 'X', () => { doneCount += 1; });
    await tick();
    spoken.at(-1).options.onDone();
    spoken.at(-1).options.onError(new Error('late'));
    spoken.at(-1).options.onDone();
    assert.equal(doneCount, 1);
    assert.equal(telemetryReports.length, beforeReports, '완료 후 늦은 오류는 수집하지 않음');
    store().playSpeech('안내 2', 'X', () => { doneCount += 1; });
    await tick();
    spoken.at(-1).options.onError(new Error('tts failed'));
    spoken.at(-1).options.onDone();
    assert.equal(doneCount, 2, '오류로 끝나도 1회만');
    assert.deepEqual(telemetryReports.slice(beforeReports), ['LOCAL_TTS_FAILED']);
  });

  await check('B7b 이슈 #96: onDone(completed) — 끝까지 재생 true, 오류 false(정상 안내 기록 구분)', async () => {
    reset();
    const results = [];
    store().playSpeech('측면 운동입니다.', 'EXERCISE_INTRO', (completed) => { results.push(completed); });
    await tick();
    spoken.at(-1).options.onDone();
    store().playSpeech('정면 운동입니다.', 'EXERCISE_INTRO', (completed) => { results.push(completed); });
    await tick();
    spoken.at(-1).options.onError(new Error('tts failed'));
    spoken.at(-1).options.onDone();
    assert.deepEqual(results, [true, false]);
  });

  await check('B8 중단된 재생의 onDone 미실행(playAudio로 교체)', async () => {
    reset();
    let doneCount = 0;
    store().playSpeech('휴식 안내', 'X', () => { doneCount += 1; });
    await tick();
    const interruptedSpeech = spoken.at(-1);
    await store().playAudio({ uri: 'g.mp3' }, '다른 음성', 'Y');
    interruptedSpeech.options.onDone();
    assert.equal(doneCount, 0);
  });

  await check('B9 로컬 Speech가 예외를 던져도 로그 후 onDone(다음 안내·운동 계속), 예외 전파 없음', async () => {
    reset();
    let doneCount = 0;
    speakThrows = true;
    store().playSpeech('실패할 문구', 'REP_FEEDBACK', () => { doneCount += 1; });
    await tick();
    speakThrows = false;
    assert.equal(doneCount, 1);
    assert.equal(store().isPlaying, false);
  });

  const bugCount = count;

  // ---------- 8-2·8-4 서버 무응답 로컬 대체 (sendCoachEvent fallback) ----------
  const fresh = () => { reset(); ws = connect(); };
  const tip = { text: '발을 어깨너비로 벌리세요.', timeoutMs: 30 };

  await check('C1 정상 서버 응답(제한시간 안) → 서버 음성만, 로컬 대체 없음', async () => {
    fresh();
    assert.equal(store().sendCoachEvent({ eventType: 'EXERCISE_START', exerciseId: 'squat' }, tip), true);
    reply(ws, 'EXERCISE_START');
    await tick();
    assert.equal(players.length, 1);
    await sleep(50);
    assert.equal(spoken.length, 0, '응답 후 타이머 해제');
  });

  await check('C2 텍스트만 오는 응답 → 기존 Speech 경로, 로컬 대체 중복 없음', async () => {
    fresh();
    store().sendCoachEvent({ eventType: 'REP_FEEDBACK', feedbackCode: 'HIP_DROP' }, { text: '로컬 문구', timeoutMs: 30 });
    ws.onmessage({ data: JSON.stringify({ type: 'REP_FEEDBACK', text: '서버 문구' }) });
    await sleep(50);
    assert.deepEqual(spoken.map((s) => s.text), ['서버 문구']);
  });

  await check('C3 서버 무응답 → 제한시간 후 로컬 대체 1회, 이후 늦은 서버 응답은 버림', async () => {
    fresh();
    store().sendCoachEvent({ eventType: 'EXERCISE_START', exerciseId: 'squat' }, tip);
    await sleep(10);
    assert.equal(spoken.length, 0, '제한시간 전에는 대기');
    await sleep(40);
    assert.deepEqual(spoken.map((s) => [s.text]), [[tip.text]]);
    reply(ws, 'EXERCISE_START');
    await tick();
    assert.equal(players.length, 0, '로컬 대체 후 도착한 서버 음성 미재생');
  });

  await check('C4 제한시간 시점에 canPlay=false(단계 전환·일시정지) → 대체 생략, 늦은 응답도 버림', async () => {
    fresh();
    let valid = true;
    store().sendCoachEvent({ eventType: 'REP_FEEDBACK', feedbackCode: 'HIP_DROP' }, { text: '로컬 문구', timeoutMs: 30, canPlay: () => valid });
    valid = false;
    await sleep(50);
    assert.equal(spoken.length, 0);
    reply(ws, 'REP_FEEDBACK');
    await tick();
    assert.equal(players.length, 0);
  });

  await check('C5 대기 중 stop()(수동·자동 일시정지·운동 시작) → 대체 타이머 해제', async () => {
    fresh();
    store().sendCoachEvent({ eventType: 'REP_FEEDBACK', feedbackCode: 'HIP_DROP' }, { text: '로컬 문구', timeoutMs: 30 });
    store().stop();
    await sleep(50);
    assert.equal(spoken.length, 0);
  });

  await check('C6 대기 중 새 요청(SET_FEEDBACK) → 이전 요청의 대체 취소', async () => {
    fresh();
    store().sendCoachEvent({ eventType: 'REP_FEEDBACK', feedbackCode: 'HIP_DROP' }, { text: '이전 교정', timeoutMs: 30 });
    store().sendCoachEvent({ eventType: 'SET_FEEDBACK', exerciseId: 'squat' });
    await sleep(50);
    assert.equal(spoken.length, 0);
    reply(ws, 'REP_FEEDBACK');
    await tick();
    assert.equal(players.length, 0, '이전 종류 늦은 응답 무시');
  });

  await check('C7 대기 중 연결 해제·재연결 → 대체 타이머 해제', async () => {
    fresh();
    store().sendCoachEvent({ eventType: 'EXERCISE_START', exerciseId: 'squat' }, tip);
    store().disconnectWebSocket();
    await sleep(50);
    assert.equal(spoken.length, 0);
    ws = connect();
    store().sendCoachEvent({ eventType: 'EXERCISE_START', exerciseId: 'squat' }, tip);
    connect();
    await sleep(50);
    assert.equal(spoken.length, 0);
  });

  await check('C8 서버 MP3 실패 → 같은 문구 로컬 Speech(대체 타이머와 중복 없음)', async () => {
    fresh();
    store().sendCoachEvent({ eventType: 'REP_FEEDBACK', feedbackCode: 'HIP_DROP' }, { text: '로컬 문구', timeoutMs: 30 });
    reply(ws, 'REP_FEEDBACK');
    await tick();
    players[0].emit({ error: 'decode failed' });
    await sleep(50);
    assert.deepEqual(spoken.map((s) => s.text), ['REP_FEEDBACK 문구']);
  });

  await check('C9 미연결 → 전송 false(호출부가 즉시 로컬), 대체 타이머 없음', async () => {
    reset();
    store().disconnectWebSocket();
    assert.equal(store().sendCoachEvent({ eventType: 'REP_FEEDBACK', feedbackCode: 'HIP_DROP' }, { text: '로컬 문구', timeoutMs: 10 }), false);
    await sleep(30);
    assert.equal(spoken.length, 0);
  });

  const fallbackCount = count - bugCount;

  // ---------- 8-3 효과음: playLocalMp3 asset 준비 중 상태 변경 ----------
  let assetGate = null;
  const asset = { localUri: null, uri: 'file:///session_start.wav', downloadAsync() { return assetGate.promise.then(() => { this.localUri = this.uri; }); } };
  const serviceSource = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/services/ttsService.ts'), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const serviceDeps = {
    'expo-asset': { Asset: { fromModule: () => asset } },
    'expo-audio': audio,
    '@/stores/useTtsStore': mod.exports,
    '@/services/tokenStorage': { tokenStorage: { getAccessToken: async () => 't' } },
  };
  const serviceMod = { exports: {} };
  new Function('require', 'module', 'exports', '__DEV__', serviceSource)(name => { if (!(name in serviceDeps)) throw Error(name); return serviceDeps[name]; }, serviceMod, serviceMod.exports, false);
  const { playLocalMp3 } = serviceMod.exports;

  await check('S1 효과음 asset 준비 중 canPlay=false(단계 변경·새 음성) → 재생 안 함, 새 음성 유지', async () => {
    reset();
    assetGate = deferred(); asset.localUri = null;
    let valid = true;
    const pending = playLocalMp3(1, '', () => valid);
    store().playSpeech('카메라에 전신이 감지되지 않습니다.', 'BODY_LOST');
    valid = false;
    assetGate.resolve();
    await pending; await tick();
    assert.equal(players.length, 0, '늦게 준비된 효과음 미재생');
    assert.equal(store().currentText, '카메라에 전신이 감지되지 않습니다.', '새 음성을 끊지 않음');
  });

  await check('S2 효과음 canPlay=true → 재생 1회', async () => {
    reset();
    assetGate = deferred(); asset.localUri = null;
    const pending = playLocalMp3(1, '', () => true);
    assetGate.resolve();
    await pending;
    assert.equal(players.length, 1);
    assert.equal(players[0].source.uri, 'file:///session_start.wav');
  });

  await check('S3 세트 시작: 준비 안내가 아직 재생 중이어도 stop() 후 효과음은 정상 재생, 준비 안내의 늦은 onDone·서버 팁은 재시작 안 함', async () => {
    fresh();
    let tipRequested = 0;
    store().playSpeech('다음 운동은 plank입니다.', 'EXERCISE_INTRO', () => { tipRequested += 1; });
    await tick();
    const lead = spoken.at(-1);
    store().sendCoachEvent({ eventType: 'EXERCISE_START', exerciseId: 'plank' }, tip);
    assert.equal(store().isPlaying, true, 'HARNESS: 준비 안내 재생 중');
    // 화면 phase effect와 같은 순서: stop() → playLocalMp3(…, canPlay = !isPlaying 등)
    store().stop();
    assetGate = deferred(); asset.localUri = null;
    const pending = playLocalMp3(1, '', () => !store().isPlaying);
    lead.options.onDone();
    reply(ws, 'EXERCISE_START');
    assetGate.resolve();
    await pending; await sleep(50);
    assert.equal(tipRequested, 0, '중단된 준비 안내 onDone 미호출');
    assert.equal(players.length, 1, '효과음만 재생(늦은 서버 팁·로컬 대체 없음)');
    assert.equal(players[0].source.uri, 'file:///session_start.wav');
    assert.equal(spoken.length, 1);
  });

  const soundCount = count - bugCount - fallbackCount;

  // ---------- 8-8 SET_FEEDBACK 정상 응답 후 순차 안내 (awaitReply) ----------
  const limits = { replyMs: 30, maxMs: 200 };
  const setFeedback = () => store().sendCoachEvent({ eventType: 'SET_FEEDBACK', exerciseId: 'squat', actualReps: 10 });

  await check('D1 제한시간 안 MP3 응답 → 끝까지 재생된 뒤 다음 안내 1회', async () => {
    fresh();
    let next = 0;
    setFeedback();
    store().awaitReply('SET_FEEDBACK', limits, () => { next += 1; });
    assert.equal(next, 0, '응답 대기');
    reply(ws, 'SET_FEEDBACK');
    await tick();
    assert.equal(players.length, 1, 'SET_FEEDBACK 음성 재생(폐기되지 않음)');
    await sleep(40);
    assert.equal(next, 0, '재생 중에는 대기(replyMs 지나도)');
    players[0].emit({ currentTime: 0.5, duration: 1.2, playing: true });
    players[0].emit({ didJustFinish: true, duration: 1.2, currentTime: 1.2 });
    assert.equal(next, 1, '재생 완료 후 다음 안내');
    players[0].emit({ didJustFinish: true, duration: 1.2, currentTime: 1.2 });
    await sleep(200);
    assert.equal(next, 1, '완료 이벤트 중복·한도 타이머로 다시 호출되지 않음');
  });

  await check('D2 텍스트만 응답(Speech) → Speech 완료 후 다음 안내', async () => {
    fresh();
    let next = 0;
    setFeedback();
    store().awaitReply('SET_FEEDBACK', limits, () => { next += 1; });
    ws.onmessage({ data: JSON.stringify({ type: 'SET_FEEDBACK', text: '한 세트를 마쳤습니다.' }) });
    await tick();
    assert.equal(spoken.at(-1).text, '한 세트를 마쳤습니다.');
    assert.equal(next, 0);
    spoken.at(-1).options.onDone();
    assert.equal(next, 1);
  });

  await check('D3 제한시간 안 응답 없음 → 다음 안내 진행, 늦은 SET_FEEDBACK은 폐기(로컬 문구 없음)', async () => {
    fresh();
    let next = 0;
    setFeedback();
    store().awaitReply('SET_FEEDBACK', limits, () => { next += 1; });
    await sleep(15);
    assert.equal(next, 0);
    await sleep(30);
    assert.equal(next, 1, 'replyMs 후 진행');
    assert.equal(spoken.length, 0, '로컬 SET_FEEDBACK 문구 생성 안 함');
    reply(ws, 'SET_FEEDBACK');
    await tick();
    assert.equal(players.length, 0, '늦은 응답 폐기');
  });

  await check('D4 응답 재생 중 준비시간 부족(maxMs) → 다음 안내 진행(끊기는 호출부 stop)', async () => {
    fresh();
    let next = 0;
    setFeedback();
    store().awaitReply('SET_FEEDBACK', { replyMs: 30, maxMs: 60 }, () => { next += 1; store().stop(); });
    reply(ws, 'SET_FEEDBACK');
    await tick();
    players[0].emit({ currentTime: 0.3, duration: 5, playing: true });
    await sleep(40);
    assert.equal(next, 0);
    await sleep(40);
    assert.equal(next, 1);
    assert.deepEqual([players[0].muted, players[0].playing], [true, false], '피드백 중단, 다음 안내와 동시 재생 안 함');
  });

  await check('D5 SET_FEEDBACK MP3 실패 → Speech 폴백 완료 후 다음 안내, Speech도 실패하면 바로 다음 안내', async () => {
    fresh();
    let next = 0;
    setFeedback();
    store().awaitReply('SET_FEEDBACK', limits, () => { next += 1; });
    reply(ws, 'SET_FEEDBACK');
    await tick();
    players[0].emit({ error: 'decode failed' });
    await tick();
    assert.equal(spoken.at(-1).text, 'SET_FEEDBACK 문구');
    assert.equal(next, 0);
    spoken.at(-1).options.onError(new Error('tts failed'));
    assert.equal(next, 1, '로컬 음성 실패도 다음 안내로 진행');
  });

  await check('D6 대기 중 stop()(일시정지·화면 이탈·운동 시작) → 대기 취소, 다음 안내 미호출, 늦은 응답 폐기', async () => {
    fresh();
    let next = 0;
    setFeedback();
    store().awaitReply('SET_FEEDBACK', limits, () => { next += 1; });
    store().stop();
    reply(ws, 'SET_FEEDBACK');
    await sleep(250);
    assert.equal(next, 0);
    assert.equal(players.length, 0);
  });

  await check('D7 응답 재생 중 stop() → 다음 안내 미호출(이후 완료 이벤트도 무시)', async () => {
    fresh();
    let next = 0;
    setFeedback();
    store().awaitReply('SET_FEEDBACK', limits, () => { next += 1; });
    reply(ws, 'SET_FEEDBACK');
    await tick();
    store().stop();
    players[0].emit({ didJustFinish: true, duration: 1, currentTime: 1 });
    await sleep(250);
    assert.equal(next, 0);
  });

  await check('D8 기다릴 응답 없음(미연결·다른 요청 대기)·maxMs ≤ 0 → 바로 다음 안내', async () => {
    fresh();
    let next = 0;
    store().awaitReply('SET_FEEDBACK', limits, () => { next += 1; });
    assert.equal(next, 1, '대기 중인 SET_FEEDBACK 없음');
    setFeedback();
    store().awaitReply('SET_FEEDBACK', { replyMs: 30, maxMs: 0 }, () => { next += 1; });
    assert.equal(next, 2, '준비시간 부족 → 기다리지 않음');
    store().sendCoachEvent({ eventType: 'REP_FEEDBACK', feedbackCode: 'HIP_DROP' });
    store().awaitReply('SET_FEEDBACK', limits, () => { next += 1; });
    assert.equal(next, 3);
  });

  await check('D9 대기 중 연결 끊김 → replyMs에 다음 안내(maxMs까지 끌지 않음)', async () => {
    fresh();
    let next = 0;
    setFeedback();
    store().awaitReply('SET_FEEDBACK', { replyMs: 30, maxMs: 1000 }, () => { next += 1; });
    store().disconnectWebSocket();
    await sleep(50);
    assert.equal(next, 1);
  });

  await check('D10 다른 종류 응답은 현재 요청의 대기·무응답 대체를 취소하지 않음', async () => {
    fresh();
    let next = 0;
    store().sendCoachEvent({ eventType: 'EXERCISE_START', exerciseId: 'squat' }, tip);
    reply(ws, 'REP_FEEDBACK');
    await sleep(50);
    assert.deepEqual(spoken.map((s) => s.text), [tip.text], 'EXERCISE_START 무응답 대체는 그대로');
    fresh();
    setFeedback();
    store().awaitReply('SET_FEEDBACK', limits, () => { next += 1; });
    reply(ws, 'EXERCISE_START');
    await tick();
    assert.equal(players.length, 0);
    assert.equal(next, 0, '다른 응답으로 대기가 끝나지 않음');
    await sleep(40);
    assert.equal(next, 1);
  });

  await check('D11 같은 종목 세트 종료(대기 없음): SET_FEEDBACK 응답은 기존대로 재생', async () => {
    fresh();
    setFeedback();
    reply(ws, 'SET_FEEDBACK');
    await tick();
    assert.equal(players.length, 1);
  });

  await check('D12 playAudio onDone: 완료 1회, 중단(새 재생·오디오 준비 중 stop) 시 미호출', async () => {
    reset();
    let doneCount = 0;
    await store().playAudio({ uri: 'h1.mp3' }, '문구', 'X', () => { doneCount += 1; });
    players[0].emit({ didJustFinish: true, duration: 1, currentTime: 1 });
    players[0].emit({ didJustFinish: true, duration: 1, currentTime: 1 });
    assert.equal(doneCount, 1);
    await store().playAudio({ uri: 'h2.mp3' }, '문구', 'X', () => { doneCount += 1; });
    await store().playAudio({ uri: 'h3.mp3' }, '다른 문구', 'Y');
    players[1].emit({ didJustFinish: true, duration: 1, currentTime: 1 });
    assert.equal(doneCount, 1, '교체된 MP3의 완료 미호출');
    modeGate = deferred();
    const pending = store().playAudio({ uri: 'h4.mp3' }, '문구', 'X', () => { doneCount += 1; });
    store().stop();
    modeGate.resolve(); modeGate = null;
    await pending;
    assert.equal(doneCount, 1, '오디오 준비 중 중단 → 미호출');
  });

  await check('D13 다른 재생에 밀려 끝난 SET_FEEDBACK 응답은 기다리지 않음(바로 다음 안내)', async () => {
    fresh();
    let next = 0;
    setFeedback();
    ws.onmessage({ data: JSON.stringify({ type: 'SET_FEEDBACK', text: '한 세트를 마쳤습니다.' }) });
    await tick();
    store().playSpeech('다른 음성', 'X');
    await tick();
    spoken.at(-1).options.onDone();
    store().awaitReply('SET_FEEDBACK', { replyMs: 30, maxMs: 5000 }, () => { next += 1; });
    assert.equal(next, 1);
  });

  console.log(`tts store tests passed (8-1 BUG-01: ${bugCount}, fallback: ${fallbackCount}, start sound: ${soundCount}, set feedback: ${count - bugCount - fallbackCount - soundCount})`);
})().catch((error) => { console.error(error); process.exit(1); });
