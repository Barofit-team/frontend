import type { RoutineDetail } from '@/types/routine';
import type { RecommendedRoutineItem } from '@/types/weeklyPlan';

export type HomeRoutineRequest =
  | { kind: 'main' }
  | { kind: 'catalog'; item: RecommendedRoutineItem }
  | { kind: 'edited'; routine: RoutineDetail };

/** Explicit destinations prevent a saved daily plan from silently replacing the AI recommendation. */
export function homeRoutineTarget(
  request: HomeRoutineRequest,
  recommendation: RecommendedRoutineItem | undefined,
  resumable: RoutineDetail | null,
) {
  if (request.kind === 'edited') return { snapshot: request.routine, templateId: undefined, origin: 'assigned' as const };
  if (request.kind === 'main' && resumable) return { snapshot: resumable, templateId: undefined, origin: 'assigned' as const };
  const item = request.kind === 'catalog' ? request.item : recommendation;
  return {
    snapshot: item?.routineSnapshot,
    templateId: item?.templateId ?? item?.id,
    origin: request.kind === 'catalog' ? 'selected' as const : 'recommended' as const,
  };
}
