import { useFonts } from 'expo-font';
import { Image } from 'expo-image';
import { reportTheme } from '@/components/workout-result/reportTheme';
import { ComparisonChip } from '@/components/workout-result/ComparisonChip';
import { useExerciseScoreHistory } from '@/hooks/useExerciseScoreHistory';
import { workoutReportTitle } from '@/services/workoutReportDate';
/**
 * F01 오늘의 결과 (Daily Report 시안 기반)
 *
 * 진입: 운동 진행 화면(workout-session) 완료 → Fade 전환
 *  - 종목 행 탭 → workout-result-detail (종목 상세 리포트)
 *  - 오늘 운동 난이도·불편함 남기기 → F02 (workout-feedback)
 *  - 홈으로 → 홈 탭
 */
import { router, Stack, useFocusEffect, type Href } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, type ReactNode } from 'react';
import { ActivityIndicator, BackHandler, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Card } from '@/components/ui/Card';
import { PrepColors } from '@/components/workout-preparation/palette';
import { formatDuration, formatScore } from '@/components/workout-result/format';
import { RecentScoreLineChart } from '@/components/workout-result/RecentScoreLineChart';
import { ResultButton } from '@/components/workout-result/ResultButton';
import { RESULT_SCREEN_PADDING, resultStyles } from '@/components/workout-result/resultStyles';
import { useNavigationLock } from '@/components/workout-result/useNavigationLock';
import { useWorkoutResultReport, type WorkoutResultView } from '@/hooks/useWorkoutResultReport';
import { useWorkoutResultStore } from '@/stores/useWorkoutResultStore';
import type { ExerciseResult } from '@/types/workoutResult';

import { WorkoutWeeklyGoalCard } from '@/components/workout-result/WorkoutWeeklyGoalCard';
import { GradientFill } from '@/components/workout-preparation/GradientFill';

function StatusCard({
  title,
  body,
  loading = false,
  onRetry,
}: {
  title: string;
  body?: string;
  loading?: boolean;
  onRetry?: () => void;
}) {
  return (
    <Card style={resultStyles.card} accessible accessibilityLabel={body ? `${title}, ${body}` : title}>
      <View style={styles.statusTitleRow}>
        {loading && <ActivityIndicator size="small" color={PrepColors.text} />}
        <Text style={resultStyles.cardTitle}>{title}</Text>
      </View>
      {body ? <Text style={[resultStyles.cardBody, styles.statusBody]}>{body}</Text> : null}
      {onRetry && <ResultButton variant="secondary" title="다시 시도" onPress={onRetry} style={styles.retry} />}
    </Card>
  );
}

function computeRoutineScore(result: WorkoutResultView): number | undefined {
  if (typeof result.routineScore === 'number' && Number.isFinite(result.routineScore)) return result.routineScore;
  const scored = result.exercises.map((e) => e.score).filter((s): s is number => typeof s === 'number' && Number.isFinite(s));
  if (scored.length === 0) return undefined;
  return scored.reduce((a, b) => a + b, 0) / scored.length;
}

function ExerciseComparison({exercise,date}:{exercise:ExerciseResult;date?:string|null}) {
 const {postureScore,isLoading,error}=useExerciseScoreHistory(exercise.exerciseId,exercise.exerciseName,30);
 const previous=date?postureScore?.history.filter(p=>p.date<date).at(-1):undefined;
 const delta=exercise.score!==undefined&&previous?Math.round(exercise.score)-Math.round(previous.score):undefined;
 return isLoading||error||exercise.score===undefined?null:<ComparisonChip delta={delta}/>;
}

export default function WorkoutResultScreen() {
  const insets = useSafeAreaInsets();
  useFonts({'Pretendard-SemiBold':require('../../assets/fonts/Pretendard-SemiBold.otf'),'Pretendard-Regular':require('../../assets/fonts/Pretendard-Regular.otf')});
  const storeResult = useWorkoutResultStore((state) => state.result);
  const navigate = useNavigationLock();
  const isWorkoutEntry = !!storeResult && 'openedFrom' in storeResult && storeResult.openedFrom === 'workout';
  const reportDate = storeResult?.reportDate ?? null;
  const goHome = () => navigate(() => router.dismissTo('/home'));
  useFocusEffect(useCallback(() => {
    if (!isWorkoutEntry) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => { router.dismissTo('/home'); return true; });
    return () => back.remove();
  }, [isWorkoutEntry]));

  const apiSessionId = storeResult?.source === 'api' ? storeResult.sessionId : null;
  const isApiMode = apiSessionId !== null;
  const report = useWorkoutResultReport(apiSessionId, reportDate);
  const mockResult = storeResult?.source === 'mock' ? storeResult : null;
  const result: WorkoutResultView | null = isApiMode ? report.view : mockResult;

  const handleBack = () =>
    navigate(() => {
      if (router.canGoBack()) {
        router.back();
      } else {
        router.dismissTo('/home');
      }
    });
  const openDetail = (exercise: ExerciseResult) =>
    navigate(() =>
      router.push({
        pathname: '/workout-result-detail',
        params: {
          reportDate: storeResult && 'reportDate' in storeResult ? storeResult.reportDate ?? '' : '',
          exerciseId: exercise.exerciseId,
          exerciseName: exercise.exerciseName,
          completedSets: String(exercise.completedSets),
          completedReps: String(exercise.completedReps),
          durationSeconds: String(exercise.durationSeconds ?? 0),
          score: exercise.score !== undefined ? String(exercise.score) : '',
          feedbackMessages: JSON.stringify(exercise.feedbackMessages ?? []),
          goodFeedback: exercise.goodFeedback ?? '',
          improvementFeedback: exercise.improvementFeedback ?? '',
          nextGoal: exercise.nextGoal ?? '',
          isApiMode: isApiMode ? '1' : '0',
        },
      } as unknown as Href)
    );

  const headerTitle = workoutReportTitle(storeResult && 'reportDate' in storeResult ? storeResult.reportDate : null);

  const routineScore = result ? computeRoutineScore(result) : undefined;


  let resultStatus: ReactNode = null;
  if (isApiMode && !result) {
    if (report.result.isLoading) {
      resultStatus = <StatusCard title="운동 결과를 불러오고 있어요" loading />;
    } else if (report.result.isNotFound) {
      resultStatus = (
        <StatusCard
          title="운동 결과를 찾을 수 없어요"
          body="운동 기록이 아직 저장되지 않았을 수 있어요."
          onRetry={report.result.retry}
        />
      );
    } else if (report.result.error) {
      resultStatus = <StatusCard title={report.result.error} onRetry={report.result.retry} />;
    }
  }

  return (
    <View style={[resultStyles.screen, reportTheme.screen, isWorkoutEntry && styles.workoutScreen, { paddingTop: insets.top }]}>
      <Stack.Screen options={{ animation: 'fade', gestureEnabled: !isWorkoutEntry }} />
      <StatusBar style="dark" />
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + (isWorkoutEntry ? 112 : 28) }]}
        showsVerticalScrollIndicator={false}>
        {!isWorkoutEntry && <Pressable
          style={({pressed})=>[styles.backButton,pressed&&{backgroundColor:'#DCE9FF'}]}
          onPress={handleBack}
          accessibilityRole="button"
          accessibilityLabel="뒤로 가기">
          <Image source={require('../../assets/images/report/back.svg')} style={{width:24,height:24}}/>
        </Pressable>}
        <Text style={[styles.pageTitle, isWorkoutEntry && {marginTop:8}]} accessibilityRole="header">
          {headerTitle}
        </Text>
        {result && (
          <Text style={styles.summarySubtitle}>
            {result.exercises.length}종목 · {result.completedSets}세트
            {result.totalDurationSeconds !== undefined
              ? ` · ${formatDuration(result.totalDurationSeconds)} 소요`
              : ''}
          </Text>
        )}
        {__DEV__ && storeResult?.source === 'mock' && (
          <Text style={styles.mockLabel}>[DEV] Mock 데이터 · 실제 측정·AI 분석 결과가 아닙니다</Text>
        )}

        {result ? (
          <View style={styles.cards}>
            {isWorkoutEntry && <WorkoutWeeklyGoalCard reportDate={reportDate} />}
            <View style={styles.scoreHeroCard}>
              <Text style={styles.scoreHeroLabel}>{isWorkoutEntry ? '오늘의 자세 점수' : '종합 자세 점수'}</Text>
              <View style={styles.scoreHeroRow}>
                <Text style={styles.scoreHeroValue}>
                  {routineScore !== undefined ? formatScore(routineScore) : '-'}
                </Text>
                <Text style={styles.scoreHeroMax}>/100</Text>
              </View>
            </View>

            <RecentScoreLineChart points={result.recentScores ?? result.postureScore?.history} />
            {isApiMode && report.recent.error ? (
              <StatusCard title="최근 기록을 불러오지 못했어요" body={report.recent.error} onRetry={report.recent.retry} />
            ) : null}

            <Card style={reportTheme.card}>
              <Text style={styles.sectionTitle}>종목별 점수</Text>
              <View style={styles.exerciseList}>
                {result.exercises.map((exercise, index) => (
                  <Pressable
                    key={`${exercise.exerciseId}-${index}`}
                    style={({ pressed }) => [
                      styles.exerciseRow,
                      index > 0 && styles.exerciseRowBorder,
                      pressed && styles.exerciseRowPressed,
                    ]}
                    onPress={() => openDetail(exercise)}
                    accessibilityRole="button"
                    accessibilityLabel={`${exercise.exerciseName} 상세 리포트 보기`}>
                    <Text style={styles.exerciseName}>{exercise.exerciseName}</Text>
                    <View style={styles.exerciseRight}>
                      <Text style={styles.exerciseScore}>
                        {exercise.score !== undefined ? formatScore(exercise.score) : '-'}
                      </Text>
                      <ExerciseComparison exercise={exercise} date={storeResult && 'reportDate' in storeResult ? storeResult.reportDate : null}/><Image source={require('../../assets/images/report/chevron.svg')} style={{width:24,height:24}}/>
                    </View>
                  </Pressable>
                ))}
              </View>
            </Card>
          </View>
        ) : resultStatus ? (
          <View style={styles.cards}>{resultStatus}</View>
        ) : (
          <View style={[resultStyles.card, styles.empty]}>
            <Text style={resultStyles.cardTitle}>표시할 운동 결과가 없어요</Text>
            <Text style={[resultStyles.cardBody, styles.emptyBody]}>운동을 마치면 이곳에서 결과를 확인할 수 있어요.</Text>
          </View>
        )}
      </ScrollView>
      {isWorkoutEntry && <View style={[styles.workoutFooter, {paddingBottom: insets.bottom + 16}]}>
        <GradientFill from="rgba(240,245,255,0)" to="#F0F5FF" />
        <Pressable accessibilityRole="button" onPress={goHome} style={({pressed}) => [styles.workoutHome, pressed && {backgroundColor:'#1D4BA7'}]}>
          <Text style={styles.workoutHomeText}>홈으로</Text>
        </Pressable>
      </View>}
    </View>
  );
}

const styles = StyleSheet.create({
  workoutScreen: {backgroundColor:'#F0F5FF', backgroundImage:'none'},
  workoutFooter: {position:'absolute',left:0,right:0,bottom:0,padding:16},
  workoutHome: {height:52,borderRadius:8,backgroundColor:'#2060DF',alignItems:'center',justifyContent:'center'},
  workoutHomeText: {fontFamily:'Pretendard-SemiBold',fontSize:16,lineHeight:24,letterSpacing:-0.32,color:'#FFFFFF'},
  scroll: { flex: 1 },
  content: { paddingHorizontal: RESULT_SCREEN_PADDING, paddingTop: 16 },
  backButton: {
    width: 44,
    height: 44,
    borderRadius: 999,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#0F172A',
    shadowOpacity: 0,
    shadowOffset: { width: 0, height: 2 },
    shadowRadius: 8,
    elevation: 0,
  },
  backArrow: { fontSize: 18, fontFamily: 'Pretendard-SemiBold', color: '#1F1F1F' },
  pageTitle: { marginTop: 16, fontSize: 24,lineHeight:32,includeFontPadding:false, fontFamily: 'Pretendard-SemiBold', color: '#1F1F1F', letterSpacing: -0.4 },
  summarySubtitle: {fontFamily:'Pretendard-Regular',letterSpacing:-0.28, marginTop: 8, fontSize: 14, lineHeight:22, color: '#535353' },
  mockLabel: { marginTop: 4, fontSize: 11, color: PrepColors.line },
  cards: { marginTop: 16, gap: 8 },
  weeklyCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 16,
    paddingHorizontal: 18,
  },
  weeklyLabel: { fontSize: 15, fontFamily: 'Pretendard-SemiBold', color: '#1F1F1F' },
  weeklyHighlight: { color: '#2563EB' },
  weeklyBarWrap: {
    width: '56%',
    height: 24,
    justifyContent: 'center',
  },
  weeklyBarTrack: {
    width: '100%',
    height: 10,
    borderRadius: 999,
    backgroundColor: '#F3F4F6',
    justifyContent: 'center',
    overflow: 'visible',
  },
  weeklyBarFill: {
    height: '100%',
    borderRadius: 999,
    backgroundColor: '#6098FA',
  },
  weeklyFlameBadge: {
    position: 'absolute',
    top: -7,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#2563EB',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#2563EB',
    shadowOpacity: 0.25,
    shadowOffset: { width: 0, height: 2 },
    shadowRadius: 4,
    elevation: 0,
  },
  weeklyFlameText: { fontSize: 12 },
  weeklyDotsOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
  },
  weeklyDot: { width: 5, height: 5, borderRadius: 2.5, backgroundColor: '#D1D5DB' },
  weeklyDotHidden: { opacity: 0 },
  scoreHeroCard: {
    borderRadius: 8,
    backgroundColor: '#3677F8',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  scoreHeroLabel: { fontSize: 16, lineHeight:24, fontFamily: 'Pretendard-SemiBold', color: '#FFFFFF', letterSpacing:-0.32, includeFontPadding:false },
  scoreHeroRow: { marginTop: 4, flexDirection: 'row', alignItems: 'baseline', gap: 6 },
  scoreHeroValue: { fontSize: 56, lineHeight:72,includeFontPadding:false, fontFamily: 'Pretendard-SemiBold', color: '#FFFFFF', letterSpacing: -1 },
  scoreHeroMax: { fontSize: 20,lineHeight:28, fontFamily: 'Pretendard-SemiBold', color: 'rgba(255,255,255,0.72)' },
  sectionTitle: { fontSize: 16,lineHeight:24,letterSpacing:-0.32, fontFamily: 'Pretendard-SemiBold', color: '#727272', includeFontPadding:false, marginBottom: 6 },
  exerciseList: { marginTop: 4 },
  exerciseRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
  },
  exerciseRowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#F2F2F2' },
  exerciseRowPressed: { opacity: 0.6 },
  exerciseName: { fontSize: 16,lineHeight:24,letterSpacing:-0.32, includeFontPadding:false, fontFamily: 'Pretendard-SemiBold', color: '#535353', flex: 1 },
  exerciseRight: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  exerciseScore: { fontSize: 20,lineHeight:28,letterSpacing:-0.4, fontFamily: 'Pretendard-SemiBold', color: '#1F1F1F' },
  chevron: { fontSize: 18, color: '#9CA3AF', fontFamily: 'Pretendard-SemiBold' },
  empty: { marginTop: 18 },
  emptyBody: { marginTop: 6 },
  actions: { marginTop: 18 },
  homeButton: { marginTop: 10 },
  statusTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  statusBody: { marginTop: 6 },
  retry: { marginTop: 12 },
});
