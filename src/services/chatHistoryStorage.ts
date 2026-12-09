import AsyncStorage from '@react-native-async-storage/async-storage';
import type { ChatIndexEntry } from '@/types/chat';

// Only session metadata is indexed locally. Message history remains on the coach.
const coachOrigin = () => (process.env.EXPO_PUBLIC_COACH_API_URL?.trim() || process.env.EXPO_PUBLIC_API_URL?.trim() || '').replace(/\/+$/, '');
const key = (owner: string) => `barofit:chat-index:v1:${encodeURIComponent(owner)}:${encodeURIComponent(coachOrigin())}`;
export async function readChatIndex(owner: string): Promise<ChatIndexEntry[]> {
  const raw = await AsyncStorage.getItem(key(owner));
  if (!raw) return [];
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) return [];
  return parsed.filter((entry): entry is ChatIndexEntry => Boolean(entry &&
    typeof entry.session_id === 'string' && typeof entry.title === 'string' &&
    typeof entry.created_at === 'string' && typeof entry.updated_at === 'string' &&
    typeof entry.message_count === 'number')).slice(0, 100);
}

// Serialize writes so a slow earlier save cannot resurrect a deleted session.
let writes: Promise<unknown> = Promise.resolve();
export function writeChatIndex(owner: string, entries: ChatIndexEntry[]) {
  const value = JSON.stringify(entries.slice(0, 100));
  const next = writes.catch(() => {}).then(() => AsyncStorage.setItem(key(owner), value));
  writes = next;
  return next;
}
