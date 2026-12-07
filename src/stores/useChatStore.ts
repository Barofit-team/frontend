import { create } from 'zustand';
import { useAuthStore } from '@/stores/useAuthStore';
import { ChatError, createChatSession, deleteChatSession, getChatHistory, sendChat } from '@/services/chatService';
import { readChatIndex, writeChatIndex } from '@/services/chatHistoryStorage';
import type { ChatIndexEntry, ChatMessage } from '@/types/chat';

interface ChatState {
  owner: string | null;
  sessions: ChatIndexEntry[];
  sessionId: string | null;
  messages: ChatMessage[];
  pending: boolean;
  loadingIndex: boolean;
  indexReady: boolean;
  error: string | null;
  expired: boolean;
  failedQuestion: string | null;
  storageError: string | null;
  hydrate: () => Promise<void>;
  newConversation: () => void;
  send: (question: string) => Promise<void>;
  open: (id: string) => Promise<boolean>;
  remove: (id: string) => Promise<void>;
  retry: () => Promise<void>;
}

let generation = 0;
let operation: AbortController | null = null;
const empty = {
  owner: null, sessions: [], sessionId: null, messages: [], pending: false,
  loadingIndex: false, indexReady: false, error: null, expired: false,
  failedQuestion: null, storageError: null,
};
const messageFor = (error: unknown) => error instanceof ChatError ? error.message : '대화를 불러오지 못했어요. 다시 시도해 주세요.';

export const useChatStore = create<ChatState>((set, get) => {
  const current = (version: number, owner: string) => generation === version && useAuthStore.getState().user?.id === owner;
  const save = async (owner: string, sessions: ChatIndexEntry[], version: number) => {
    try { await writeChatIndex(owner, sessions); }
    catch { if (current(version, owner)) set({ storageError: '대화 목록을 기기에 저장하지 못했어요.' }); }
  };
  const record = async (owner: string, entry: ChatIndexEntry, version: number) => {
    const sessions = [entry, ...get().sessions.filter(item => item.session_id !== entry.session_id)].slice(0, 100);
    set({ sessions });
    await save(owner, sessions, version);
  };
  return {
    ...empty,
    hydrate: async () => {
      const owner = useAuthStore.getState().user?.id;
      if (!owner || get().loadingIndex || (get().owner === owner && get().indexReady)) return;
      const version = generation;
      set({ owner, loadingIndex: true, storageError: null });
      try {
        const sessions = await readChatIndex(owner);
        if (current(version, owner)) set({ sessions, indexReady: true });
      } catch {
        if (current(version, owner)) set({ storageError: '대화 목록을 불러오지 못했어요. 다시 시도해 주세요.' });
      } finally { if (current(version, owner)) set({ loadingIndex: false }); }
    },
    newConversation: () => {
      if (get().pending) return;
      generation++;
      operation?.abort();
      set({ sessionId: null, messages: [], error: null, expired: false, failedQuestion: null });
    },
    send: async (question) => {
      const text = question.trim();
      const owner = useAuthStore.getState().user?.id;
      if (!owner || !text || get().pending || get().expired || !get().indexReady) return;
      const version = generation;
      const controller = new AbortController();
      operation = controller;
      const previous = get().messages;
      const sentAt = new Date().toISOString();
      set({ pending: true, error: null, failedQuestion: null,
        messages: [...previous, { role: 'user', content: text, created_at: sentAt }] });
      try {
        let id = get().sessionId;
        if (!id) {
          const session = await createChatSession(controller.signal);
          if (!current(version, owner)) return;
          id = session.session_id;
          set({ sessionId: id });
          await record(owner, { ...session, title: text.slice(0, 60) }, version);
          if (!current(version, owner)) return;
        }
        const response = await sendChat(text, id, controller.signal);
        if (!current(version, owner)) return;
        if (!response.success) throw new ChatError(502, '로피가 답변을 완성하지 못했어요. 다시 시도해 주세요.');
        if (response.session_id !== id || typeof response.answer !== 'string' || !response.answer.trim()) {
          throw new ChatError(502, '답변을 확인하지 못했어요. 대화를 다시 확인해 주세요.');
        }
        const updatedAt = new Date().toISOString();
        const messages: ChatMessage[] = [...previous, { role: 'user', content: text, created_at: sentAt },
          { role: 'assistant', content: response.answer, created_at: updatedAt }];
        set({ messages });
        const entry = get().sessions.find(item => item.session_id === id)!;
        await record(owner, { ...entry, updated_at: updatedAt, message_count: messages.length }, version);
      } catch (error) {
        if (current(version, owner)) set({ error: messageFor(error),
          expired: error instanceof ChatError && error.status === 404, failedQuestion: text });
      } finally { if (current(version, owner)) set({ pending: false }); }
    },
    open: async (id) => {
      const owner = useAuthStore.getState().user?.id;
      if (!owner || get().pending) return false;
      const version = ++generation;
      operation?.abort();
      operation = new AbortController();
      set({ pending: true, sessionId: id, messages: [], error: null, expired: false, failedQuestion: null });
      try {
        const history = await getChatHistory(id, operation.signal);
        if (!current(version, owner)) return false;
        set({ messages: history.messages });
        return true;
      } catch (error) {
        if (current(version, owner)) set({ error: messageFor(error), expired: error instanceof ChatError && error.status === 404 });
        return false;
      } finally { if (current(version, owner)) set({ pending: false }); }
    },
    remove: async (id) => {
      const owner = useAuthStore.getState().user?.id;
      if (!owner || get().pending) return;
      const version = generation;
      operation = new AbortController();
      set({ pending: true, error: null });
      try {
        try { await deleteChatSession(id, operation.signal); }
        catch (error) { if (!(error instanceof ChatError && error.status === 404)) throw error; }
        if (!current(version, owner)) return;
        const sessions = get().sessions.filter(item => item.session_id !== id);
        set({ sessions, ...(get().sessionId === id ? { sessionId: null, messages: [], expired: false, failedQuestion: null } : {}) });
        await save(owner, sessions, version);
      } catch (error) { if (current(version, owner)) set({ error: messageFor(error) }); }
      finally { if (current(version, owner)) set({ pending: false }); }
    },
    retry: async () => {
      if (get().pending || get().expired) return;
      const question = get().failedQuestion;
      const id = get().sessionId;
      const sentAt = get().messages.at(-1)?.created_at;
      const previous = get().messages;
      // A timed-out POST may have committed. Refresh before retrying to avoid duplicating a completed turn.
      if (id) {
        const owner = get().owner;
        if (!await get().open(id)) {
          if (get().owner === owner && get().sessionId === id) set({ failedQuestion: question, messages: previous });
          return;
        }
        const messages = get().messages;
        const lastQuestion = messages.at(-2);
        if (question && lastQuestion?.role === 'user' && lastQuestion.content === question &&
            sentAt && Date.parse(lastQuestion.created_at) >= Date.parse(sentAt) - 5000) return;
      } else set({ messages: [], error: null });
      if (question) await get().send(question);
    },
  };
});

// Invalidate pending work immediately on logout/account changes, including offscreen requests.
useAuthStore.subscribe((state, previous) => {
  if (state.user?.id === previous.user?.id) return;
  generation++;
  operation?.abort();
  useChatStore.setState({ ...empty });
});
