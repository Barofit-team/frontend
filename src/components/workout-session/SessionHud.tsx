import { useFonts } from 'expo-font';
/**
 * 운동 진행 화면 상단 영역 (표시 전용). 카메라 위 어두운 상단 그라데이션 + 상태별 제목·타이머.
 *
 *  - title-timer: '준비 00:10', '휴식 00:30', '복귀 00:05'. direction이 있으면 showDirection 동안 '정면 ↑'/'측면 →'(이슈 #96)
 *  - title:       '운동 시작'
 *  - reps:        파란 원형 횟수 카운터 + 남은 시간 (횟수 운동)
 *  - duration:    중앙 남은 시간 + 진행 바 (시간 운동)
 *  - check:       파란 체크 + '세트 N 완료!'
 * tone 'accent'는 상단을 네이비 그라데이션으로 그립니다(운동 시작·복귀·세트 완료).
 */
import { Image } from 'expo-image';
import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { GradientFill } from '@/components/workout-preparation/GradientFill';
import { CheckCircle } from '@/components/workout-preparation/PreparationIcons';
import type { BodyView } from '@/services/poseExerciseIds';

import { ProgressRing } from './ProgressRing';
import { SessionColors } from './sessionPalette';
import { formatTime } from './sessionProgress';

export type SessionHudContent =
  /** direction: 촬영 방향 안내(준비시간). showDirection이면 제목·타이머 대신 방향을 그린다(표시 시점은 부모가 결정) */
  | { kind: 'title-timer'; title: string; seconds: number; direction?: BodyView | null; showDirection?: boolean }
  | { kind: 'title'; title: string }
  | { kind: 'reps'; reps: number | null; target: number; seconds: number }
  /** holdSeconds: AI가 판정한 유효 자세 유지 시간(초). PD 시안에 따라 화면에는 표시하지 않음(접근성 안내에만 사용) */
  | { kind: 'duration'; seconds: number; progress: number; holdSeconds?: number | null }
  | { kind: 'check'; title: string };

type SessionHudProps = {
  content: SessionHudContent;
  tone?: 'dark' | 'accent';
};

const ARROW = require('../../../assets/images/routine-detail/arrow-forward.svg');
const BODY_VIEW_LABEL: Record<BodyView, string> = { front: '정면', side: '측면' };

/** 화면 너비에 맞춰 HUD를 확대하고, 카메라 쪽으로 부드럽게 연결합니다. */
const FADE_HEIGHT = 120;

export function SessionHud({ content, tone = 'dark' }: SessionHudProps) {
  const insets = useSafeAreaInsets();
  useFonts({'Pretendard-SemiBold':require('../../../assets/fonts/Pretendard-SemiBold.otf')});
  const {width}=useWindowDimensions();
  const scale=(width - 32) / 343;
  const solidHeight = insets.top + 150*scale;

  return (
    <View style={styles.container} pointerEvents="none">
      <View style={{ height: solidHeight }}>
        {tone === 'accent' ? (
          <GradientFill from={SessionColors.accentTop} to={SessionColors.base} />
        ) : (
          <View style={[StyleSheet.absoluteFill, { backgroundColor: SessionColors.base }]} />
        )}
      </View>
      <View style={{ height: FADE_HEIGHT*scale }}>
        <GradientFill from={SessionColors.base} to={SessionColors.baseTransparent} />
      </View>

      <View
        style={[styles.content, { paddingTop: insets.top + 12, height: solidHeight }]}
        accessible
        accessibilityLiveRegion="polite"
        accessibilityLabel={describe(content)}>
        <HudBody content={content} scale={scale}/>
      </View>
    </View>
  );
}

function HudBody({ content,scale }: { content: SessionHudContent;scale:number }) {
  const large={fontSize:60*scale,lineHeight:72*scale,letterSpacing:-1.12*scale};
  const row={gap:24*scale, maxWidth: '100%' as const};
  switch (content.kind) {
    case 'title-timer':
      if (content.direction && content.showDirection) {
        // 기존 오른쪽 화살표 SVG 재사용: 측면 → 그대로, 정면 → -90도(위쪽). 크기는 제목 글자 크기에 비례
        const arrow = 56*scale;
        return (
          <View style={[styles.row,row]}>
            <Text style={[styles.title,large,{flexShrink:1}]} adjustsFontSizeToFit numberOfLines={1} maxFontSizeMultiplier={1.15}>{BODY_VIEW_LABEL[content.direction]}</Text>
            <Image source={ARROW} tintColor={SessionColors.onCamera} contentFit="contain"
              style={{width:arrow,height:arrow,transform:[{rotate:content.direction==='front'?'-90deg':'0deg'}]}}/>
          </View>
        );
      }
      return (
        <View style={[styles.row,row]}>
          <Text style={[styles.title,large,{flexShrink:1}]} adjustsFontSizeToFit numberOfLines={1} maxFontSizeMultiplier={1.15}>{content.title}</Text>
          <Text style={[styles.timer,large,{flexShrink:1}]} adjustsFontSizeToFit numberOfLines={1} maxFontSizeMultiplier={1.15}>{formatTime(content.seconds)}</Text>
        </View>
      );
    case 'title':
      return <Text style={[styles.title,large,{flexShrink:1}]} adjustsFontSizeToFit numberOfLines={1} maxFontSizeMultiplier={1.15}>{content.title}</Text>;
    case 'reps': {
      const progress = content.reps !== null && content.target > 0 ? content.reps / content.target : 0;
      return (
        <View style={[styles.row,row]}>
          <ProgressRing
            size={130*scale}
            stroke={13*scale}
            progress={progress}
            color={SessionColors.primary}
            trackColor={SessionColors.track}>
            <Text style={[styles.reps,{fontSize:64*scale,lineHeight:72*scale}]} maxFontSizeMultiplier={1.15}>{content.reps ?? '–'}</Text>
          </ProgressRing>
          <Text style={[styles.timer,large,{flexShrink:1}]} adjustsFontSizeToFit numberOfLines={1} maxFontSizeMultiplier={1.15}>{formatTime(content.seconds)}</Text>
        </View>
      );
    }
    case 'duration':
      return (
        <View style={styles.column}>
          <Text style={[styles.timer,large,{flexShrink:1}]} adjustsFontSizeToFit numberOfLines={1} maxFontSizeMultiplier={1.15}>{formatTime(content.seconds)}</Text>
          <View style={styles.barTrack}>
            <View
              style={[
                styles.barFill,
                { width: `${Math.round(Math.min(1, Math.max(0, content.progress)) * 100)}%` },
              ]}
            />
          </View>
        </View>
      );
    case 'check':
      return (
        <View style={styles.column}>
          <CheckCircle size={54*scale} background={SessionColors.primary} />
          <Text style={[styles.checkTitle,{fontSize:32*scale,lineHeight:42*scale}]} adjustsFontSizeToFit numberOfLines={1} maxFontSizeMultiplier={1.15}>{content.title}</Text>
        </View>
      );
  }
}

function describe(content: SessionHudContent) {
  switch (content.kind) {
    case 'title-timer':
      // 방향 표시 전환과 무관하게 같은 문구(전환 때 스크린리더가 다시 읽지 않도록)
      return content.direction
        ? `${BODY_VIEW_LABEL[content.direction]} 운동, ${content.title}, ${content.seconds}초`
        : `${content.title}, ${content.seconds}초`;
    case 'title':
    case 'check':
      return content.title;
    case 'reps':
      return content.reps === null
        ? `자세 측정 연결 대기 중, 남은 시간 ${content.seconds}초`
        : `${content.target}회 중 ${content.reps}회, 남은 시간 ${content.seconds}초`;
    case 'duration':
      return typeof content.holdSeconds === 'number'
        ? `남은 시간 ${content.seconds}초, 유효 자세 유지 ${content.holdSeconds}초`
        : `남은 시간 ${content.seconds}초`;
  }
}

const styles = StyleSheet.create({
  container: { position: 'absolute', top: 0, left: 0, right: 0 },
  content: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 24 },
  column: { alignItems: 'center', gap: 12 },
  title: {
    fontSize: 40,
    lineHeight: 50,
    fontFamily: 'Pretendard-SemiBold',
    color: SessionColors.onCamera,
    letterSpacing: -0.5,
  },
  timer: {
    fontSize: 40,
    lineHeight: 50,
    fontFamily: 'Pretendard-SemiBold',
    color: SessionColors.timer,
    fontVariant: ['tabular-nums'],
  },
  reps: {
    fontSize: 40,
    lineHeight: 48,
    fontFamily: 'Pretendard-SemiBold',
    color: SessionColors.onCamera,
    fontVariant: ['tabular-nums'],
  },
  barTrack: {
    width: 160,
    height: 6,
    borderRadius: 3,
    backgroundColor: SessionColors.track,
    overflow: 'hidden',
  },
  barFill: { height: '100%', borderRadius: 3, backgroundColor: SessionColors.primary },
  checkTitle: {
    fontSize: 24,
    lineHeight: 32,
    fontFamily: 'Pretendard-SemiBold',
    color: SessionColors.onCamera,
    letterSpacing: -0.3,
  },
});
