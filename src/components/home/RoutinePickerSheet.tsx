import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { RecommendedRoutineItem } from '@/types/weeklyPlan';
import { Image } from 'expo-image';
import { useFonts } from 'expo-font';
import { DesignFonts, Palette } from '@/constants/designTokens';
import { RoutineMetrics } from './RoutineMetrics';

const FILTERS = [
  '상체',
  '하체',
  '유산소',
  '코어',
  '초급',
  '중급',
  '전신',
  '등',
] as const;
type Props = {
  visible: boolean;
  routines: RecommendedRoutineItem[];
  loading: boolean;
  busy: boolean;
  onClose: () => void;
  onSelect: (routine: RecommendedRoutineItem) => void;
};

export function RoutinePickerSheet({
  visible,
  routines,
  loading,
  busy,
  onClose,
  onSelect,
}: Props) {
  const insets = useSafeAreaInsets();
  const [fontsLoaded] = useFonts({
    [DesignFonts.regular]: require('@/assets/fonts/Pretendard-Regular.otf'),
    [DesignFonts.semibold]: require('@/assets/fonts/Pretendard-SemiBold.otf'),
  });
  const semi = fontsLoaded ? styles.semibold : styles.fallbackSemibold;
  const [filter, setFilter] = useState<string>('전체');
  const list = useMemo(
    () =>
      routines.filter(
        (r) =>
          filter === '전체' ||
          (filter === '초급'
            ? r.difficulty === 'BEGINNER'
            : filter === '중급'
              ? r.difficulty === 'INTERMEDIATE'
              : r.category === (filter === '유산소' ? '심폐' : filter)),
      ),
    [routines, filter],
  );
  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <Pressable
          accessibilityLabel="루틴 목록 닫기"
          style={StyleSheet.absoluteFill}
          onPress={onClose}
        />
        <View
          style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) }]}
          accessibilityViewIsModal
        >
          <View style={styles.header}>
            <Text style={[styles.title, semi]}>바로핏 운동 루틴</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="닫기"
              onPress={onClose}
              style={styles.close}
            >
              <Image source={require('@/assets/images/home/navigation/picker-close.svg')} style={styles.closeIcon} contentFit="contain" accessible={false} />
            </Pressable>
          </View>
          <ScrollView
            horizontal
            style={styles.filterScroll}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.filters}
          >
            {FILTERS.map((item) => (
              <Pressable
                key={item}
                accessibilityRole="button"
                accessibilityState={{ selected: filter === item }}
                onPress={() => setFilter(filter === item ? '전체' : item)}
                style={[styles.chip, filter === item && styles.chipActive]}
              >
                <Text
                  style={[
                    styles.chipText,
                    semi,
                    filter === item && styles.chipTextActive,
                  ]}
                >
                  {item}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
          <ScrollView
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.list}
          >
            {loading ? (
              <ActivityIndicator color="#2460E8" style={styles.empty} />
            ) : list.length === 0 ? (
              <Text style={styles.empty}>
                이 분류에 공개된 루틴이 아직 없어요.
              </Text>
            ) : (
              list.map((item) => (
                <Pressable
                  key={item.id}
                  accessibilityRole="button"
                  accessibilityLabel={`${item.title} 루틴 보기`}
                  disabled={busy}
                  onPress={() => onSelect(item)}
                  style={({ pressed }) => [
                    styles.card,
                    pressed && styles.pressed,
                  ]}
                >
                  <View style={styles.info}>
                    <Text style={[styles.name, semi]}>{item.title}</Text>
                    <RoutineMetrics
                      count={item.exerciseCount}
                      minutes={item.durationMinutes}
                      calories={item.calories}
                      compact
                      appearance="picker"
                      fontsLoaded={fontsLoaded}
                    />
                  </View>
                  <View style={styles.tag}>
                    <Text style={[styles.tagText, semi]}>
                      {item.category === '심폐' ? '유산소' : item.category}
                    </Text>
                  </View>
                  <Image source={require('@/assets/images/home/navigation/picker-chevron.svg')} style={styles.chevron} contentFit="contain" accessible={false} />
                </Pressable>
              ))
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
const styles = StyleSheet.create({
  semibold: { fontFamily: DesignFonts.semibold, fontWeight: 'normal' },
  fallbackSemibold: { fontWeight: '600' },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'flex-end' },
  sheet: { height: '92%', backgroundColor: Palette.gray50, borderTopLeftRadius: 16, borderTopRightRadius: 16, paddingTop: 24 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, marginBottom: 16, gap: 24 },
  title: { flex: 1, fontSize: 24, lineHeight: 32, letterSpacing: -0.48, color: Palette.gray900, includeFontPadding: false },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  closeIcon: { width: 44, height: 44 },
  chevron: { width: 24, height: 24 },
  filterScroll: { height: 66, maxHeight: 66, flexGrow: 0, flexShrink: 0 },
  filters: { alignItems: 'flex-start', paddingHorizontal: 16, gap: 4, paddingBottom: 24 },
  chip: { paddingHorizontal: 16, paddingVertical: 8, borderWidth: 1, borderColor: Palette.gray200, borderRadius: 999, backgroundColor: Palette.gray50 },
  chipActive: { backgroundColor: Palette.gray900, borderColor: Palette.gray900 },
  chipText: { color: Palette.gray700, fontSize: 16, lineHeight: 24, letterSpacing: -0.32, includeFontPadding: false },
  chipTextActive: { color: Palette.white },
  list: { paddingHorizontal: 16, paddingBottom: 16, gap: 8 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderColor: Palette.gray100, backgroundColor: Palette.white, borderRadius: 8, paddingLeft: 16, paddingRight: 8, paddingVertical: 12, minHeight: 76 },
  info: { flex: 1, gap: 4 },
  name: { fontSize: 16, lineHeight: 24, letterSpacing: -0.32, color: Palette.gray900, includeFontPadding: false },
  tag: { paddingHorizontal: 8, paddingVertical: 4, backgroundColor: Palette.blue100, borderRadius: 8 },
  tagText: { fontSize: 13, lineHeight: 18, letterSpacing: -0.26, color: Palette.blue600, includeFontPadding: false },
  pressed: { opacity: 0.65 },
  empty: { paddingVertical: 50, textAlign: 'center', color: Palette.gray600, fontSize: 14 },
});
