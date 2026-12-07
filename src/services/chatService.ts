import type { ChatHistory, ChatResponse, ChatSession } from '@/types/chat';

// The coach is a separate, currently unauthenticated local mock service.
// Never forward the production API token or fall back to its base URL.
const BASE_URL = (process.env.EXPO_PUBLIC_COACH_API_URL ?? '').trim().replace(/\/+$/, '');
export const isCoachConfigured = Boolean(BASE_URL);
export const CHAT_MESSAGE_LIMIT = 2000;

export class ChatError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = 'ChatError';
  }
}

async function request<T>(path: string, method: string, signal?: AbortSignal, body?: unknown): Promise<T> {
  if (!BASE_URL) throw new ChatError(0, '로피 연결을 준비하고 있어요. 잠시 후 다시 이용해 주세요.');
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) controller.abort();
  const timer = setTimeout(abort, 60000);
  try {
    const response = await fetch(`${BASE_URL}/api/v1/chat${path}`, {
      method, signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!response.ok) {
      const messages: Record<number, string> = {
        403: '지금은 로피를 이용할 수 없어요. 잠시 후 다시 시도해 주세요.',
        404: '대화가 만료되었어요. 새 대화를 시작해 주세요.',
        409: '로피가 아직 답변을 만들고 있어요. 잠시 후 다시 시도해 주세요.',
        422: '질문은 1자 이상 2,000자 이하로 입력해 주세요.',
        503: '지금은 대화가 많아요. 잠시 후 다시 시도해 주세요.',
      };
      throw new ChatError(response.status, messages[response.status] ?? '답변을 불러오지 못했어요. 다시 시도해 주세요.');
    }
    if (response.status === 204) return undefined as T;
    return await response.json() as T;
  } catch (error) {
    if (error instanceof ChatError) throw error;
    if (signal?.aborted) throw error;
    throw new ChatError(0, controller.signal.aborted
      ? '응답이 늦어지고 있어요. 대화를 다시 확인해 주세요.'
      : '서버에 연결하지 못했어요. 연결 상태를 확인하고 다시 시도해 주세요.');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

export const createChatSession = (signal?: AbortSignal) => request<ChatSession>('/sessions', 'POST', signal);
export const getChatHistory = (id: string, signal?: AbortSignal) => request<ChatHistory>(`/sessions/${encodeURIComponent(id)}`, 'GET', signal);
export const deleteChatSession = (id: string, signal?: AbortSignal) => request<void>(`/sessions/${encodeURIComponent(id)}`, 'DELETE', signal);
export function sendChat(message: string, sessionId: string, signal?: AbortSignal) {
  const trimmed = message.trim();
  if (!trimmed || Array.from(trimmed).length > CHAT_MESSAGE_LIMIT) {
    return Promise.reject(new ChatError(422, '질문은 1자 이상 2,000자 이하로 입력해 주세요.'));
  }
  return request<ChatResponse>('', 'POST', signal, { message: trimmed, session_id: sessionId });
}
