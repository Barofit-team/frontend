import { ScreenBackground } from '@/components/ScreenBackground';
import { GradientFill } from '@/components/workout-preparation/GradientFill';
/**
 * 월간 운동기록 (하단 '기록' 탭)
 *
 * 진입: 하단 탭 '기록' — 탭 화면이라 뒤로가기 버튼은 두지 않습니다
 *  - 이전/다음 달, 연도·월 선택(휠) → 해당 월 상태 갱신, 선택 날짜는 오늘(그 달이면) 또는 1일
 *  - 날짜 선택 → 일일 운동일지 목록 초기화 + 맨 위로 이동 후 첫 4개 표시
 *  - 목록 하단 도달 → 4개씩 추가, 마지막 기록 이후에는 더 불러오지 않음
 *  - 다른 탭·화면에서 돌아오면(포커스) 보고 있던 월의 달력과 선택 날짜의 일지를 다시 조회
 *  - 리포트 보기 → 그 카드의 실제 sessionId로 F01(workout-result)을 엽니다. 미실행 계획(sessionId 없음)은 안내만 합니다.
 *  - '오늘'은 서버와 같은 한국 시간(KST) 기준 날짜입니다 (기기 시간대와 무관)
 *
 * 데이터: services/workoutRecordService.ts (Report API — GET /api/v1/reports/calendar, /api/v1/reports/dates/{date})
 */
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ListRenderItem,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { Image } from 'expo-image';
import { useFonts } from 'expo-font';
import { DesignFonts } from '@/constants/designTokens';
import {
  addMonths,
  buildMonthOptions,
  defaultSelectedDateOf,
  formatYearMonth,
  isSameYearMonth,
  yearMonthOf,
  type YearMonth,
} from '@/components/workout-records/calendar';
import { DailyRecordCard, RecordDateHeading } from '@/components/workout-records/DailyRecordCard';
import { MonthlyCalendar } from '@/components/workout-records/MonthlyCalendar';
import { MonthPickerModal } from '@/components/workout-records/MonthPickerModal';
import { RecordColors } from '@/components/workout-records/palette';
import { useDailyWorkoutRecords } from '@/hooks/useDailyWorkoutRecords';
import { useMonthlyWorkoutStatus } from '@/hooks/useMonthlyWorkoutStatus';
import { toKstDateString } from '@/services/postureScoreService';
import { toIsoDateString } from '@/services/weeklyPlanService';
import { DAILY_RECORD_PAGE_SIZE } from '@/services/workoutRecordService';
import { useWorkoutResultStore } from '@/stores/useWorkoutResultStore';
import type { DailyWorkoutRecord } from '@/types/workoutRecord';

export default function MonthlyWorkoutRecordsScreen() {
  const { date: requestedDate } = useLocalSearchParams<{ date?: string }>();
  const insets = useSafeAreaInsets();
  const [fontsLoaded, fontError] = useFonts({ [DesignFonts.semibold]: require('@/assets/fonts/Pretendard-SemiBold.otf'), [DesignFonts.regular]: require('@/assets/fonts/Pretendard-Regular.otf') });
  const semi = fontsLoaded ? styles.semibold : undefined;
  // 서버(KST)와 같은 기준의 오늘. 달력 계산용 Date는 그 날짜의 기기 자정으로 만듭니다
  const [todayKey] = useState(() => toKstDateString(new Date().toISOString()) ?? toIsoDateString(new Date()));
  const today = useMemo(() => {
    const [year, month, day] = todayKey.split('-').map(Number);
    return new Date(year, month - 1, day);
  }, [todayKey]);

  const [yearMonth, setYearMonth] = useState<YearMonth>(() => yearMonthOf(today));
  const [selectedDate, setSelectedDate] = useState(todayKey);
  const [pickerVisible, setPickerVisible] = useState(false);
  useEffect(() => {
    if (!requestedDate || !/^\d{4}-\d{2}-\d{2}$/.test(requestedDate)) return;
    const [year, month, day] = requestedDate.split('-').map(Number);
    const date = new Date(year, month - 1, day);
    if (toIsoDateString(date) !== requestedDate) return;
    setYearMonth(yearMonthOf(date));
    setSelectedDate(requestedDate);
  }, [requestedDate]);
  const listRef = useRef<FlatList<DailyWorkoutRecord>>(null);

  const {
    statuses,
    isLoading: isCalendarLoading,
    error: calendarError,
    retry: retryCalendar,
    refresh: refreshCalendar,
  } = useMonthlyWorkoutStatus(yearMonth);
  const { records, hasNext, isLoading, error, loadMore, retry, refresh: refreshRecords } =
    useDailyWorkoutRecords(selectedDate);
  const monthOptions = useMemo(() => buildMonthOptions(yearMonth), [yearMonth]);

  // 탭에 들어올 때마다 최신 기록으로 다시 조회 (운동 완료 후 돌아온 경우 등).
  // 두 refresh는 안정적인 함수라 포커스될 때만 실행되고, 이미 같은 요청이 진행 중이면 무시합니다.
  // 첫 진입 때는 각 훅의 마운트 조회가 먼저 시작되므로 여기서 중복 요청이 나가지 않습니다.
  useFocusEffect(
    useCallback(() => {
      refreshCalendar();
      refreshRecords();
    }, [refreshCalendar, refreshRecords])
  );

  // 날짜가 바뀌면 목록을 맨 위로
  useEffect(() => {
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, [selectedDate]);

  const changeMonth = useCallback(
    (next: YearMonth) => {
      setYearMonth(next);
      setSelectedDate(defaultSelectedDateOf(next, today));
    },
    [today]
  );

  // 오늘 버튼: 보고 있는 월이 오늘이 있는 달이 아니거나, 그 달이어도 오늘이 아닌 날짜를 보고 있을 때만 노출
  const isOnToday = isSameYearMonth(yearMonth, yearMonthOf(today)) && selectedDate === todayKey;
  const goToToday = useCallback(() => changeMonth(yearMonthOf(today)), [changeMonth, today]);

  const handlePressReport = useCallback((record: DailyWorkoutRecord) => {
    // 미실행 계획은 운동 세션이 없어 리포트가 없습니다 (임의 sessionId로 이동하지 않음)
    if (!record.sessionId) {
      Alert.alert('리포트 보기', '실행하지 않은 계획이라 리포트가 없어요.');
      return;
    }
    useWorkoutResultStore.getState().openApiSession(record.sessionId, 'record', record.date);
    router.push('/workout-result', { dangerouslySingular: true });
  }, []);

  const renderItem: ListRenderItem<DailyWorkoutRecord> = useCallback(
    ({ item }) => (
      <View style={styles.itemWrap}>
        <DailyRecordCard record={item} onPressReport={handlePressReport} />
      </View>
    ),
    [handlePressReport]
  );

  const header = (
    <>
      <View style={styles.calendarSection}>
        <GradientFill from="#F0F5FF" to="#FFFFFF" style={styles.calendarGradient} />
        <View style={styles.monthRow}>
          <View style={styles.monthControls}>
            <Pressable accessibilityRole="button" accessibilityLabel="이전 달"
              onPress={() => changeMonth(addMonths(yearMonth, -1))} style={styles.monthArrow}>
              <Image source={monthChevron} style={[styles.monthIcon, styles.flip]} accessible={false} />
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={`${formatYearMonth(yearMonth)}, 연도와 월 선택`}
              onPress={() => setPickerVisible(true)}>
              <Text style={[styles.monthLabel, semi]}>{formatYearMonth(yearMonth)}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="다음 달"
              onPress={() => changeMonth(addMonths(yearMonth, 1))} style={styles.monthArrow}>
              <Image source={monthChevron} style={styles.monthIcon} accessible={false} />
            </Pressable>
          </View>
          {!isOnToday && (
            <Pressable accessibilityRole="button" accessibilityLabel="오늘로 돌아가기"
              onPress={goToToday} style={({ pressed }) => [styles.todayButton, pressed && styles.pressed]}>
              <Text style={[styles.todayButtonText, semi]}>오늘</Text>
            </Pressable>
          )}
        </View>

        <MonthlyCalendar
          yearMonth={yearMonth}
          statuses={statuses}
          selectedDate={selectedDate}
          todayKey={todayKey}
          onSelectDate={setSelectedDate}
          onSwipeMonth={(direction) => changeMonth(addMonths(yearMonth, direction))}
        />

        {(isCalendarLoading || calendarError) && (
          <View style={styles.calendarStatus}>
            {calendarError ? (
              <Pressable accessibilityRole="button" onPress={retryCalendar} hitSlop={8}>
                <Text style={styles.retryText}>{calendarError} 다시 시도</Text>
              </Pressable>
            ) : <ActivityIndicator color={RecordColors.textSecondary} accessibilityLabel="운동 달력을 불러오는 중" />}
          </View>
        )}
      </View>
    </>
  );

  const empty = isLoading ? (
    <ActivityIndicator style={styles.loading} color={RecordColors.textSecondary} />
  ) : (
    <View style={[styles.itemWrap, styles.emptyPanel]}>
      <View style={styles.emptyHeading}><RecordDateHeading date={selectedDate} /></View>
      <View style={styles.emptyCard}>
        <Text style={[styles.emptyText, fontsLoaded && styles.regular]}>
          {error ?? '해당 날짜의 운동 기록이 없어요'}
        </Text>
        {error && (
          <Pressable accessibilityRole="button" onPress={retry} hitSlop={8}>
            <Text style={styles.retryText}>다시 시도</Text>
          </Pressable>
        )}
      </View>
    </View>
  );

  const footer =
    records.length === 0 ? undefined : isLoading ? (
      <ActivityIndicator style={styles.loading} color={RecordColors.textSecondary} />
    ) : error ? (
      <Pressable accessibilityRole="button" onPress={retry} hitSlop={8} style={styles.footer}>
        <Text style={styles.retryText}>{error} 다시 시도</Text>
      </Pressable>
    ) : !hasNext && records.length > DAILY_RECORD_PAGE_SIZE ? (
      <Text style={[styles.footer, styles.footerText]}>마지막 기록이에요</Text>
    ) : undefined;

  if (!fontsLoaded && !fontError) return <View style={styles.safeArea} />;

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <ScreenBackground />
      <StatusBar style="dark" />

      <FlatList
        ref={listRef}
        style={styles.list}
        data={records}
        keyExtractor={(item) => item.id}
        renderItem={renderItem}
        ListHeaderComponent={header}
        ListEmptyComponent={empty}
        ListFooterComponent={footer}
        onEndReached={loadMore}
        onEndReachedThreshold={0.3}
        contentContainerStyle={[styles.listContent, { paddingBottom: tabBarClearance(insets.bottom) }]}
        showsVerticalScrollIndicator={false}
      />

      <MonthPickerModal
        visible={pickerVisible}
        value={yearMonth}
        options={monthOptions}
        onClose={() => setPickerVisible(false)}
        onConfirm={(next) => {
          setPickerVisible(false);
          changeMonth(next);
        }}
      />
    </SafeAreaView>
  );
}

const SCREEN_PADDING = 16;
const monthChevron = require('@/assets/images/records/calendar-chevron.svg');
/** 플로팅 하단 탭(높이 66, 하단 여백 max(inset,12)+4)에 마지막 카드가 가리지 않도록 */
function tabBarClearance(bottomInset: number) {
  return Math.max(bottomInset, 12) + 4 + 66 + 24;
}

const styles = StyleSheet.create({
  regular: { fontFamily: DesignFonts.regular },
  semibold: { fontFamily: DesignFonts.semibold, fontWeight: 'normal' },
  monthIcon: { width: 24, height: 24 },
  monthControls: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  safeArea: { flex: 1, backgroundColor: '#F2F2F4' },
  list: { flex: 1 },
  listContent: { flexGrow: 1 },
  calendarSection: {
    backgroundColor: RecordColors.background,
    paddingHorizontal: SCREEN_PADDING,
    overflow: 'hidden',
    borderBottomLeftRadius: 16,
    borderBottomRightRadius: 16,
    paddingBottom: 16,
  },
  calendarGradient: { bottom: '72.449%' },
  monthRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: 74,
    marginBottom: 16,
  },
  monthArrow: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  flip: { transform: [{ rotate: '180deg' }] },
  todayButton: {
    height: 42,
    paddingHorizontal: 8,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E5E5E5',
    backgroundColor: '#F2F2F4',
    alignItems: 'center',
    justifyContent: 'center',
  },
  todayButtonText: { fontSize: 16, lineHeight: 24, letterSpacing: -0.32, color: RecordColors.dayText },
  monthLabel: {
    fontSize: 24,
    lineHeight: 32,
    letterSpacing: -0.48,
    fontWeight: '600',
    color: RecordColors.text,
  },
  itemWrap: { marginHorizontal: SCREEN_PADDING, marginTop: 16 },
  emptyPanel: { padding: 15, gap: 24, borderRadius: 8, borderWidth: 1, borderColor: '#FFFFFF', backgroundColor: '#FFFFFFE6' },
  emptyHeading: { minHeight: 26, justifyContent: 'center' },
  emptyCard: { minHeight: 126, backgroundColor: '#FAFAFA', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4, alignItems: 'center', justifyContent: 'center', gap: 8 },
  emptyText: { fontSize: 14, lineHeight: 22, letterSpacing: -0.28, color: RecordColors.dayText, textAlign: 'center' },
  retryText: { fontSize: 13, fontWeight: '600', color: RecordColors.text, textDecorationLine: 'underline' },
  loading: { marginVertical: 20 },
  footer: { marginTop: 16, alignSelf: 'center' },
  calendarStatus: { marginTop: 12, minHeight: 20, alignItems: 'center', justifyContent: 'center' },
  footerText: { fontSize: 12, color: RecordColors.textSecondary },
  pressed: { opacity: 0.6 },
});
