// useTtsStore 재생 제어: 늦은/무효 서버 응답 차단, 연결 해제 정리, playSpeech onDone
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('../node_modules/typescript');

const players = [];
const spoken = [];
const speech = {
  speak: (text, options) => spoken.push({ text, options }),
  stop: () => Promise.resolve(),
};
const audio = {
  createAudioPlayer: (source) => {
    const player = { source, play() {}, pause() {}, remove() {}, addListener() {} };
    players.push(player);
    return player;
  },
  setAudioModeAsync: () => Promise.resolve(),
  setIsAudioActiveAsync: () => Promise.resolve(),
};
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

  console.log('tts store tests passed');
})().catch((error) => { console.error(error); process.exit(1); });
