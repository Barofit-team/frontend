import { Fragment } from 'react';
import { Image } from 'expo-image';
import { useFonts } from 'expo-font';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { DesignFonts, Palette } from '@/constants/designTokens';
import { estimateRoutineMetrics } from '@/services/weeklyPlanService';
import type { EditedRoutineEntry } from '@/services/editedRoutineStorage';
import type { RoutineDetail } from '@/types/routine';

const categories = { FULL_BODY: '전신', LOWER_BODY: '하체', UPPER_BODY: '상체', BACK: '등', CORE: '코어', CARDIO: '심폐' };
const icons = {
  books: require('@/assets/images/home/navigation/books.svg'),
  chevron: require('@/assets/images/home/navigation/chevron-right.svg'),
  divider: require('@/assets/images/home/navigation/metric-divider.svg'),
};

export function RoutineBrowseSection({ routines, busy, error, onBrowse, onOpen }: {
  routines: EditedRoutineEntry[];
  busy: boolean;
  error: boolean;
  onBrowse: () => void;
  onOpen: (routine: RoutineDetail) => void;
}) {
  const [fontsLoaded] = useFonts({
    [DesignFonts.regular]: require('@/assets/fonts/Pretendard-Regular.otf'),
    [DesignFonts.semibold]: require('@/assets/fonts/Pretendard-SemiBold.otf'),
  });
  const semi = fontsLoaded ? styles.semibold : styles.fallbackSemibold;
  return (
    <View style={styles.section}>
      <Pressable
        accessibilityRole="button" accessibilityLabel="다른 루틴 찾아보기"
        disabled={busy} onPress={onBrowse}
        style={({ pressed }) => [styles.heading, pressed && styles.pressed, routines.length > 0 && styles.headingWithList]}
      >
        <Image source={icons.books} style={styles.books} contentFit="contain" accessible={false} />
        <Text style={[styles.headingText, semi]}>다른 루틴 찾아보기</Text>
        <Image source={icons.chevron} style={styles.chevron} contentFit="contain" accessible={false} />
      </Pressable>
      <View style={styles.list}>
        {routines.map(({ sourceId, routine, metrics: savedMetrics }) => {
          const metrics = savedMetrics ?? estimateRoutineMetrics(routine);
          const labels = [`${routine.exercises.length} 종목`, `${metrics.durationMinutes} 분`, ...(metrics.calories == null ? [] : [`${metrics.calories} kcal`])];
          const category = routine.category ? categories[routine.category] : null;
          return (
            <Pressable key={sourceId} accessibilityRole="button"
              accessibilityLabel={`편집한 루틴 ${routine.name}, ${labels.join(', ')}${category ? `, ${category}` : ''}`}
              disabled={busy} onPress={() => onOpen(routine)}
              style={({ pressed }) => [styles.card, pressed && styles.pressed]}
            >
              <View style={styles.copy}>
                <Text style={[styles.title, semi]}>{routine.name}</Text>
                <View style={styles.metrics}>
                  {labels.map((label, index) => <Fragment key={label}>
                    {index > 0 && <Image source={icons.divider} style={styles.divider} contentFit="contain" accessible={false} />}
                    <Text style={[styles.metricText, fontsLoaded && styles.regular]}>{label}</Text>
                  </Fragment>)}
                </View>
              </View>
              {category && <View style={styles.chip}><Text style={[styles.chipText, semi]}>{category}</Text></View>}
            </Pressable>
          );
        })}
      </View>
      {error && <Text style={styles.error}>편집한 루틴 일부를 불러오지 못했어요. 홈을 다시 열어 확인해 주세요.</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { marginHorizontal: 8, padding: 15, borderRadius: 8, borderWidth: 1, borderColor: Palette.white, backgroundColor: 'rgba(255,255,255,0.8)' },
  regular: { fontFamily: DesignFonts.regular },
  semibold: { fontFamily: DesignFonts.semibold },
  fallbackSemibold: { fontWeight: '600' },
  heading: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 24 },
  headingWithList: { marginBottom: 16 },
  headingText: { flex: 1, color: Palette.gray700, fontSize: 16, lineHeight: 24, letterSpacing: -0.32, includeFontPadding: false },
  books: { width: 20, height: 20 },
  chevron: { width: 24, height: 24 },
  list: { gap: 8 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: Palette.white, borderWidth: 1, borderColor: Palette.gray100, borderRadius: 8, paddingHorizontal: 16, paddingVertical: 12 },
  copy: { flex: 1, gap: 2 },
  title: { fontSize: 16, lineHeight: 24, letterSpacing: -0.32, color: Palette.gray900, includeFontPadding: false },
  metrics: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  metricText: { fontSize: 14, lineHeight: 22, letterSpacing: -0.28, color: Palette.gray600, includeFontPadding: false },
  divider: { width: 1, height: 12 },
  chip: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8, backgroundColor: Palette.blue100 },
  chipText: { fontSize: 13, lineHeight: 18, letterSpacing: -0.26, color: Palette.blue600, includeFontPadding: false },
  error: { fontSize: 12, color: Palette.gray600, marginTop: 8 },
  pressed: { opacity: 0.7 },
});
