const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { create } = require('zustand');
const { randomUUID } = require('node:crypto');
function load(file, dependencies = {}) {
  const code = ts.transpileModule(fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  const module = { exports: {} };
  new Function('require', 'module', 'exports', code)(name => {
    if (name in dependencies) return dependencies[name];
    throw Error(`Unexpected dependency: ${name}`);
  }, module, module.exports);
  return module.exports;
}
const tick = () => new Promise(resolve => setImmediate(resolve));
const now = () => new Date().toISOString();
const session = { session_id: 'one', created_at: now(), updated_at: now(), message_count: 0, title: '내일 운동' };
const usage = { limit: 5, used: 1, reserved: 0, remaining: 4, week_start: '2026-12-07', starts_at: now(), resets_at: '2026-12-14T00:00:00+09:00', mock_mode: true };
const card = { routine_id: 'routine-one', name: '상체 루틴', category: '상체', exercises: ['푸시업'], exercise_count: 1, estimated_minutes: null, estimated_kcal: null, is_mock: true };
const answer = { session_id: 'one', answer: '한글 답변 💪', success: true, error: null, recommended_routines: [card], response_type: 'routine_recommendation' };
const frame = (event, data) => `event: ${event}\r\ndata: ${JSON.stringify(data)}\r\n\r\n`;
function streamResponse(text) {
  const bytes = new TextEncoder().encode(text);
  // Deliberately split every UTF-8 codepoint, CRLF and SSE delimiter.
  return new Response(new ReadableStream({ start(c) { for (const b of bytes) c.enqueue(Uint8Array.of(b)); c.close(); } }), { headers: { 'Content-Type': 'text/event-stream' } });
}
async function main() {
  process.env.EXPO_PUBLIC_COACH_API_URL = 'https://coach.test/';
  const auth = create(() => ({ user: { id: 'account-a' } }));
  const parser = load('src/services/chatStream.ts');
  let fetchImpl, refreshCount = 0;
  const calls = [];
  const dependencies = {
    'expo/fetch': { fetch: async (url, init) => { calls.push({ url, init }); return fetchImpl(url, init); } },
    '@/services/tokenStorage': { tokenStorage: { getAccessToken: async () => 'existing-access-token' } },
    '@/services/api': { refreshAccessToken: async () => { refreshCount++; return 'renewed-access-token'; } },
    '@/stores/useAuthStore': { useAuthStore: auth }, './chatStream': parser,
  };
  // Verify fallback to EXPO_PUBLIC_API_URL when EXPO_PUBLIC_COACH_API_URL is unset.
  delete process.env.EXPO_PUBLIC_COACH_API_URL;
  process.env.EXPO_PUBLIC_API_URL = 'https://api.barofit.cloud/';
  const consolidated = load('src/services/chatService.ts', dependencies);
  assert.equal(consolidated.isCoachConfigured, true);
  fetchImpl = async () => new Response(JSON.stringify(usage));
  await consolidated.getChatUsage();
  assert.equal(calls.pop().url, 'https://api.barofit.cloud/api/v1/chat/usage');

  process.env.EXPO_PUBLIC_COACH_API_URL = 'https://coach.test/';
  const service = load('src/services/chatService.ts', dependencies);
  fetchImpl = async () => new Response(JSON.stringify(answer));
  await service.sendChat(' 질문 ', 'one', 'logical-request-0001');
  assert.equal(calls[0].url, 'https://coach.test/api/v1/chat');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer existing-access-token');
  assert.equal(calls[0].init.headers['Idempotency-Key'], 'logical-request-0001');
  assert.equal(calls[0].init.redirect, 'error');
  assert.deepEqual(JSON.parse(calls[0].init.body), { message: '질문', session_id: 'one' });
  await assert.rejects(service.sendChat(' ', 'one', 'key'), e => e.status === 422);
  await assert.rejects(service.sendChat('가'.repeat(2001), 'one', 'key'), e => e.status === 422);
  assert.equal(calls.length, 1);

  fetchImpl = async () => refreshCount ? new Response(JSON.stringify(answer)) : new Response('{}', { status: 401 });
  await service.sendChat('질문', 'one', 'logical-request-0001');
  assert.equal(refreshCount, 1);
  assert.equal(calls.at(-1).init.headers.Authorization, 'Bearer renewed-access-token');
  assert.equal(calls.at(-1).init.body, calls.at(-2).init.body);
  assert.equal(calls.at(-1).init.headers['Idempotency-Key'], calls.at(-2).init.headers['Idempotency-Key']);

  const events = [];
  fetchImpl = async () => streamResponse(':keepalive\r\n\r\n' + frame('start', { session_id: 'one' }) + frame('status', { stage: 'generating' }) + frame('delta', { text: '한글 답변 💪' }) + frame('routine_cards', { recommended_routines: [card] }) + frame('done', answer));
  assert.deepEqual(await service.sendChat('질문', 'one', 'logical-request-0001', undefined, e => events.push(e)), answer);
  assert.deepEqual(events.map(e => e.event), ['start', 'status', 'delta', 'routine_cards', 'done']);
  assert.equal(events[2].data.text, answer.answer);
  fetchImpl = async () => streamResponse(frame('delta', { text: '일부' }));
  await assert.rejects(service.sendChat('질문', 'one', 'key', undefined, () => {}), e => e.code === 'partial_stream_failed');
  fetchImpl = async () => streamResponse(frame('error', { code: 'unsupported_question', retryable: false }));
  await assert.rejects(service.sendChat('질문', 'one', 'key', undefined, () => {}), e => !e.retryable && e.code === 'unsupported_question');
  fetchImpl = async () => new Response(JSON.stringify({ detail: { code: 'weekly_usage_limit_exceeded', retryable: false } }), { status: 429 });
  await assert.rejects(service.sendChat('질문', 'one', 'key'), e => e.status === 429 && !e.retryable);
  fetchImpl = async () => new Response(null, { status: 204 });
  assert.equal(await service.deleteChatSession('one'), undefined);

  fetchImpl = async url => new Response(JSON.stringify({ ...session, message_count: 201, messages: Array.from({ length: url.endsWith('offset=0') ? 200 : 1 }, () => ({ role: 'assistant', content: '이력', created_at: now(), recommended_routines: [card] })) }));
  assert.equal((await service.getChatHistory('one')).messages.length, 201);
  assert.ok(calls.at(-1).url.endsWith('offset=200'));

  process.env.EXPO_PUBLIC_COACH_API_URL = 'http://127.0.0.1:8016';
  const local = load('src/services/chatService.ts', dependencies);
  await assert.rejects(local.getChatUsage(), e => e.code === 'invalid_origin');
  process.env.EXPO_PUBLIC_COACH_LOCAL_QA = 'true';
  auth.setState({ user: { id: 'dev-user' } });
  fetchImpl = async () => new Response(JSON.stringify(usage));
  await local.getChatUsage();
  assert.equal(calls.at(-1).init.headers.Authorization, undefined, 'QA never receives real JWT');
  auth.setState({ user: { id: 'account-a' } });

  let reply = async () => answer;
  const requests = [];
  const api = {
    ChatError: service.ChatError, chatResponseError: service.chatResponseError,
    createChatSession: async () => session,
    listChatSessions: async () => ({ items: [], total: 0, offset: 0, limit: 100 }),
    getChatUsage: async () => usage,
    sendChat: async (...args) => { requests.push(args); return reply(...args); },
    getChatHistory: async () => ({ ...session, messages: [{ role: 'assistant', content: answer.answer, created_at: now(), recommended_routines: [card] }] }),
    deleteChatSession: async () => {},
  };
  const { useChatStore: store } = load('src/stores/useChatStore.ts', {
    zustand: { create }, 'expo-crypto': { randomUUID }, '@/stores/useAuthStore': { useAuthStore: auth }, '@/services/chatService': api,
  });
  await store.getState().hydrate();
  assert.equal(store.getState().usage.remaining, 4);
  let resolveReply;
  reply = async (...args) => { args[4]({ event: 'delta', data: { text: '부분 답변' } }); return new Promise(resolve => { resolveReply = resolve; }); };
  const pending = store.getState().send('내일 운동');
  await tick();
  assert.equal(store.getState().partialAnswer, '부분 답변');
  await store.getState().send('중복');
  assert.equal(requests.length, 1);
  resolveReply(answer); await pending;
  assert.equal(store.getState().messages.length, 2);
  assert.equal(store.getState().partialAnswer, '');
  assert.deepEqual(store.getState().messages[1].recommended_routines, [card]);

  reply = async (...args) => { args[4]({ event: 'delta', data: { text: '미완료' } }); throw new service.ChatError(0, 'timeout'); };
  await store.getState().send('다음 질문');
  assert.equal(store.getState().partialAnswer, '');
  const failed = requests.at(-1);
  reply = async () => answer;
  await store.getState().retry();
  assert.deepEqual(requests.at(-1).slice(0, 3), failed.slice(0, 3), 'retry reuses original key and body');
  assert.equal(store.getState().messages.length, 4, 'no duplicate user or assistant text');
  assert.equal(store.getState().failedRequest, null);
  assert.notEqual(requests[0][2], failed[2], 'new question uses a new key');
  reply = async () => ({ ...answer, success: false, error: 'unsupported_question' });
  await store.getState().send('지원 안됨');
  assert.equal(store.getState().errorRetryable, false);
  const count = requests.length; await store.getState().retry(); assert.equal(requests.length, count);

  store.getState().newConversation();
  reply = async () => new Promise(resolve => { resolveReply = resolve; });
  const stale = store.getState().send('로그아웃'); await tick();
  auth.setState({ user: { id: 'account-b' } });
  resolveReply(answer); await stale;
  assert.equal(store.getState().messages.length, 0);
  assert.equal(store.getState().usage, null);
  assert.equal(store.getState().failedRequest, null);
  await store.getState().hydrate();
  await store.getState().open('one');
  assert.deepEqual(store.getState().messages[0].recommended_routines, [card]);
  await store.getState().remove('one');
  assert.equal(store.getState().sessionId, null);

  if (process.env.CHAT_TEST_URL) {
    process.env.EXPO_PUBLIC_COACH_API_URL = process.env.CHAT_TEST_URL;
    auth.setState({ user: { id: 'dev-user' } });
    fetchImpl = (url, init) => fetch(url, init);
    const live = load('src/services/chatService.ts', dependencies);
    const created = await live.createChatSession();
    const key = randomUUID();
    const before = await live.getChatUsage();
    const result = await live.sendChat('내일 운동 루틴 추천해줘', created.session_id, key, undefined, () => {});
    assert.equal(result.success, true);
    const replay = await live.sendChat('내일 운동 루틴 추천해줘', created.session_id, key);
    assert.equal(replay.answer, result.answer);
    const after = await live.getChatUsage();
    assert.equal(after.used, before.used + 1, 'SSE -> REST replay charges once');
    assert.equal((await live.getChatHistory(created.session_id)).messages.length, 2);
    assert.ok((await live.listChatSessions()).items.some(x => x.session_id === created.session_id));
    await live.deleteChatSession(created.session_id);
    assert.equal((await live.getChatUsage()).used, after.used, 'delete does not refund usage');
    await assert.rejects(live.getChatHistory(created.session_id), e => e.status === 404);
    console.log('PASS actual coach: SSE, REST replay, single quota charge, list, history/cards, delete');
  }
  console.log('PASS chat: JWT/refresh, QA isolation, SSE byte splits/errors, pagination, cards, quota, stable retry keys, duplicate guard and account isolation');
}
main().catch(e => { console.error(e); process.exitCode = 1; });
