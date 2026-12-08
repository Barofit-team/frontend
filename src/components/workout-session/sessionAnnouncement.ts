/**
 * 종목 첫 세트 준비 안내의 음성 선정 규칙(이슈 #96 F2, 화면과 무관한 순수 로직).
 *  - D1: 남은 준비시간 안에 못 읽는 핵심 팁(서버 이름+팁 원문)은 예약하지 않는다
 *  - D3: 팁이 선정되고 팁 원문에 이름이 있으면 별도 이름 없이 방향만 평가. 그 외 별도 이름·방향이 둘 다 필요하면 한 묶음으로 넣거나 함께 뺀다
 *  - 우선순위: 핵심 팁 > 이름 = 방향 > 휴식 안내. 재생 순서: 휴식 → 이름 → 방향 → 팁
 * 실제 재생 직전의 남은 시간·취소 확인은 호출하는 쪽(workout-session)이 기존대로 한다.
 */
import type { BodyView } from '@/services/poseExerciseIds';

export const DIRECTION_TTS_TEXT: Record<BodyView, string> = {
  front: '정면을 바라봐 주세요.',
  side: '측면을 바라봐 주세요.',
};

function withObjectParticle(word: string): string {
  if (!word) return '';
  const code = word.charCodeAt(word.length - 1);
  if (code >= 0xac00 && code <= 0xd7a3) {
    return `${word}${(code - 0xac00) % 28 !== 0 ? '을' : '를'}`;
  }
  return `${word}을`;
}

function splitOpening(intro: string): { opening: string; posture: string } | null {
  const dot = intro.indexOf('.');
  if (dot < 0) return null;
  const first = intro.slice(0, dot + 1).trim();
  if (first.endsWith('시작할게요.') || first.endsWith('시작합니다.')) {
    return { opening: first, posture: intro.slice(dot + 1).trim() };
  }
  return null;
}

/**
 * 종목 시작 핵심 팁 문구 조합(백엔드 CoachingMessageCatalog.exerciseIntro와 동일 규칙).
 * 형태: "{종목명}을(를) 시작할게요. (측면을 바라봐 주세요. / 정면을 바라봐 주세요.) {자세 설명}"
 */
export function composeExerciseStartText(input: {
  name?: string | null;
  introTtsText?: string | null;
  bodyView?: BodyView | null;
}): string {
  const intro = input.introTtsText?.trim() ?? '';
  const name = input.name?.trim() ?? '';
  const direction = input.bodyView ? DIRECTION_TTS_TEXT[input.bodyView] : '';
  const parsed = intro ? splitOpening(intro) : null;
  const opening = parsed ? parsed.opening : name ? `${withObjectParticle(name)} 시작할게요.` : '';
  const posture = parsed ? parsed.posture : intro;
  return [opening, direction, posture].filter(Boolean).join(' ');
}

export type IntroPlanInput = {
  remainingSeconds: number;
  /** 서버 EXERCISE_START와 같은 핵심 팁 원문(이름 포함 가능). 없으면 '' */
  tip: string;
  /** 별도 이름 안내 문구(예: '첫 운동은 스쿼트입니다.') */
  name: string;
  /** 팁 원문에 운동 이름이 들어 있는지 */
  nameInTip: boolean;
  /** 이번에 안내할 방향 문구. 필요 없으면 '' */
  direction: string;
  /** 종목 간 휴식 안내. 첫 종목이면 '' */
  rest: string;
  speechSeconds: (text: string) => number;
};

export type IntroPlan = {
  /** 팁 앞에 한 발화로 읽을 문구(휴식 → 이름 → 방향). 없으면 '' */
  lead: string;
  /** 핵심 팁을 요청·재생할지 */
  tip: boolean;
  /** lead에 방향 안내가 들어갔는지(정상 완료 기록용) */
  direction: boolean;
  /** lead에서 휴식 안내를 뺀 부분과 팁의 예상 시간(초). 종목 간 SET_FEEDBACK 대기 한도 계산용 */
  reservedSeconds: number;
};

export function planExerciseIntro(input: IntroPlanInput): IntroPlan {
  const { remainingSeconds, tip, name, nameInTip, direction, rest, speechSeconds } = input;
  const tipSelected = Boolean(tip) && speechSeconds(tip) <= remainingSeconds;
  let budget = remainingSeconds - (tipSelected ? speechSeconds(tip) : 0);
  const needName = Boolean(name) && !(tipSelected && nameInTip);
  const bundle = [needName ? name : '', direction].filter(Boolean).join(' ');
  const bundleKept = Boolean(bundle) && speechSeconds(bundle) <= budget;
  if (bundleKept) budget -= speechSeconds(bundle);
  const restKept = Boolean(rest) && speechSeconds(rest) <= budget;
  return {
    lead: [restKept ? rest : '', bundleKept ? bundle : ''].filter(Boolean).join(' '),
    tip: tipSelected,
    direction: bundleKept && Boolean(direction),
    reservedSeconds: (bundleKept ? speechSeconds(bundle) : 0) + (tipSelected ? speechSeconds(tip) : 0),
  };
}

/** D4: 연속 같은 방향 구간의 안내 완료 상태. 방향이 바뀌거나 미지원(null)이면 구간을 새로 시작한다 */
export type DirectionSegment = { view: BodyView | null; done: boolean };

/** 이번 종목의 구간 상태와 방향 음성 필요 여부. 같은 방향 구간에서 아직 정상 완료하지 못했으면 다시 안내한다 */
export function nextDirectionSegment(segment: DirectionSegment, view: BodyView | null): { segment: DirectionSegment; needed: boolean } {
  const next = view !== null && segment.view === view ? segment : { view, done: false };
  return { segment: next, needed: next.view !== null && !next.done };
}
