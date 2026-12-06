const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('../node_modules/typescript');
const { create } = require('zustand');

function load(file, dependencies = {}) {
  const source = fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  const module = { exports: {} };
  new Function('require', 'module', 'exports', code)(name => {
    if (name in dependencies) return dependencies[name];
    throw Error(`Unexpected dependency: ${name}`);
  }, module, module.exports);
  return module.exports;
}
const tick = () => new Promise(resolve => setImmediate(resolve));
const now = () => new Date().toISOString();

async function main() {
  process.env.EXPO_PUBLIC_COACH_API_URL = 'http://coach.test/';
  const service = load('src/services/chatService.ts');
  const originalFetch = global.fetch;
  const calls = [];
  global.fetch = async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 200, json: async () => ({ session_id: 'one', answer: '답변', success: true }) };
  };
  await service.sendChat(' 질문 ', 'one');
  assert.equal(calls[0].url, 'http://coach.test/api/v1/chat');
  assert.deepEqual(JSON.parse(calls[0].init.body), { message: '질문', session_id: 'one' });
  assert.equal(calls[0].init.headers.Authorization, undefined, 'coach must not receive production JWT');
  await assert.rejects(service.sendChat(' ', 'one'), error => error.status === 422);
  await assert.rejects(service.sendChat('가'.repeat(2001), 'one'), error => error.status === 422);
  assert.equal(calls.length, 1, 'invalid messages never reach the server');
  global.fetch = async () => ({ ok: false, status: 404 });
  await assert.rejects(service.getChatHistory('one'), error => error.status === 404);
  global.fetch = async () => ({ ok: true, status: 204 });
  assert.equal(await service.deleteChatSession('one'), undefined);
  global.fetch = originalFetch;

  const disk = new Map();
  const storage = load('src/services/chatHistoryStorage.ts', {
    '@react-native-async-storage/async-storage': { getItem: async key => disk.get(key), setItem: async (key, value) => { disk.set(key, value); } },
  });
  const entry = { session_id: 'one', title: '내일 운동', created_at: now(), updated_at: now(), message_count: 2 };
  await storage.writeChatIndex('account-a', [entry]);
  assert.equal((await storage.readChatIndex('account-a')).length, 1);
  assert.deepEqual(await storage.readChatIndex('account-b'), [], 'local index must be account-scoped');
  await Promise.all([storage.writeChatIndex('account-a', [entry]), storage.writeChatIndex('account-a', [])]);
  assert.deepEqual(await storage.readChatIndex('account-a'), [], 'latest delete wins queued writes');

  const auth = create(() => ({ user: { id: 'account-a' } }));
  let reply, history, sendCount = 0;
  const api = {
    ChatError: service.ChatError,
    createChatSession: async () => ({ ...entry, message_count: 0 }),
    sendChat: async () => { sendCount++; return await reply(); },
    getChatHistory: async () => await history(),
    deleteChatSession: async () => {},
  };
  const { useChatStore: store } = load('src/stores/useChatStore.ts', {
    zustand: { create }, '@/stores/useAuthStore': { useAuthStore: auth },
    '@/services/chatService': api, '@/services/chatHistoryStorage': storage,
  });
  await store.getState().hydrate();
  let resolveReply;
  reply = () => new Promise(resolve => { resolveReply = resolve; });
  const first = store.getState().send('내일 운동');
  await tick();
  await store.getState().send('중복 전송');
  assert.equal(sendCount, 1);
  resolveReply({ session_id: 'one', answer: '상체 운동', success: true });
  await first;
  assert.equal(store.getState().messages.length, 2);
  assert.equal(store.getState().pending, false);

  reply = async () => ({ session_id: 'one', answer: '', success: false });
  await store.getState().send('실패 질문');
  assert.ok(store.getState().error, 'HTTP 200 success:false must show an error');
  assert.equal(store.getState().messages.at(-1).role, 'user');
  history = async () => { throw new service.ChatError(0, '오프라인'); };
  await store.getState().retry();
  assert.equal(store.getState().failedQuestion, '실패 질문', 'failed history refresh must preserve retry question');
  const committed = [...store.getState().messages, { role: 'assistant', content: '완료', created_at: now() }];
  history = async () => ({ ...entry, messages: committed });
  const beforeRetry = sendCount;
  await store.getState().retry();
  assert.equal(sendCount, beforeRetry, 'a timed-out turn already committed on server must not be resent');
  assert.equal(store.getState().messages.at(-1).content, '완료');

  history = async () => { throw new service.ChatError(404, '만료'); };
  await store.getState().open('one');
  assert.equal(store.getState().expired, true);
  await store.getState().send('만료된 세션');
  assert.equal(sendCount, beforeRetry);
  api.deleteChatSession = async () => { throw new service.ChatError(404, '만료'); };
  await store.getState().remove('one');
  assert.deepEqual(store.getState().sessions, [], 'expired sessions can be removed locally');

  store.getState().newConversation();
  reply = () => new Promise(resolve => { resolveReply = resolve; });
  const stale = store.getState().send('이전 계정의 질문');
  await tick();
  auth.setState({ user: { id: 'account-b' } });
  resolveReply({ session_id: 'one', answer: '이전 계정의 응답', success: true });
  await stale;
  await store.getState().hydrate();
  assert.deepEqual(store.getState().messages, []);
  assert.deepEqual(store.getState().sessions, [], 'late response cannot leak into the next account');
  console.log('PASS chat: API contract, validation, account isolation, serialized storage, duplicate send, semantic error, retry reconciliation, expiry, delete, late response');

  if (process.env.CHAT_TEST_URL) {
    process.env.EXPO_PUBLIC_COACH_API_URL = process.env.CHAT_TEST_URL;
    const live = load('src/services/chatService.ts');
    const session = await live.createChatSession();
    try {
      for (const question of ['내일 운동 루틴 추천해줘', '내가 어려워하는 운동 개선점 알려줘', '이번 주 운동 계획 어떻게 해볼까?']) {
        const response = await live.sendChat(question, session.session_id);
        assert.equal(response.success, true);
        assert.equal(response.session_id, session.session_id);
        assert.ok(response.answer.length > 0);
      }
      const result = await live.getChatHistory(session.session_id);
      assert.equal(result.messages.length, 6);
      assert.equal(result.message_count, 6);
    } finally { await live.deleteChatSession(session.session_id); }
    await assert.rejects(live.getChatHistory(session.session_id), error => error.status === 404);
    console.log('PASS live coach: session creation, three coaching questions in one session, history, deletion, 404');
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
