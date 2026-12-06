import { apiFetch } from '@/services/api';
export interface EngagementWeek {
  weekStart: string; weeklyGoal: number; actualDays: number; bonusDays: number;
  achieved: boolean; protectedByShield: boolean; settled: boolean; streakWeeks: number; completedDates: string[];
}
export interface EngagementState {
  asOf: string; streakWeeks: number; shields: number; weeks: EngagementWeek[];
  ledger: { eventKey: string; delta: number; createdAt: string }[];
  celebrations: { id: string; kind: 'STREAK_1' | 'STREAK_4'; weekStart: string }[];
}
const base = '/api/v1/workout-sessions/engagement';
export const getEngagement = () => apiFetch<EngagementState>(base, { auth: true });
export const visitEngagement = (ownerGuard?: () => boolean) => apiFetch<EngagementState>(`${base}/visit`, { method: 'POST', auth: true, ownerGuard });
export const claimCelebration = (id: string, ownerGuard?: () => boolean) => apiFetch<{ show: boolean }>(`${base}/celebrations/${encodeURIComponent(id)}/claim`, { method: 'POST', auth: true, ownerGuard });
export const registerPushDevice = (token: string, ownerGuard: () => boolean) => apiFetch<void>(`${base}/device`, { method: 'PUT', auth: true, ownerGuard, body: JSON.stringify({ token }) });
export const removePushDevice = (token: string) => apiFetch<void>(`${base}/device`, { method: 'DELETE', auth: true, body: JSON.stringify({ token }) });
export function demoEngagement(action: 'reset' | 'time' | 'complete', body: object = {}) {
  return apiFetch<EngagementState>(`${base}/demo/${action}`, { method: 'POST', auth: true, body: JSON.stringify(body) });
}
