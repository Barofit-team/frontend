import AsyncStorage from '@react-native-async-storage/async-storage';
import { ScreenBackground } from '@/components/ScreenBackground';
import { StopWorkoutSheet } from '@/components/home/StopWorkoutSheet';
import { router, useFocusEffect, useIsFocused } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { RecommendationCard } from '@/components/home/RecommendationCard';
import { RoutineBrowseSection } from '@/components/home/RoutineBrowseSection';
import {
  exerciseSummary,
  homeRoutineTarget,
  pickRecommendation,
  nextRecommendation,
  recommendationNotice,
  type HomeRoutineRequest,
} from '@/components/home/homeRoutineState';
import { RoutinePickerSheet } from '@/components/home/RoutinePickerSheet';
import { useTodayDate } from '@/hooks/useTodayDate';
import { WeeklyGoalIndicator } from '@/components/home/WeeklyGoalIndicator';
import { WeeklyGoalNotice } from '@/components/home/WeeklyGoalNotice';
import { DesignFonts, Palette } from '@/constants/designTokens';
import { useFonts } from 'expo-font';
import { loadEditedRoutines, type EditedRoutineEntry } from '@/services/editedRoutineStorage';
import { abandonLocalWorkout, flushWorkoutQueue, getResumableWorkout, hasCompletedWorkout } from '@/services/offlineWorkout';
import {
  getRoutineTemplateDetail,
  getWeeklyGoalProgress,
} from '@/services/routineService';
import {
  CATEGORY_LABEL_MAP,
  estimateRoutineMetrics,
  getMondayOfWeek,
  toIsoDateString,
} from '@/services/weeklyPlanService';
import { fetchDailyWorkoutRecords } from '@/services/workoutRecordService';
import type { DailyWorkoutRecord } from '@/types/workoutRecord';
import { getDailyWorkoutState, getWorkoutSession } from '@/services/workoutSessionService';
import { useAuthStore } from '@/stores/useAuthStore';
import { useTodayRoutineStore } from '@/stores/useTodayRoutineStore';
import { useWeeklyPlanStore } from '@/stores/useWeeklyPlanStore';
import { useWorkoutDraftStore } from '@/stores/useWorkoutDraftStore';
import { useWorkoutResultStore } from '@/stores/useWorkoutResultStore';
import type {
  BackendRoutineDetail,
  WeeklyGoalProgress,
} from '@/types/weeklyPlan';

export default function HomeScreen() {
  const { top } = useSafeAreaInsets();
  const isFocused = useIsFocused();
  const [fontsLoaded, fontError] = useFonts({
    [DesignFonts.semibold]: require('@/assets/fonts/Pretendard-SemiBold.otf'),
    [DesignFonts.regular]: require('@/assets/fonts/Pretendard-Regular.otf'),
  });
  const owner = useAuthStore((s) => s.user?.id);
  const nickname = useAuthStore((s) => s.user?.nickname) || '사용자';
  const {
    weekDays,
    selectedDate,
    planItems,
    recommendedRoutines,
    availableRoutines,
    isLoading,
    hasLoaded,
    error,
    recommendationError,
    setSelectedDate,
    loadWeeklyPlan,
  } = useWeeklyPlanStore();
  const draft = useWorkoutDraftStore((s) => s.draft);
  const [progress, setProgress] = useState<WeeklyGoalProgress | null>(null);
  const [dailyDone, setDailyDone] = useState(false);
  const [progressError, setProgressError] = useState(false);
  const [localSnapshot, setLocalSnapshot] =
    useState<BackendRoutineDetail | null>(null);
  const [localError, setLocalError] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [opening, setOpening] = useState(false);
  const [editedState, setEditedState] = useState<{ scope: string; items: EditedRoutineEntry[]; error: boolean }>({ scope: '', items: [], error: false });
  const [completedRecordState, setCompletedRecordState] = useState<{ scope: string; record: DailyWorkoutRecord | null; error: boolean }>({ scope: '', record: null, error: false });
  const [scrollSize, setScrollSize] = useState({ viewport: 0, content: 0 });
  const today = useTodayDate();
  const previousToday = useRef(today);
  // 날짜가 실제로 바뀔 때만 하루 단위 상태(오늘 완료 여부 등)를 초기화한다. 탭 포커스마다 초기화하면
  // 재조회가 끝나기 전까지 화면이 "빈 상태"로 깜빡인다 (아래 useFocusEffect 참고).
  useEffect(() => {
    if (previousToday.current !== today) {
      previousToday.current = today;
      setSelectedDate(today);
      setDailyDone(false);
      setLocalSnapshot(null);
      setLocalError(false);
    }
  }, [today, setSelectedDate]);

  // 계정이 바뀔 때만 이전 사용자의 값이 섞이지 않게 초기화한다 (날짜와 같은 이유로 포커스마다는 하지 않음).
  const previousOwner = useRef(owner);
  useEffect(() => {
    if (previousOwner.current !== owner) {
      previousOwner.current = owner;
      setProgress(null);
      setDailyDone(false);
      setProgressError(false);
      setLocalSnapshot(null);
      setLocalError(false);
    }
  }, [owner]);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      void loadWeeklyPlan();
      if (owner) {
        void hasCompletedWorkout(owner, today).then(done => {
          if (active && useAuthStore.getState().user?.id === owner) setDailyDone(previous => previous || Boolean(done));
        }).catch(() => {});
        void flushWorkoutQueue(owner, () => useAuthStore.getState().user?.id === owner)
          .catch(() => {}).then(() => getDailyWorkoutState())
          .then(state => {
            if (active && state.date === today && useAuthStore.getState().user?.id === owner)
              setDailyDone(previous => previous || state.completed);
          }).catch(() => {});
        void flushWorkoutQueue(owner, () => useAuthStore.getState().user?.id === owner)
          .catch(() => {})
          .then(() => getWeeklyGoalProgress(toIsoDateString(getMondayOfWeek(new Date()))))
          .then((result) => {
            if (active && useAuthStore.getState().user?.id === owner) {
              setProgress(result);
              setProgressError(false);
            }
          })
          .catch(() => {
            if (active) setProgressError(true);
          });
        void getResumableWorkout(owner)
          .then((local) => {
            if (!active || useAuthStore.getState().user?.id !== owner) return;
            const inProgress =
              local &&
              local.session.status !== 'COMPLETED' &&
              local.session.status !== 'ABANDONED';
            if (inProgress) {
              useWorkoutDraftStore.getState().saveDraft(local.draft);
              setLocalSnapshot(local.session.routineSnapshot);
            } else {
              useWorkoutDraftStore.getState().clearDraft();
              setLocalSnapshot(null);
            }
            setLocalError(false);
            void flushWorkoutQueue(owner, () => useAuthStore.getState().user?.id === owner).catch(() => {});
          })
          .catch(() => {
            if (active) setLocalError(true);
          });
      }
      return () => {
        active = false;
      };
    }, [owner, loadWeeklyPlan, today]),
  );

  const [stopVisible,setStopVisible]=useState(false);
  const [stopping,setStopping]=useState(false);
  const stopLock=useRef(false);
  const stopWorkout=async()=>{
    if(stopLock.current||!owner||!draft)return;
    stopLock.current=true;setStopping(true);
    const sessionId=draft.sessionId;
    try {
      await abandonLocalWorkout(owner,sessionId);
      if(useAuthStore.getState().user?.id!==owner)return;
      if(useWorkoutDraftStore.getState().draft?.sessionId===sessionId)useWorkoutDraftStore.getState().clearDraft();
      setLocalSnapshot(null);setStopVisible(false);
      useTodayRoutineStore.getState().resetAllSessions();
      void flushWorkoutQueue(owner,()=>useAuthStore.getState().user?.id===owner).catch(()=>{});
    }catch{Alert.alert('중단하지 못했어요','임시 저장된 운동을 유지했어요. 다시 시도해 주세요.');}
    finally{stopLock.current=false;setStopping(false);}
  };

  const selectedPlan = planItems.find((p) => p.date === selectedDate);
  const editedScope = owner ? `${owner}:${selectedDate}` : '';
  useFocusEffect(useCallback(() => {
    let active = true;
    if (!owner) return;
    void loadEditedRoutines(owner, selectedDate, selectedPlan?.routineSnapshot, selectedPlan ? {
      durationMinutes: selectedPlan.durationMinutes, calories: selectedPlan.calories,
    } : undefined)
      .then(items => { if (active && useAuthStore.getState().user?.id === owner) setEditedState({ scope: editedScope, items, error: false }); })
      .catch(() => {
        if (active && useAuthStore.getState().user?.id === owner) {
          const routine = selectedPlan?.routineSnapshot;
          setEditedState({ scope: editedScope, items: routine?.type === 'USER' ? [{ sourceId: routine.templateId ?? routine.id, routine }] : [], error: true });
        }
      });
    return () => { active = false; };
  }, [owner, selectedDate, selectedPlan, editedScope]));
  const choiceKey = owner ? `home:choice:v1:${owner}` : null;
  const [choice, setChoice] = useState<{ key: string; date: string; id: string } | null>(null);
  useEffect(() => {
    let active = true;
    setChoice(null);
    if (choiceKey) {
      void AsyncStorage.getItem(choiceKey).then(raw => {
        if (!active || !raw) return;
        const saved = JSON.parse(raw);
        if (saved?.date === today && typeof saved.id === 'string') {
          setChoice(current => current ?? { key: choiceKey, date: today, id: saved.id });
        }
      }).catch(() => {}); // Storage is optional. Keep the server's default.
    }
    return () => { active = false; };
  }, [choiceKey, today]);
  const recommendationId = choice && choice.key === choiceKey && choice.date === today ? choice.id : null;
  const recommendation = pickRecommendation(recommendedRoutines, recommendationId);
  const next = nextRecommendation(recommendedRoutines, recommendation?.id);
  const changeRecommendation = () => {
    if (!choiceKey || !next || opening) return;
    const saved = { date: today, id: next.id };
    setChoice({ key: choiceKey, ...saved });
    void AsyncStorage.setItem(choiceKey, JSON.stringify(saved)).catch(() => {});
  };
  const hasDraft = Boolean(!dailyDone && draft && localSnapshot && selectedDate === today);
  const dayCompleted = !hasDraft && (!!progress?.completedDates.includes(selectedDate) || (selectedDate === today && dailyDone));
  // Completed cards display the same actual record as the records tab, never the AI recommendation.
  const weekStart = toIsoDateString(getMondayOfWeek(new Date()));
  const previousDate = !progressError && progress?.weekStart === weekStart
    ? progress.completedDates.filter(date => date >= weekStart && date < today).sort().pop()
    : undefined;
  const [lastWorkout, setLastWorkout] = useState<{ owner: string; date: string; category: string } | null>(null);
  useEffect(() => {
    if (!owner || !previousDate || dailyDone || progress?.completedDates.includes(today)) return;
    if (lastWorkout?.owner === owner && lastWorkout.date === previousDate) return;
    let active = true;
    const loadPrevious = async () => {
      const { items } = await fetchDailyWorkoutRecords(previousDate, 0, 100);
      if (!active) return;
      const sessions = await Promise.all(items.flatMap(record =>
        record.date === previousDate && record.status === 'completed' && record.sessionId
          ? [getWorkoutSession(record.sessionId)] : []
      ));
      const latest = sessions.sort((a, b) =>
        Date.parse(b.endedAt ?? b.startedAt) - Date.parse(a.endedAt ?? a.startedAt)
      )[0];
      const tag = latest?.routineSnapshot?.category;
      if (active && tag && CATEGORY_LABEL_MAP[tag]) {
        setLastWorkout({ owner, date: previousDate, category: CATEGORY_LABEL_MAP[tag] });
      }
    };
    void loadPrevious().catch(() => {}); // 기록 조회 실패 시 기존 주간 안내를 사용한다.
    return () => { active = false; };
  }, [owner, previousDate, dailyDone, progress, today, lastWorkout]);
  const previousCategory = selectedDate === today && lastWorkout && lastWorkout.owner === owner
    && lastWorkout.date === previousDate ? lastWorkout.category : undefined;
  const completedScope = owner ? `${owner}:${selectedDate}` : '';
  const completedRecord = completedRecordState.scope === completedScope ? completedRecordState.record : null;
  useFocusEffect(useCallback(() => {
    let active = true;
    if (!owner || !dayCompleted) return;
    // scope가 completedScope와 다를 때는 completedRecord가 이미 null로 계산되므로(위 참고),
    // 여기서 먼저 비워두지 않아도 된다 — 비워두면 같은 날짜를 보던 중 재조회할 때마다 카드가
    // 깜빡인다. 응답이 오면 그 결과로만 갱신한다.
    void fetchDailyWorkoutRecords(selectedDate, 0, 100)
      .then(page => {
        if (active && useAuthStore.getState().user?.id === owner)
          setCompletedRecordState({ scope: completedScope, record: page.items.find(record => record.date === selectedDate && record.status === 'completed' && Boolean(record.sessionId)) ?? null, error: false });
      })
      .catch(() => {
        if (active && useAuthStore.getState().user?.id === owner)
          setCompletedRecordState({ scope: completedScope, record: null, error: true });
      });
    return () => { active = false; };
  }, [owner, selectedDate, dayCompleted, completedScope]));
  const openCompletedReport = useCallback(() => {
    // completedRecord는 sessionId가 있는 레코드만 들어오므로(위 fetch 필터 참고), 있으면 바로 리포트로
    // 이동한다. 아직 로딩 중이거나(네트워크 지연) 못 찾은 경우에만 기존처럼 기록 탭으로 보낸다.
    if (completedRecord?.sessionId) {
      useWorkoutResultStore.getState().openApiSession(completedRecord.sessionId, 'record', selectedDate);
      router.push('/workout-result', { dangerouslySingular: true });
      return;
    }
    router.push({ pathname: '/record', params: { date: selectedDate } });
  }, [completedRecord, selectedDate]);
  const cardAction = dayCompleted ? '리포트 보기' : hasDraft ? '운동 재개하기' : '오늘의 루틴 보기';
  const snapshot = hasDraft ? localSnapshot : null;
  const cardTitle = dayCompleted ? completedRecord?.routineName : hasDraft ? localSnapshot?.name : recommendation?.title;
  const custom = hasDraft && snapshot?.type === 'USER';
  const count = dayCompleted
    ? completedRecord?.exerciseCount ?? 0
    : snapshot?.exercises.length ?? recommendation?.exerciseCount ?? 0;
  const metrics = dayCompleted
    ? {
        durationMinutes: completedRecord?.durationSeconds && completedRecord.durationSeconds > 0
          ? Math.max(1, Math.round(completedRecord.durationSeconds / 60)) : 0,
        calories: completedRecord?.estimatedKcal ?? null,
      }
    : hasDraft && localSnapshot
      ? estimateRoutineMetrics(localSnapshot)
      : recommendation;
  const editedRoutines = (editedScope && editedState.scope === editedScope ? editedState.items : [])
    .filter(entry => !hasDraft || entry.routine.id !== localSnapshot?.id);

  const openRoutine = async (request: HomeRoutineRequest) => {
    if (opening) return;
    const expectedOwner = owner;
    setOpening(true);
    try {
      const target = homeRoutineTarget(request, recommendation, hasDraft ? localSnapshot : null);
      const detail = target.snapshot ?? (target.templateId ? await getRoutineTemplateDetail(target.templateId) : null);
      if (useAuthStore.getState().user?.id !== expectedOwner) return;
      if (!detail)
        throw new Error('표시할 루틴이 없어요. 다른 루틴을 선택해 주세요.');
      useTodayRoutineStore
        .getState()
        .setPlan(
          detail,
          selectedDate,
          target.origin,
          request.kind === 'edited'
            ? editedRoutines.find(entry => entry.routine.id === detail.id)?.metrics
            : request.kind === 'catalog'
              ? { durationMinutes: request.item.durationMinutes, calories: request.item.calories }
              : !hasDraft && recommendation
                ? { durationMinutes: recommendation.durationMinutes, calories: recommendation.calories }
                : null,
        );
      // Keep the catalogue open behind details, hidden while home is unfocused.
      // Edited routines and the home recommendation return directly to home.
      setPickerOpen(request.kind === 'catalog');
      router.push('/today-routine', { dangerouslySingular: true });
    } catch (e) {
      Alert.alert(
        '루틴을 열지 못했어요',
        e instanceof Error ? e.message : '잠시 후 다시 시도해 주세요.',
      );
    } finally {
      setOpening(false);
    }
  };

  if (!fontsLoaded && !fontError) return <View style={styles.safeArea} />;
  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <ScreenBackground fullHeight={!dayCompleted} />
      <View pointerEvents="none" style={[styles.statusBackground, { height: top }]} />
      <StatusBar style="dark" />
        <View style={styles.calendar}>
          <WeeklyGoalIndicator progress={progress} />
          <WeeklyGoalNotice owner={owner} progress={progress} />
          {progressError && (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setProgressError(false);
                if (owner)
                  void getWeeklyGoalProgress(
                    toIsoDateString(getMondayOfWeek(new Date())),
                  )
                    .then(setProgress)
                    .catch(() => setProgressError(true));
              }}
            >
              <Text style={styles.progressError}>
                완료 기록을 불러오지 못했어요 · 다시 시도
              </Text>
            </Pressable>
          )}
          <View style={styles.days}>
            {weekDays.map((day) => {
              const selected = selectedDate === day.date;
              const completed = Boolean(progress?.completedDates.includes(day.date) || (day.date === today && dailyDone));
              const selectable = day.date === today || (day.date < today && completed);
              return (
                <Pressable
                  key={day.date}
                  accessibilityRole="button"
                  accessibilityLabel={`${day.dayLabel}요일 ${day.dateNumber}일${completed ? ', 운동 완료' : ''}`}
                  accessibilityState={{ selected, disabled: !selectable }}
                  disabled={!selectable}
                  onPress={() => setSelectedDate(day.date)}
                  style={[styles.day, selected && styles.daySelected]}
                >
                  <Text style={[styles.dayLabel, (selected || completed) && styles.dayLabelActive, fontsLoaded && styles.font]}>{day.dayLabel}</Text>
                  <Text style={[styles.dayNumber, selected && styles.dayNumberActive, completed && styles.dayNumberCompleted, fontsLoaded && styles.font]}>{day.dateNumber}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>

      <ScrollView
        style={styles.scroll}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.content}
        scrollEnabled={scrollSize.content > scrollSize.viewport + 1}
        bounces={false}
        overScrollMode="never"
        onLayout={({ nativeEvent: { layout } }) => setScrollSize(previous => previous.viewport === layout.height ? previous : { ...previous, viewport: layout.height })}
        onContentSizeChange={(_, height) => setScrollSize(previous => previous.content === height ? previous : { ...previous, content: height })}
      >
        {!dayCompleted && (
          <View style={styles.greeting}>
            <Text style={[styles.greetingText, fontsLoaded && styles.font]}>{nickname}님,{'\n'}오늘 운동 어떻게 할까요?</Text>
          </View>
        )}
        <View style={styles.body}>
          {localError && (
            <Text style={styles.progressError}>
              저장한 운동을 확인하지 못했어요. 앱을 다시 열어 확인해 주세요.
            </Text>
          )}
          <RecommendationCard
            heading={dayCompleted ? '오늘의 운동' : custom ? '사용자 지정 루틴' : 'AI 추천 루틴'}
            title={!dayCompleted && !hasDraft && isLoading && !hasLoaded ? null : cardTitle}
            action={cardAction}
            badge={dayCompleted ? '운동 완료' : hasDraft ? '진행 중' : undefined}
            count={count}
            minutes={metrics?.durationMinutes ?? 0}
            calories={metrics?.calories ?? null}
            busy={opening}
            completed={dayCompleted}
            paused={hasDraft}
            onStop={() => { setStopVisible(true); }}
            onPress={dayCompleted ? openCompletedReport : () => void openRoutine({ kind: 'main' })}
            subtitle={!dayCompleted && !hasDraft ? exerciseSummary(recommendation) : null}
            onNext={choiceKey && next && selectedDate === today && !hasDraft && !dayCompleted
              ? changeRecommendation : undefined}
            focused={isFocused}
            notice={dayCompleted ? '오늘 운동을 완료했어요. 고생하셨어요!' : hasDraft
              ? '오늘 진행 중인 루틴이 있어요.'
              : recommendationNotice(progressError ? null : progress, recommendation?.category, previousCategory)}
          >
            {dayCompleted ? (
              <View style={styles.empty}>
                <Text style={styles.muted}>
                  {completedRecordState.scope === completedScope && completedRecordState.error
                    ? '운동 기록을 불러오지 못했어요. 기록 화면에서 다시 확인해 주세요.'
                    : '완료한 운동 기록은 기록 화면에서 확인할 수 있어요.'}
                </Text>
              </View>
            ) : isLoading && !hasLoaded ? (
              <View style={styles.empty}>
                <ActivityIndicator color="#2460E8" />
                <Text style={styles.muted}>루틴을 불러오고 있어요.</Text>
              </View>
            ) : (
              <View style={styles.empty}>
                <Text style={styles.emptyTitle}>
                  {recommendationError
                    ? '루틴을 불러오지 못했어요'
                    : '지금 추천할 수 있는 루틴이 없어요'}
                </Text>
                <Text style={styles.muted}>
                  {recommendationError ??
                    '다른 루틴에서 직접 선택할 수 있어요.'}
                </Text>
                {recommendationError && (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => void loadWeeklyPlan()}
                    style={styles.retry}
                  >
                    <Text style={styles.blue}>다시 시도</Text>
                  </Pressable>
                )}
              </View>
            )}
          </RecommendationCard>
          <RoutineBrowseSection
            routines={editedRoutines}
            busy={opening}
            error={Boolean(error) || (editedState.scope === editedScope && editedState.error)}
            onBrowse={() => { setPickerOpen(true); }}
            onOpen={routine => { void openRoutine({ kind: 'edited', routine }); }}
          />
        </View>
      </ScrollView>
      <RoutinePickerSheet
        visible={pickerOpen && isFocused}
        routines={availableRoutines}
        loading={isLoading && !hasLoaded}
        busy={opening}
        onClose={() => setPickerOpen(false)}
        onSelect={(item) => void openRoutine({ kind: 'catalog', item })}
      />
      <StopWorkoutSheet visible={stopVisible} busy={stopping} onClose={()=>{if(!stopping)setStopVisible(false)}} onStop={()=>void stopWorkout()}/>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  statusBackground: { position: 'absolute', left: 0, right: 0, top: 0, backgroundColor: Palette.white },
  safeArea: { flex: 1, backgroundColor: Palette.white },
  scroll: { flex: 1, marginTop: -16 },
  content: { paddingTop: 16, paddingBottom: 126 },
  calendar: {
    backgroundColor: Palette.white,
    zIndex: 1,
    borderBottomLeftRadius: 16,
    borderBottomRightRadius: 16,
    padding: 16,
  },
  font: { fontFamily: DesignFonts.semibold, fontWeight: 'normal' },
  blue: { color: '#2460E8', fontWeight: '600' },
  days: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginTop: 16,
  },
  day: {
    width: 44,
    minHeight: 70,
    alignItems: 'center',
    padding: 4,
    gap: 4,
    borderRadius: 999,
  },
  daySelected: { backgroundColor: Palette.gray100 },
  dayLabel: { width: 36, textAlign: 'center', fontSize: 14, lineHeight: 22, color: '#B8B8B8', fontWeight: '600', letterSpacing: -0.28, includeFontPadding: false },
  dayNumber: { width: 36, height: 36, paddingVertical: 6, textAlign: 'center', fontSize: 16, lineHeight: 24, fontWeight: '600', color: '#959595', letterSpacing: -0.32, includeFontPadding: false },
  dayLabelActive: { color: Palette.gray600 },
  dayNumberActive: { color: Palette.gray700 },
  dayNumberCompleted: { color: Palette.blue700, backgroundColor: Palette.blue200, borderRadius: 999 },
  greeting: { marginTop: -16, paddingTop: 24, paddingBottom: 8, paddingHorizontal: 24, backgroundImage: 'linear-gradient(to bottom, #FFFFFF 39.773%, #FFFFFF00 100%)' },
  greetingText: { fontSize: 20, lineHeight: 28, letterSpacing: -0.4, color: Palette.gray700, fontWeight: '600', includeFontPadding: false },
  body: { paddingHorizontal: 8, paddingVertical: 16, gap: 10 },
  empty: { alignItems: 'center', paddingVertical: 24, gap: 12 },
  emptyTitle: {
    fontSize: 15,
    color: '#333333',
    fontWeight: '600',
    textAlign: 'center',
  },
  muted: {
    color: '#777777',
    fontSize: 13,
    lineHeight: 20,
    textAlign: 'center',
  },
  retry: { padding: 10 },
  progressError: {
    color: '#777777',
    fontSize: 11,
    marginTop: 8,
    lineHeight: 16,
  },
});
