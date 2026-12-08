import { create } from 'zustand';
import { randomUUID } from 'expo-crypto';
import { useAuthStore } from '@/stores/useAuthStore';
import { ChatError, chatResponseError, createChatSession, deleteChatSession, getChatHistory, getChatUsage, listChatSessions, sendChat } from '@/services/chatService';
import type { ChatIndexEntry, ChatMessage, ChatUsage } from '@/types/chat';

type PendingRequest = { question: string; key: string; sessionId: string | null; previous: ChatMessage[]; sentAt: string };
interface ChatState {
  owner: string | null;
  sessions: ChatIndexEntry[];
  sessionTotal: number;
  sessionId: string | null;
  messages: ChatMessage[];
  pending: boolean;
  loadingIndex: boolean;
  indexReady: boolean;
  error: string | null;
  errorRetryable: boolean;
  expired: boolean;
  failedQuestion: string | null;
  failedRequest: PendingRequest | null;
  storageError: string | null;
  usage: ChatUsage | null;
  usageError: string | null;
  usageLoading: boolean;
  partialAnswer: string;
  statusText: string | null;
  hydrate: () => Promise<void>;
  refreshUsage: () => Promise<void>;
  loadMoreSessions: () => Promise<void>;
  newConversation: () => void;
  send: (question: string) => Promise<void>;
  open: (id: string) => Promise<boolean>;
  remove: (id: string) => Promise<void>;
  retry: () => Promise<void>;
}
let generation = 0;
let accountGeneration = 0;
let usageGeneration = 0;
let operation: AbortController | null = null;
const empty = {
  owner: null, sessions: [], sessionTotal: 0, sessionId: null, messages: [], pending: false,
  loadingIndex: false, indexReady: false, error: null, errorRetryable: true, expired: false,
  failedQuestion: null, failedRequest: null, storageError: null,
  usage: null, usageError: null, usageLoading: false, partialAnswer: '', statusText: null,
};
const messageFor = (error: unknown) => error instanceof ChatError ? error.message : '대화를 불러오지 못했어요. 다시 시도해 주세요.';

export const useChatStore = create<ChatState>((set, get) => {
  const current = (version: number, owner: string) => generation === version && useAuthStore.getState().user?.id === owner;
  async function loadIndex(more = false) {
    const owner = useAuthStore.getState().user?.id;
    if (!owner || get().loadingIndex || get().pending) return;
    const version = accountGeneration;
    const valid = () => version === accountGeneration && useAuthStore.getState().user?.id === owner;
    const offset = more ? get().sessions.length : 0;
    set({ owner, loadingIndex: true, storageError: null });
    try {
      const result = await listChatSessions(offset);
      if (valid()) {
        const entries = more ? [...get().sessions, ...result.items] : result.items;
        const sessions = [...new Map(entries.map(item => [item.session_id, item])).values()];
        set({ sessions, sessionTotal: result.total });
      }
    } catch (error) { if (valid()) set({ storageError: messageFor(error) }); }
    finally { if (valid()) set({ loadingIndex: false, indexReady: true }); }
  }
  async function execute(request: PendingRequest) {
    const owner = useAuthStore.getState().user?.id;
    if (!owner || get().pending) return;
    const version = generation;
    const controller = new AbortController();
    operation = controller;
    const { question, previous, sentAt } = request;
    set({ owner, pending: true, error: null, expired: false, failedQuestion: null, failedRequest: request,
      partialAnswer: '', statusText: null, messages: [...previous, { role: 'user', content: question, created_at: sentAt }] });
    try {
      if (!request.sessionId) {
        const session = await createChatSession(controller.signal);
        if (!current(version, owner)) return;
        request = { ...request, sessionId: session.session_id };
        set({ sessionId: session.session_id, failedRequest: request });
      }
      const id = request.sessionId!;
      const response = await sendChat(question, id, request.key, controller.signal, event => {
        if (!current(version, owner)) return;
        if (event.event === 'start' && event.data.session_id !== id) throw new ChatError(502, '대화 정보를 확인하지 못했어요. 다시 시도해 주세요.');
        if (event.event === 'status') {
          const labels: Record<string, string> = { connecting: '운동 데이터에 연결하고 있어요.', fetching_data: '운동 기록을 확인하고 있어요.', generating: '운동 코칭 답변을 준비하고 있어요.' };
          set({ statusText: labels[event.data.stage] ?? '로피가 생각하는 중...' });
        }
        if (event.event === 'delta' && typeof event.data.text === 'string') set({ partialAnswer: get().partialAnswer + event.data.text });
        // Cards remain provisional until done commits text and cards together.
      });
      if (!current(version, owner)) return;
      if (!response.success) throw chatResponseError(response.error ?? undefined);
      if (response.session_id !== id || typeof response.answer !== 'string' || !response.answer.trim()) throw new ChatError(502, '답변을 확인하지 못했어요. 다시 확인해 주세요.');
      const updatedAt = new Date().toISOString();
      const messages: ChatMessage[] = [...previous, { role: 'user', content: question, created_at: sentAt }, {
        role: 'assistant', content: response.answer, created_at: updatedAt,
        response_type: response.response_type, recommended_routines: response.recommended_routines ?? [],
      }];
      const oldEntry = get().sessions.find(item => item.session_id === id);
      const entry = { session_id: id, title: oldEntry?.title ?? question.slice(0, 60), created_at: oldEntry?.created_at ?? sentAt, updated_at: updatedAt, message_count: messages.length };
      set({ messages, failedRequest: null, failedQuestion: null, partialAnswer: '',
        sessions: [entry, ...get().sessions.filter(item => item.session_id !== id)],
        sessionTotal: get().sessionTotal + (oldEntry ? 0 : 1) });
    } catch (error) {
      if (current(version, owner)) set({ error: messageFor(error), partialAnswer: '',
        errorRetryable: !(error instanceof ChatError) || error.retryable,
        expired: error instanceof ChatError && (error.code === 'session_not_found' || error.status === 404),
        failedQuestion: question, failedRequest: request });
    } finally {
      if (current(version, owner)) {
        set({ pending: false, statusText: null });
        await get().refreshUsage();
      }
    }
  }
  return {
    ...empty,
    hydrate: async () => { await Promise.all([loadIndex(), get().refreshUsage()]); },
    loadMoreSessions: () => loadIndex(true),
    refreshUsage: async () => {
      const owner = useAuthStore.getState().user?.id;
      if (!owner) return;
      const version = ++usageGeneration;
      const valid = () => version === usageGeneration && useAuthStore.getState().user?.id === owner;
      set({ usageLoading: true, usageError: null });
      try {
        const usage = await getChatUsage();
        if (valid()) set({ usage });
      } catch (error) { if (valid()) set({ usage: null, usageError: messageFor(error) }); }
      finally { if (valid()) set({ usageLoading: false }); }
    },
    newConversation: () => {
      if (get().pending) return;
      generation++; operation?.abort();
      set({ sessionId: null, messages: [], error: null, expired: false, failedQuestion: null, failedRequest: null, partialAnswer: '', statusText: null });
    },
    send: async (question) => {
      const text = question.trim();
      if (!text || get().pending || get().expired || get().failedRequest) return;
      await execute({ question: text, sessionId: get().sessionId, key: randomUUID(), previous: get().messages, sentAt: new Date().toISOString() });
    },
    open: async (id) => {
      const owner = useAuthStore.getState().user?.id;
      if (!owner || get().pending) return false;
      const version = ++generation;
      operation?.abort(); operation = new AbortController();
      set({ pending: true, sessionId: id, messages: [], error: null, expired: false, failedQuestion: null, failedRequest: null, partialAnswer: '', statusText: null });
      try {
        const history = await getChatHistory(id, operation.signal);
        if (!current(version, owner)) return false;
        set({ messages: history.messages });
        return true;
      } catch (error) {
        if (current(version, owner)) set({ error: messageFor(error), errorRetryable: true, expired: error instanceof ChatError && error.status === 404 });
        return false;
      } finally { if (current(version, owner)) set({ pending: false }); }
    },
    remove: async (id) => {
      const owner = useAuthStore.getState().user?.id;
      if (!owner || get().pending || get().loadingIndex) return;
      const version = generation;
      operation = new AbortController(); set({ pending: true, error: null });
      try {
        try { await deleteChatSession(id, operation.signal); }
        catch (error) { if (!(error instanceof ChatError && error.status === 404)) throw error; }
        if (!current(version, owner)) return;
        set({ sessions: get().sessions.filter(item => item.session_id !== id), sessionTotal: Math.max(0, get().sessionTotal - 1),
          ...(get().sessionId === id ? { sessionId: null, messages: [], expired: false, failedQuestion: null, failedRequest: null } : {}) });
      } catch (error) { if (current(version, owner)) set({ error: messageFor(error) }); }
      finally { if (current(version, owner)) { set({ pending: false }); await get().refreshUsage(); } }
    },
    retry: async () => {
      if (get().pending || get().expired) return;
      const request = get().failedRequest;
      if (request) { if (get().errorRetryable) await execute(request); }
      else if (get().sessionId) await get().open(get().sessionId!);
    },
  };
});
useAuthStore.subscribe((state, previous) => {
  if (state.user?.id === previous.user?.id) return;
  generation++; accountGeneration++; usageGeneration++; operation?.abort();
  useChatStore.setState({ ...empty });
});
