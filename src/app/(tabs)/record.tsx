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
  formatMonthDay,
  formatYearMonth,
  isSameYearMonth,
  yearMonthOf,
  type YearMonth,
} from '@/components/workout-records/calendar';
import { DailyRecordCard } from '@/components/workout-records/DailyRecordCard';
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
  const [fontsLoaded] = useFonts({ [DesignFonts.semibold]: require('@/assets/fonts/Pretendard-SemiBold.otf'), [DesignFonts.regular]: require('@/assets/fonts/Pretendard-Regular.otf') });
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
    ({ item, index }) => (
      <View style={[styles.itemWrap, styles.recordPanel, index === records.length - 1 && styles.recordPanelEnd]}>
        <DailyRecordCard record={item} onPressReport={handlePressReport} />
      </View>
    ),
    [handlePressReport, records.length]
  );

  const header = (
    <>
      <View style={styles.calendarSection}>
        <View style={styles.monthRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${formatYearMonth(yearMonth)}, 연도와 월 선택`}
            hitSlop={8}
            onPress={() => setPickerVisible(true)}
            style={({ pressed }) => pressed && styles.pressed}>
            <Text style={[styles.monthLabel, semi]}>{formatYearMonth(yearMonth)}</Text>
          </Pressable>
          <View style={styles.monthControls}>
          {!isOnToday && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="오늘로 돌아가기"
              hitSlop={8}
              onPress={goToToday}
              style={({ pressed }) => [styles.todayButton, pressed && styles.pressed]}>
              <Text style={[styles.todayButtonText, semi]}>오늘</Text>
            </Pressable>
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="이전 달"
            hitSlop={8}
            onPress={() => changeMonth(addMonths(yearMonth, -1))}
            style={({ pressed }) => [styles.monthArrow, pressed && styles.pressed]}>
            <View style={styles.flip}>
              <Image source={require('@/assets/images/records/month-chevron.svg')} style={styles.monthIcon} contentFit="contain" accessible={false} />
            </View>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="다음 달"
            hitSlop={8}
            onPress={() => changeMonth(addMonths(yearMonth, 1))}
            style={({ pressed }) => [styles.monthArrow, pressed && styles.pressed]}>
            <Image source={require('@/assets/images/records/month-chevron.svg')} style={styles.monthIcon} contentFit="contain" accessible={false} />
          </Pressable>
          </View>
        </View>

        <MonthlyCalendar
          yearMonth={yearMonth}
          statuses={statuses}
          selectedDate={selectedDate}
          todayKey={todayKey}
          onSelectDate={setSelectedDate}
          onSwipeMonth={(direction) => changeMonth(addMonths(yearMonth, direction))}
        />

        {/* 탭 재진입 때마다 재조회하며 로딩/오류가 나타났다 사라지는데, 높이를 고정해 그 아래
            내용이 들썩이지 않게 한다 */}
        <View style={styles.calendarStatus}>
          {isCalendarLoading && !calendarError ? (
            <ActivityIndicator
              color={RecordColors.textSecondary}
              accessibilityLabel="운동 달력을 불러오는 중"
            />
          ) : calendarError ? (
            <Pressable accessibilityRole="button" onPress={retryCalendar} hitSlop={8}>
              <Text style={styles.retryText}>{calendarError} 다시 시도</Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      <View style={styles.sectionHeading}>
        <Image source={require('@/assets/images/home/recommendation/completed-calendar.svg')} style={styles.sectionIcon} contentFit="contain" accessible={false} />
        <Text style={[styles.sectionTitle, semi]} accessibilityRole="header">{formatMonthDay(selectedDate)} 운동 기록</Text>
      </View>
    </>
  );

  const empty =
    isLoading && records.length === 0 ? (
      <ActivityIndicator style={styles.loading} color={RecordColors.textSecondary} />
    ) : error ? (
      <View style={[styles.itemWrap, styles.recordPanel, styles.recordPanelEnd]}>
      <View style={styles.emptyCard}>
        <Text style={[styles.emptyText, fontsLoaded && styles.regular]}>{error}</Text>
        <Pressable accessibilityRole="button" onPress={retry} hitSlop={8}>
          <Text style={styles.retryText}>다시 시도</Text>
        </Pressable>
      </View>
      </View>
    ) : (
      <View style={[styles.itemWrap, styles.recordPanel, styles.recordPanelEnd]}>
        <View style={styles.emptyCard}>
          <Text style={[styles.emptyText, fontsLoaded && styles.regular]}>이 날의 운동기록이 없어요</Text>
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

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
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
        ItemSeparatorComponent={Separator}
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

function Separator() {
  return <View style={styles.separator} />;
}

const SCREEN_PADDING = 16;

/** 플로팅 하단 탭(높이 66, 하단 여백 max(inset,12)+4)에 마지막 카드가 가리지 않도록 */
function tabBarClearance(bottomInset: number) {
  return Math.max(bottomInset, 12) + 4 + 66 + 24;
}

const styles = StyleSheet.create({
  regular: { fontFamily: DesignFonts.regular },
  semibold: { fontFamily: DesignFonts.semibold, fontWeight: 'normal' },
  monthIcon: { width: 24, height: 24 },
  monthControls: { flexDirection: 'row', alignItems: 'center', gap: 24 },
  sectionHeading: { flexDirection: 'row', alignItems: 'center', gap: 4, marginHorizontal: 16, marginTop: 16, padding: 16, paddingBottom: 12, backgroundColor: 'rgba(255,255,255,0.8)', borderTopLeftRadius: 8, borderTopRightRadius: 8 },
  sectionIcon: { width: 20, height: 20 },
  safeArea: { flex: 1, backgroundColor: RecordColors.background },
  list: { flex: 1, backgroundColor: RecordColors.section },
  listContent: { flexGrow: 1, backgroundColor: RecordColors.section },
  calendarSection: {
    backgroundColor: RecordColors.background,
    paddingHorizontal: SCREEN_PADDING,
    paddingTop: 16,
    borderBottomLeftRadius: 16,
    borderBottomRightRadius: 16,
    paddingBottom: 16,
  },
  monthRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 8,
    marginBottom: 16,
  },
  monthArrow: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: RecordColors.section,
    alignItems: 'center',
    justifyContent: 'center',
  },
  flip: { transform: [{ rotate: '180deg' }] },
  todayButton: {
    height: 36,
    paddingHorizontal: 12,
    borderRadius: 18,
    backgroundColor: RecordColors.section,
    alignItems: 'center',
    justifyContent: 'center',
  },
  todayButtonText: { fontSize: 13, lineHeight: 18, letterSpacing: -0.26, color: RecordColors.text },
  monthLabel: {
    fontSize: 24,
    lineHeight: 32,
    letterSpacing: -0.48,
    fontWeight: '600',
    color: RecordColors.text,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '600',
    lineHeight: 24,
    letterSpacing: -0.32,
    color: RecordColors.dayText,
  },
  itemWrap: { marginHorizontal: SCREEN_PADDING },
  recordPanel: { paddingHorizontal: 16, backgroundColor: 'rgba(255,255,255,0.8)' },
  recordPanelEnd: { paddingBottom: 16, borderBottomLeftRadius: 8, borderBottomRightRadius: 8 },
  separator: { height: 8, marginHorizontal: 16, backgroundColor: 'rgba(255,255,255,0.8)' },
  emptyCard: {
    backgroundColor: RecordColors.control,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#F2F2F2',
    paddingVertical: 70,
    alignItems: 'center',
    gap: 8,
  },
  emptyText: { fontSize: 16, lineHeight: 24, letterSpacing: -0.32, color: RecordColors.textSecondary },
  retryText: { fontSize: 13, fontWeight: '600', color: RecordColors.text, textDecorationLine: 'underline' },
  loading: { marginVertical: 20 },
  footer: { marginTop: 16, alignSelf: 'center' },
  calendarStatus: { marginTop: 12, minHeight: 20, alignItems: 'center', justifyContent: 'center' },
  footerText: { fontSize: 12, color: RecordColors.textSecondary },
  pressed: { opacity: 0.6 },
});
