import AsyncStorage from '@react-native-async-storage/async-storage';
import type { RoutineDetail } from '@/types/routine';

export interface EditedRoutineEntry {
  sourceId: string;
  routine: RoutineDetail;
  metrics?: { durationMinutes: number; calories: number | null };
}
interface SavedDay {
  version: 1;
  routines: EditedRoutineEntry[];
  /** A catalog selection saved by the legacy API is not necessarily an edit. */
  unmodifiedIds: string[];
}
const key = (owner: string, date: string) => `barofit.edited-routines.v1.${owner}.${date}`;
const writes = new Map<string, Promise<void>>();
const empty = (): SavedDay => ({ version: 1, routines: [], unmodifiedIds: [] });

async function read(storageKey: string): Promise<SavedDay> {
  const raw = await AsyncStorage.getItem(storageKey);
  if (!raw) return empty();
  const data = JSON.parse(raw) as SavedDay;
  if (data.version !== 1 || !Array.isArray(data.routines) || !Array.isArray(data.unmodifiedIds) ||
    !data.routines.every(entry => entry && typeof entry.sourceId === 'string' && entry.routine &&
      typeof entry.routine.id === 'string' && Array.isArray(entry.routine.exercises))) {
    throw new Error('편집한 루틴 목록을 읽을 수 없어요.');
  }
  return data;
}

/** Call only after a successful server save. Does not assign a plan or start a session. */
export function rememberEditedRoutine(
  owner: string, date: string, source: RoutineDetail, routine: RoutineDetail, changed: boolean,
  metrics?: EditedRoutineEntry['metrics'],
): Promise<void> {
  const storageKey = key(owner, date);
  const write = (writes.get(storageKey) ?? Promise.resolve()).catch(() => {}).then(async () => {
    const data = await read(storageKey);
    const previous = data.routines.find(entry => entry.routine.id === source.id);
    const recoveredCopy = source.type === 'USER' && source.id === routine.id && !data.unmodifiedIds.includes(source.id);
    if (changed || previous || recoveredCopy) {
      const sourceId = previous?.sourceId ?? source.templateId ?? source.id;
      data.routines = [
        { sourceId, routine, metrics },
        ...data.routines.filter(entry => entry.sourceId !== sourceId && entry.routine.id !== routine.id),
      ];
      data.unmodifiedIds = data.unmodifiedIds.filter(id => id !== routine.id);
    } else if (routine.type === 'USER' && !data.routines.some(entry => entry.routine.id === routine.id)) {
      data.unmodifiedIds = [...new Set([...data.unmodifiedIds, routine.id])];
    }
    await AsyncStorage.setItem(storageKey, JSON.stringify(data));
  });
  writes.set(storageKey, write);
  void write.finally(() => { if (writes.get(storageKey) === write) writes.delete(storageKey); }).catch(() => {});
  return write;
}

export async function loadEditedRoutines(owner: string, date: string, assigned?: RoutineDetail, metrics?: EditedRoutineEntry['metrics']): Promise<EditedRoutineEntry[]> {
  const storageKey = key(owner, date);
  await writes.get(storageKey)?.catch(() => {});
  const data = await read(storageKey);
  // Recover the server's current date-scoped copy, including copies made before this UI existed.
  // Other saved copies are local to this account, date and installation (the API exposes one plan/day).
  if (!assigned || assigned.type !== 'USER' || data.unmodifiedIds.includes(assigned.id)) return data.routines;
  const previous = data.routines.find(entry => entry.routine.id === assigned.id);
  const sourceId = previous?.sourceId ?? assigned.templateId ?? assigned.id;
  return [{ sourceId, routine: assigned, metrics: metrics ?? previous?.metrics }, ...data.routines.filter(entry => entry.sourceId !== sourceId && entry.routine.id !== assigned.id)];
}
