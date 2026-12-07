import type { WorkoutPlanDay } from '@/types/routine';
export interface PlanMove { beforeDate: string; afterDate: string; routineId: string; routineName: string; planId: string; version: number }
/** ISO dates from the server; no device-local weekday or time-zone arithmetic. */
export function previewPostpone(days: WorkoutPlanDay[], date: string, completed: string[]): PlanMove[] {
  const index = days.findIndex(d => d.date === date);
  if (index < 0 || !days[index].routine || !days[index].planId) return [];
  let empty = index + 1;
  while (empty < days.length && days[empty].routine) empty++;
  if (empty >= days.length) return [];
  const result: PlanMove[] = [];
  for (let i = index; i < empty; i++) {
    const d = days[i];
    if (!d.planId || !d.routine || d.version == null || completed.includes(d.date) || completed.includes(days[i + 1].date)) return [];
    result.push({ beforeDate: d.date, afterDate: days[i + 1].date, routineId: d.routine.id, routineName: d.routine.name, planId: d.planId, version: d.version });
  }
  return result;
}
