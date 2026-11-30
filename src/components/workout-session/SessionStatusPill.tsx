/**
 * 운동 진행 화면 하단: 어두운 하단 그라데이션 + 회색 반투명 pill(운동명 · 세트 상태 · 메뉴 버튼).
 * 메뉴 버튼은 기존 수동 일시정지(상단 X와 같은 동작)를 엽니다.
 */
import { Image } from 'expo-image';
import { useFonts } from 'expo-font';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { GradientFill } from '@/components/workout-preparation/GradientFill';

import { SessionColors } from './sessionPalette';

type SessionStatusPillProps = {
  exerciseName: string;
  /** 예: '세트 1 진행 중', '세트 간 휴식 시간' */
  subtitle: string;
  onPressMenu: () => void;
};

export function SessionStatusPill({ exerciseName, subtitle, onPressMenu }: SessionStatusPillProps) {
  const insets = useSafeAreaInsets();
  useFonts({'Pretendard-SemiBold':require('../../../assets/fonts/Pretendard-SemiBold.otf'),'Pretendard-Regular':require('../../../assets/fonts/Pretendard-Regular.otf')});
  return (
    <View style={[styles.container, { paddingBottom: insets.bottom + 16 }]} pointerEvents="box-none">
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <GradientFill from={SessionColors.baseTransparent} to={SessionColors.base} />
      </View>
      <View style={styles.pill}>
        <View style={StyleSheet.absoluteFill} pointerEvents="none"><GradientFill diagonal from="rgba(255,255,255,0.7)" to="rgba(255,255,255,0.4)" /></View>
        <View style={styles.texts}>
          <Text style={styles.name} numberOfLines={1}>
            {exerciseName}
          </Text>
          <Text style={styles.subtitle} numberOfLines={1}>
            {subtitle}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="운동 메뉴 (일시정지)"
          hitSlop={8}
          onPress={onPressMenu}
          style={({ pressed }) => [styles.menuButton, pressed && styles.pressed]}>
          <Image source={require('../../../assets/images/coaching/menu.svg')} style={{width:24,height:24}} />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingTop: 72,
    paddingHorizontal: 16,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 66,
    borderRadius: 999,
    overflow: 'hidden',
    paddingVertical: 8,
    paddingLeft: 32,
    paddingRight: 8,
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: '#FFFFFF',
  },
  texts: { flex: 1, gap: 0, paddingRight: 8 },
  name: { fontSize: 18, lineHeight: 26, letterSpacing:-0.36, fontFamily:'Pretendard-SemiBold', color: SessionColors.pillText },
  subtitle: { fontSize: 14, lineHeight: 22, letterSpacing:-0.28, fontFamily: 'Pretendard-Regular', color: SessionColors.pillText },
  menuButton: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: SessionColors.pillButton,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: 0.7 },
});
