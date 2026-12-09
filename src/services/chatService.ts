import { fetch as streamingFetch } from 'expo/fetch';
import { tokenStorage } from '@/services/tokenStorage';
import { refreshAccessToken } from '@/services/api';
import { useAuthStore } from '@/stores/useAuthStore';
import { createChatStreamParser } from './chatStream';
import type { ChatHistory, ChatResponse, ChatSession, ChatSessionList, ChatStreamEvent, ChatUsage } from '@/types/chat';

// Consolidated under the main API Gateway (EXPO_PUBLIC_API_URL/api/v1/chat).
// EXPO_PUBLIC_COACH_API_URL remains optional for local QA overrides only.
const BASE_URL = (process.env.EXPO_PUBLIC_COACH_API_URL?.trim() || process.env.EXPO_PUBLIC_API_URL?.trim() || '').replace(/\/+$/, '');
export const isCoachConfigured = Boolean(BASE_URL);
export const CHAT_MESSAGE_LIMIT = 2000;
export const isLocalCoachQA = () => process.env.EXPO_PUBLIC_COACH_LOCAL_QA === 'true' && useAuthStore.getState().user?.id === 'dev-user';
const ERROR_MESSAGES: Record<string, string> = {
  unsupported_question: '지금은 내일 루틴 추천, 운동 개선점, 주간 운동 계획에 대해 물어볼 수 있어요.',
  unsupported_stream_question: '지금은 내일 루틴 추천, 운동 개선점, 주간 운동 계획에 대해 물어볼 수 있어요.',
  weekly_usage_limit_exceeded: '이번 주 이용 횟수를 모두 사용했어요. 다음 초기화 후 다시 물어봐 주세요.',
  request_in_progress: '이전 요청을 처리하고 있어요. 잠시 후 다시 확인해 주세요.',
  idempotency_conflict: '요청 정보가 달라졌어요. 새 대화에서 질문해 주세요.',
  authentication_failed: '로그인 정보를 확인하지 못했어요. 다시 로그인해 주세요.',
  session_not_found: '대화가 만료되었어요. 새 대화를 시작해 주세요.',
};
export class ChatError extends Error {
  constructor(readonly status: number, message: string, readonly code = '', readonly retryable = true) {
    super(message); this.name = 'ChatError';
  }
}
export function chatResponseError(code = 'internal_error', status = 502, retryable?: boolean) {
  return new ChatError(status, ERROR_MESSAGES[code] ?? '답변을 불러오지 못했어요. 잠시 후 다시 확인해 주세요.', code,
    retryable ?? !['unsupported_question', 'unsupported_stream_question', 'weekly_usage_limit_exceeded', 'idempotency_conflict', 'authentication_failed', 'session_not_found'].includes(code));
}
async function httpError(response: { status: number; json: () => Promise<unknown> }) {
  const body = await response.json().catch(() => null) as { detail?: { code?: string; retryable?: boolean } } | null;
  const detail = body?.detail;
  if (detail && typeof detail === 'object' && detail.code) return chatResponseError(detail.code, response.status, detail.retryable);
  const messages: Record<number, string> = {
    401: '로그인이 필요해요. 다시 로그인해 주세요.',
    403: '현재 로피를 사용할 수 없어요. 서비스 연결 설정을 확인 중이에요.',
    404: '대화를 찾지 못했어요. 새 대화를 시작해 주세요.',
    409: '이전 요청을 처리하고 있어요. 잠시 후 다시 확인해 주세요.',
    422: '질문은 1자 이상 2,000자 이하로 입력해 주세요.',
    429: ERROR_MESSAGES.weekly_usage_limit_exceeded,
  };
  return new ChatError(response.status, messages[response.status] ?? '서버에 일시적인 문제가 있어요. 잠시 후 다시 시도해 주세요.', '', ![401, 403, 404, 422, 429].includes(response.status));
}
async function request<T>(path: string, method: string, signal?: AbortSignal, body?: unknown, key?: string, onEvent?: (event: ChatStreamEvent) => void): Promise<T> {
  if (!BASE_URL) throw new ChatError(0, '로피 연결을 준비하고 있어요. 잠시 후 다시 이용해 주세요.');
  const owner = useAuthStore.getState().user?.id;
  const qa = isLocalCoachQA();
  const url = new URL(BASE_URL);
  if (url.username || url.password || url.search || url.hash || (url.protocol !== 'https:' && !(qa && url.protocol === 'http:'))) {
    throw new ChatError(0, '로피 연결 주소를 확인해 주세요.', 'invalid_origin', false);
  }
  const controller = new AbortController();
  const abort = () => controller.abort();
  const checkOwner = () => {
    if (controller.signal.aborted || useAuthStore.getState().user?.id !== owner) throw new Error('Chat request cancelled');
  };
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) abort();
  const unsubscribe = useAuthStore.subscribe(state => { if (state.user?.id !== owner) abort(); });
  const timer = setTimeout(abort, 90000);
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    let token = qa ? null : await tokenStorage.getAccessToken();
    checkOwner();
    if (!qa && !token) throw chatResponseError('authentication_failed', 401);
    const send = () => streamingFetch(`${BASE_URL}/api/v1/chat${path}`, {
      method, signal: controller.signal, redirect: 'error',
      headers: {
        'Content-Type': 'application/json', Accept: onEvent ? 'text/event-stream' : 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(key ? { 'Idempotency-Key': key } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    let response = await send();
    if (response.status === 401 && !qa) {
      await response.body?.cancel();
      checkOwner();
      token = await refreshAccessToken();
      checkOwner();
      if (!token) throw chatResponseError('authentication_failed', 401);
      response = await send();
    }
    checkOwner();
    if (!response.ok) throw await httpError(response);
    if (response.status === 204) return undefined as T;
    if (!onEvent) return await response.json() as T;
    if (!response.headers.get('content-type')?.includes('text/event-stream') || !response.body) throw new ChatError(502, '답변 스트림을 확인하지 못했어요. 다시 시도해 주세요.');
    let result: ChatResponse | undefined;
    const parse = createChatStreamParser(event => {
      if (result) return;
      if (event.event === 'error') throw chatResponseError(event.data.code, 502, event.data.retryable);
      if (event.event === 'done') {
        if (!event.data.success) throw chatResponseError(event.data.error ?? undefined);
        result = event.data;
      }
      onEvent(event);
    });
    const decoder = new TextDecoder();
    reader = response.body.getReader();
    while (!result) {
      const chunk = await reader.read();
      checkOwner();
      if (chunk.done) { parse(decoder.decode()); break; }
      parse(decoder.decode(chunk.value, { stream: true }));
    }
    if (!result) throw new ChatError(502, '답변 전송이 중단됐어요. 다시 확인해 주세요.', 'partial_stream_failed');
    return result as T;
  } catch (error) {
    if (error instanceof ChatError) throw error;
    if (signal?.aborted || useAuthStore.getState().user?.id !== owner) throw error;
    throw new ChatError(0, controller.signal.aborted ? '응답이 늦어지고 있어요. 다시 확인해 주세요.' : '서버에 연결하지 못했어요. 다시 시도해 주세요.');
  } finally {
    await reader?.cancel().catch(() => {});
    reader?.releaseLock();
    clearTimeout(timer); signal?.removeEventListener('abort', abort); unsubscribe();
  }
}
export const createChatSession = (signal?: AbortSignal) => request<ChatSession>('/sessions', 'POST', signal);
export const listChatSessions = (offset = 0, signal?: AbortSignal) => request<ChatSessionList>(`/sessions?limit=100&offset=${offset}`, 'GET', signal);
export const getChatUsage = (signal?: AbortSignal) => request<ChatUsage>('/usage', 'GET', signal);
export async function getChatHistory(id: string, signal?: AbortSignal): Promise<ChatHistory> {
  let history = await request<ChatHistory>(`/sessions/${encodeURIComponent(id)}?limit=200&offset=0`, 'GET', signal);
  const messages = [...history.messages];
  while (messages.length < history.message_count) {
    const next = await request<ChatHistory>(`/sessions/${encodeURIComponent(id)}?limit=200&offset=${messages.length}`, 'GET', signal);
    if (!next.messages.length) break;
    messages.push(...next.messages);
  }
  return { ...history, messages };
}
export const deleteChatSession = (id: string, signal?: AbortSignal) => request<void>(`/sessions/${encodeURIComponent(id)}`, 'DELETE', signal);
export function sendChat(message: string, sessionId: string, key: string, signal?: AbortSignal, onEvent?: (event: ChatStreamEvent) => void) {
  const trimmed = message.trim();
  if (!trimmed || Array.from(trimmed).length > CHAT_MESSAGE_LIMIT) return Promise.reject(new ChatError(422, '질문은 1자 이상 2,000자 이하로 입력해 주세요.', '', false));
  return request<ChatResponse>(onEvent ? '/stream' : '', 'POST', signal, { message: trimmed, session_id: sessionId }, key, onEvent);
}
