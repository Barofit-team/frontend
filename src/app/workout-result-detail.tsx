import { useFonts } from 'expo-font';
import { Image } from 'expo-image';
import { reportTheme } from '@/components/workout-result/reportTheme';
import { ComparisonChip } from '@/components/workout-result/ComparisonChip';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Card } from '@/components/ui/Card';
import { ExerciseDetailBarChart } from '@/components/workout-result/ExerciseDetailBarChart';
import { formatScore } from '@/components/workout-result/format';
import { resultStyles } from '@/components/workout-result/resultStyles';
import { useExerciseScoreHistory } from '@/hooks/useExerciseScoreHistory';

function parseStringArray(raw: string | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string' && v.length > 0) : [];
  } catch {
    return [];
  }
}

export default function WorkoutResultDetailScreen() {
  const insets = useSafeAreaInsets();
  useFonts({'Pretendard-SemiBold':require('../../assets/fonts/Pretendard-SemiBold.otf'),'Pretendard-Regular':require('../../assets/fonts/Pretendard-Regular.otf')});
  const params = useLocalSearchParams<{
    reportDate?: string;
    exerciseId?: string;
    exerciseName?: string;
    completedSets?: string;
    completedReps?: string;
    durationSeconds?: string;
    score?: string;
    feedbackMessages?: string;
    goodFeedback?: string;
    improvementFeedback?: string;
    nextGoal?: string;
    isApiMode?: string;
  }>();

  const exerciseId = params.exerciseId ?? '';
  const exerciseName = params.exerciseName ?? '운동 상세';
  const completedSets = Number(params.completedSets ?? 0) || 0;
  const completedReps = Number(params.completedReps ?? 0) || 0;
  const durationSeconds = Number(params.durationSeconds ?? 0) || 0;
  const parsedScore = params.score !== undefined && params.score !== '' ? Number(params.score) : undefined;
  const todayScore = parsedScore !== undefined && Number.isFinite(parsedScore) ? parsedScore : undefined;
  const isApiMode = params.isApiMode === '1';

  const { postureScore, isLoading, error } = useExerciseScoreHistory(isApiMode && exerciseId ? exerciseId : null, exerciseName,30);
  const history = postureScore?.history ?? [];
  const previousPoint = params.reportDate ? history.filter(p=>p.date<params.reportDate!).at(-1) : undefined;
  const delta =
    todayScore !== undefined && previousPoint !== undefined
      ? Math.round(todayScore) - Math.round(previousPoint.score)
      : undefined;

  const feedbackList = parseStringArray(params.feedbackMessages);
  const fallbackMessages = [params.improvementFeedback, params.goodFeedback, params.nextGoal].filter(
    (msg): msg is string => typeof msg === 'string' && msg.trim().length > 0
  );
  const messages = feedbackList.length > 0 ? feedbackList : fallbackMessages;

  const todayIso = params.reportDate ?? '';
  const todayFormatted = todayIso ? todayIso.replaceAll('-', '.') : '날짜 미확인';
  const volumeText =
    completedReps > 0 ? `${completedReps}회` : durationSeconds > 0 ? `${durationSeconds}초` : '0회';

  return (
    <View style={styles.backdrop}>
      <Pressable style={StyleSheet.absoluteFill} onPress={()=>router.back()} accessibilityLabel="종목 리포트 닫기"/>
      <View style={styles.sheet} accessibilityViewIsModal>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={styles.header}>
        <View style={{flex:1}}>
          <Text style={styles.title}>{exerciseName}</Text>
          <Text style={styles.subtitle}>{completedSets}세트 · {volumeText} · {todayFormatted} 수행</Text>
        </View>
        <Pressable onPress={()=>router.back()} accessibilityRole="button" accessibilityLabel="닫기"
          style={({pressed})=>[{width:44,height:44},pressed&&{opacity:0.65}]}>
          <Image source={require('../../assets/images/home/navigation/picker-close.svg')} style={{width:44,height:44}}/>
        </Pressable>
      </View>
      <ScrollView style={styles.scroll} contentContainerStyle={[styles.content,{paddingBottom:Math.max(insets.bottom,16)}]} showsVerticalScrollIndicator={false}>
        <View style={styles.cards}>
          <Card style={reportTheme.card}>
            <Text style={styles.cardLabel}>종목 자세 점수</Text>
            <View style={styles.scoreRow}>
              <View style={styles.scoreValueWrap}>
                <Text style={styles.scoreValue}>{todayScore !== undefined ? formatScore(todayScore) : '-'}</Text>
                <Text style={styles.scoreMax}>/100</Text>
              </View>
              {todayScore!==undefined&&!isLoading&&!error&&<ComparisonChip delta={delta} detail/>}
            </View>
          </Card>

          <ExerciseDetailBarChart
            todayScore={todayScore}
            todayDate={todayIso}
            previousScore={previousPoint?.score}
            previousDate={previousPoint?.date}
          />

          <View style={styles.feedbackBorder}>
          <View style={styles.feedbackCard}>
            <View style={styles.feedbackHeader}>
              <Image source={require('../../assets/images/report/assistant.svg')} style={{width:20,height:20}}/>
              <Text style={styles.feedbackTitle}>AI 자세 피드백</Text>
            </View>
            {messages.length > 0 ? (
              <View style={styles.bubbleList}>
                {messages.map((msg, idx) => (
                  <View key={`${idx}-${msg}`} style={styles.bubble}>
                    <Text style={styles.bubbleText}>{msg}</Text>
                  </View>
                ))}
              </View>
            ) : (
              <View style={styles.bubble}>
                <Text style={styles.bubbleText}>기록된 자세 교정 피드백이 아직 없어요.</Text>
              </View>
            )}
          </View>
          </View>
        </View>
      </ScrollView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop:{flex:1,backgroundColor:'rgba(0,0,0,0.6)',justifyContent:'flex-end'},
  sheet:{height:'92%',backgroundColor:'#FAFAFA',borderTopLeftRadius:16,borderTopRightRadius:16,paddingTop:24,overflow:'hidden'},
  header:{flexDirection:'row',alignItems:'flex-start',paddingHorizontal:16,gap:16,paddingBottom:16},
  scroll: { flex: 1 },
  content: { paddingHorizontal: 16, paddingTop: 0 },
  backButton: {
    width: 44,
    height: 44,
    borderRadius: 8,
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
  title: { lineHeight:32, fontSize: 24, fontFamily: 'Pretendard-SemiBold', color: '#1F1F1F', letterSpacing: -0.48, includeFontPadding:false },
  subtitle: { marginTop:8,fontSize:14,lineHeight:22,letterSpacing:-0.28,fontFamily:'Pretendard-Regular',color:'#535353',includeFontPadding:false },
  cards: { marginTop: 0, gap: 8 },
  cardLabel: { fontSize: 16, lineHeight:24, letterSpacing:-0.32, includeFontPadding:false, fontFamily: 'Pretendard-SemiBold', color: '#727272' },
  scoreRow: { marginTop: 4, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  scoreValueWrap: { flexDirection: 'row', alignItems: 'baseline', gap: 4 },
  scoreValue: { fontSize: 56, lineHeight:72, includeFontPadding:false, fontFamily: 'Pretendard-SemiBold', color: '#1F1F1F', letterSpacing: -1 },
  scoreMax: { fontSize: 20, lineHeight:28, fontFamily: 'Pretendard-SemiBold', color: '#727272' },
  deltaBadge: { backgroundColor: '#DBEAFE', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 10 },
  deltaBadgeDown: { backgroundColor: '#F3F4F6' },
  deltaText: { fontSize: 13, fontFamily: 'Pretendard-SemiBold', color: '#1D4ED8' },
  deltaTextDown: { color: '#535353' },
  feedbackBorder: {
    borderRadius:8, padding:2,
    backgroundImage:'linear-gradient(315deg, #DCE9FF 0%, #90B7FF 100%)',
  },
  feedbackCard: {
    borderRadius: 6,
    backgroundColor: '#F0F5FF',
    paddingHorizontal:14,paddingVertical:10,
  },
  feedbackHeader: { flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 12 },
  feedbackIcon: { fontSize: 16, color: '#2563EB', fontFamily: 'Pretendard-SemiBold' },
  feedbackTitle: { fontSize: 16, lineHeight:24, letterSpacing:-0.32, fontFamily: 'Pretendard-SemiBold', color: '#2060DF' },
  bubbleList: { gap: 8, alignItems: 'flex-start' },
  bubble: {
    backgroundColor: '#FFFFFF',
    borderRadius: 8, borderTopLeftRadius:0,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: '#DCE9FF',
  },
  bubbleText: { fontSize: 16, lineHeight: 24, color: '#113782', letterSpacing:-0.32, fontFamily: 'Pretendard-Regular' },
});
