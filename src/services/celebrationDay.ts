import AsyncStorage from '@react-native-async-storage/async-storage';
const today = () => new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
const key = (owner: string | number) => `engagement-celebration-day:${owner}`;
const shown = new Map<string | number, string>();
export async function markCelebrationDay(owner: string | number) {
  shown.set(owner, today());
  await AsyncStorage.setItem(key(owner), today()).catch(() => {});
}
export async function hasCelebrationToday(owner: string | number) {
  return shown.get(owner) === today() || await AsyncStorage.getItem(key(owner)).catch(() => null) === today();
}
