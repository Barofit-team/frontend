import type { CoachingEvent } from '@/types/tts';

const MAX_SET_ERROR_CODES = 5;
const CODE_PATTERN = /^[A-Z][A-Z0-9_]{1,49}$/;

function normalizeCode(raw: string): string {
  const trimmed = raw.trim();
  return trimmed === 'HIP_HIGH' ? 'HIP_RAISE' : trimmed;
}

export interface PoseFrameResult {
  type: 'frame.result'; exercise: string; ignored: boolean; tracking: string;
  side?: 'left' | 'right' | null;
  count?: number | null;
  holdSeconds?: number | null;
  currentCodes: string[]; lastRepetition: { number: number | null; codes: string[] } | null;
}

export interface SetFeedbackSummary {
  feedbackCode: string;
  errorCounts?: Record<string, number>;
}

/** 세트 종료 시 누적된 오류 빈도에서 대표 코드(최빈 1개 또는 GOOD_FORM)와 상위 오류 맵을 만든다. */
export function summarizeSetFeedback(
  errorCounts: Record<string, number>,
  feedbackMessages?: Record<string, string>,
): SetFeedbackSummary {
  const hasCatalog = feedbackMessages != null && Object.keys(feedbackMessages).length > 0;
  const entries = Object.entries(errorCounts)
    .filter(([code, count]) =>
      code !== 'GOOD_FORM' &&
      CODE_PATTERN.test(code) &&
      (!hasCatalog || Boolean(feedbackMessages[code])) &&
      Number.isInteger(count) &&
      count > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, MAX_SET_ERROR_CODES);
  if (entries.length === 0) return { feedbackCode: 'GOOD_FORM' };
  return {
    feedbackCode: entries[0][0],
    errorCounts: Object.fromEntries(entries),
  };
}

/**
 * 서버 AUTH_OK에서 내려준 feedbackMessages(단일 원본)를 기준으로 REP_FEEDBACK 전송·로컬 폴백 및 세트 오류 집계를 수행한다.
 * send의 fallbackText: 전송은 됐지만 서버가 응답하지 않을 때 쓸 로컬 문구(호출부가 대기 한도·유효성을 정한다)
 */
export function createPoseCoach(
  send: (event: CoachingEvent, fallbackText: string) => boolean,
  speak: (text: string) => void,
  now: () => number = Date.now,
  intervalMs = 10000,
  getFeedbackMessages: () => Record<string, string> = () => ({}),
) {
  let lastAt = -Infinity;
  let lastRep: number | null = null;
  let activeCurrentCodes = new Set<string>();
  const setErrorCounts: Record<string, number> = {};

  function resolve(raw: string, catalog: Record<string, string>): { code: string; text: string } | null {
    const code = normalizeCode(raw);
    if (!code || code === 'GOOD_FORM') return null;
    const text = catalog[raw] ?? catalog[code];
    return typeof text === 'string' && text.length > 0 ? { code, text } : null;
  }

  return {
    process(frame: PoseFrameResult) {
      if (frame.ignored || frame.tracking !== 'tracking') {
        activeCurrentCodes = new Set();
        return;
      }
      const catalog = getFeedbackMessages() ?? {};
      const rep = frame.lastRepetition;
      const repCodes = rep && rep.number !== null && rep.number !== lastRep ? rep.codes : [];
      if (rep?.number !== null && rep?.number !== undefined) lastRep = rep.number;

      // 세트 종료 종합 피드백용 오류 빈도 집계: 렙 완료 시 1회, 지속형 currentCodes는 신규 진입(상승 에지) 시 1회
      const countedThisFrame = new Set<string>();
      for (const raw of repCodes) {
        const mapped = resolve(raw, catalog);
        if (!mapped || countedThisFrame.has(mapped.code)) continue;
        setErrorCounts[mapped.code] = (setErrorCounts[mapped.code] ?? 0) + 1;
        countedThisFrame.add(mapped.code);
      }
      const nextActive = new Set<string>();
      for (const raw of frame.currentCodes) {
        const mapped = resolve(raw, catalog);
        if (!mapped) continue;
        nextActive.add(mapped.code);
        if (!activeCurrentCodes.has(mapped.code) && !countedThisFrame.has(mapped.code)) {
          setErrorCounts[mapped.code] = (setErrorCounts[mapped.code] ?? 0) + 1;
          countedThisFrame.add(mapped.code);
        }
      }
      activeCurrentCodes = nextActive;

      const match = [...frame.currentCodes, ...repCodes].map(code => resolve(code, catalog)).find(Boolean);
      if (!match || now() - lastAt < intervalMs) return;
      lastAt = now();
      if (!send({ eventType: 'REP_FEEDBACK', exerciseId: frame.exercise, feedbackCode: match.code }, match.text)) speak(match.text);
    },
    getSetFeedback(): SetFeedbackSummary {
      return summarizeSetFeedback(setErrorCounts, getFeedbackMessages() ?? {});
    },
  };
}
