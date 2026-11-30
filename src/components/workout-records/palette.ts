/**
 * 월간 운동기록 화면 전용 색상 (Figma 시안 기준).
 * 공통 theme.ts는 변경하지 않고, 이 화면에서만 사용합니다.
 */
export const RecordColors = {
  background: '#FFFFFF',
  /** 일일 운동일지 영역 배경 */
  section: '#F2F2F2',
  card: '#FFFFFF',
  text: '#1F1F1F',
  textSecondary: '#727272',
  /** 기록 없는 지난 날짜 */
  dayText: '#535353',
  /** 다가올 날짜 */
  dayTextFuture: '#B8B8B8',
  /** 운동을 진행한 날 (연한 파란색) */
  completed: '#B9D2FF',
  partial: '#B9D2FF',
  completedText: '#1D4BA7',
  missed: '#F2F2F2',
  missedText: '#B8B8B8',
  plannedBorder: '#E5E5E5',
  /** 사용자가 선택한 날짜 (검은색) */
  selected: '#1F1F1F',
  /** 메타 박스 / 보조 배경 */
  control: '#FAFAFA',
  accent: '#2060DF',
  accentSoft: '#F0F5FF',
  white: '#FFFFFF',
} as const;
