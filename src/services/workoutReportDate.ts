/** Report dates belong to the selected session, never to account-wide score history. */
export function workoutReportTitle(date: unknown): string {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return '운동 리포트';
  const parsed = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) return '운동 리포트';
  return `${Number(date.slice(5, 7))}월 ${Number(date.slice(8, 10))}일 운동 리포트`;
}

/** ISO calendar date -> Monday, independent of the phone's timezone. */
export function reportWeekStart(date: string | null): string | null {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const day = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== date) return null;
  day.setUTCDate(day.getUTCDate() - (day.getUTCDay() + 6) % 7);
  return day.toISOString().slice(0, 10);
}
