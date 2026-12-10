import { useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';

import { DesignFonts, Palette } from '@/constants/designTokens';
import { GradientFill } from '@/components/workout-preparation/GradientFill';

const icons = {
  recommendation: require('@/assets/images/home/recommendation/star.svg'),
  completed: require('@/assets/images/records/calendar-dot.svg'),
  count: require('@/assets/images/home/recommendation/metric-person.svg'),
  timer: require('@/assets/images/home/recommendation/metric-timer.svg'),
  calories: require('@/assets/images/home/recommendation/metric-flame.svg'),
};

type Props = {
  heading: string;
  title?: string | null;
  action: string;
  notice: string;
  badge?: string;
  count: number;
  minutes: number;
  calories: number | null;
  busy: boolean;
  completed: boolean;
  paused?: boolean;
  onStop?: () => void;
  onPress: () => void;
  /** 제목 아래에 보여줄 종목 구성(예: 스쿼트 · 런지 · 플랭크). */
  subtitle?: string | null;
  /** 추천 조합이 여러 개일 때 고를 수 있는 선택지. 2개 이상일 때만 보인다. */
  choices?: { id: string; label: string }[];
  selectedChoice?: string;
  onChoose?: (id: string) => void;
  children?: ReactNode;
};

export function RecommendationCard({
  heading, title, action, notice, badge, count, minutes, calories,
  busy, completed, paused, onStop, onPress, subtitle, choices, selectedChoice, onChoose, children,
}: Props) {
  const [outlineSize, setOutlineSize] = useState({ width: 0, height: 0 });
  const { width, height } = outlineSize;
  const outline = width > 0 && height > 0
    ? `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><defs><linearGradient id="edge" x1="0" x2="0" y1="0" y2="1"><stop stop-color="#DCE9FF"/><stop offset=".34055" stop-color="#DCE9FF" stop-opacity="0"/></linearGradient></defs><rect x=".5" y=".5" width="${width - 1}" height="${height - 1}" rx="11.5" fill="none" stroke="url(#edge)"/></svg>`
    : null;
  const recommended = !completed && !paused;
  const metrics = [
    { icon: icons.count, label: `${count} 종목` },
    { icon: icons.timer, label: `${minutes} 분` },
    ...(calories === null ? [] : [{ icon: icons.calories, label: `${calories} kcal` }]),
  ];

  return (
    <View style={styles.outer} onLayout={({ nativeEvent: { layout } }) => {
      setOutlineSize(previous => previous.width === layout.width && previous.height === layout.height
        ? previous : { width: layout.width, height: layout.height });
    }}>
      <GradientFill from="rgba(220,233,255,0.5)" to="rgba(220,233,255,0)" style={styles.outerGradient} />
      {outline && <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <Image source={{ uri: `data:image/svg+xml;base64,${btoa(outline)}` }} style={StyleSheet.absoluteFill} accessible={false} />
      </View>}
      <Text style={styles.notice}>{notice}</Text>
      <View style={[styles.card, completed && styles.completedCard, paused && styles.pausedCard]}>
        {recommended && <>
          <Image source={require('@/assets/images/home/recommendation/glow-blue.png')} style={[styles.glow, styles.blueGlow]} accessible={false} />
          <Image source={require('@/assets/images/home/recommendation/glow-pink.png')} style={[styles.glow, styles.pinkGlow]} accessible={false} />
        </>}
        <View style={styles.headingRow}>
          <View style={styles.headingLabel}>
            <Image source={recommended ? icons.recommendation : icons.completed} style={styles.icon} accessible={false} />
            <Text style={[styles.heading, recommended && styles.accent]}>{paused ? '오늘의 운동' : heading}</Text>
          </View>
          {badge && <Text style={[styles.badge, paused && styles.pausedBadge]}>{badge}</Text>}
        </View>

        {title ? (
          <View style={styles.summary}>
            {recommended && onChoose && choices && choices.length > 1 && (
              <View style={styles.choices} accessibilityRole="tablist">
                {choices.map(choice => {
                  const active = choice.id === selectedChoice;
                  return (
                    <Pressable key={choice.id} accessibilityRole="tab"
                      accessibilityState={{ selected: active, disabled: busy }} disabled={busy}
                      onPress={() => onChoose(choice.id)}
                      style={({ pressed }) => [styles.choice, active && styles.activeChoice, pressed && styles.pressed]}>
                      <Text style={[styles.choiceText, active && styles.activeChoiceText]}>{choice.label}</Text>
                    </Pressable>
                  );
                })}
              </View>
            )}
            <Text style={styles.title}>{title}</Text>
            {subtitle ? <Text style={styles.subtitle} numberOfLines={2}>{subtitle}</Text> : null}
            <View style={styles.metrics} accessible accessibilityLabel={metrics.map(item => item.label).join(', ')}>
              {metrics.map((item, index) => (
                <View key={item.label} style={styles.metric}>
                  {index > 0 && <View style={styles.divider} />}
                  <Image source={item.icon} style={styles.metricIcon} accessible={false} />
                  <Text style={styles.metricText}>{item.label}</Text>
                </View>
              ))}
            </View>
          </View>
        ) : children}

        {(title || completed || paused) && (
          <View style={styles.actions}>
            {paused && (
              <Pressable accessibilityRole="button" disabled={busy} onPress={onStop}
                style={({ pressed }) => [styles.button, styles.lightButton, pressed && styles.pressed]}>
                <Text style={[styles.buttonText, styles.accent]}>중단하기</Text>
              </Pressable>
            )}
            <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy, busy }}
              disabled={busy} onPress={onPress}
              style={({ pressed }) => [styles.button, completed && styles.lightButton, pressed && styles.pressed]}>
              {busy ? <ActivityIndicator color={completed ? Palette.blue600 : Palette.white} /> : (
                <Text style={[styles.buttonText, completed && styles.accent]}>{paused ? '이어하기' : action}</Text>
              )}
            </Pressable>
          </View>
        )}
      </View>
    </View>
  );
}

const semibold = { fontFamily: DesignFonts.semibold, includeFontPadding: false } as const;
const styles = StyleSheet.create({
  outer: { borderRadius: 12, overflow: 'hidden', paddingHorizontal: 8, paddingVertical: 1 },
  outerGradient: { bottom: '65.945%' },
  notice: { ...semibold, paddingHorizontal: 8, paddingVertical: 12, fontSize: 14, lineHeight: 22, letterSpacing: -0.28, color: '#1D4BA7CC' },
  card: { backgroundColor: Palette.white, borderWidth: 1, borderColor: Palette.blue100, borderRadius: 8, overflow: 'hidden', padding: 15, gap: 24 },
  completedCard: { borderColor: '#E5E5E5' },
  pausedCard: { borderWidth: 2, padding: 14, borderColor: Palette.blue200 },
  glow: { position: 'absolute', width: 571, height: 571 },
  blueGlow: { top: -251, right: -244 },
  pinkGlow: { top: -81, left: -253 },
  headingRow: { minHeight: 24, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  headingLabel: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1 },
  heading: { ...semibold, fontSize: 16, lineHeight: 24, letterSpacing: -0.32, color: Palette.gray700, flexShrink: 1 },
  icon: { width: 20, height: 20 },
  accent: { color: Palette.blue600 },
  badge: { ...semibold, borderRadius: 8, overflow: 'hidden', backgroundColor: '#F2F2F4', paddingHorizontal: 8, paddingVertical: 4, fontSize: 13, lineHeight: 18, letterSpacing: -0.26, color: Palette.gray700 },
  pausedBadge: { backgroundColor: '#FFF2CA', color: '#A23C00' },
  summary: { gap: 8 },
  title: { ...semibold, fontSize: 20, lineHeight: 28, letterSpacing: -0.4, color: Palette.gray900 },
  subtitle: { fontFamily: DesignFonts.regular, includeFontPadding: false, fontSize: 14, lineHeight: 22, letterSpacing: -0.28, color: Palette.gray700 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 4 },
  choice: { minHeight: 32, borderRadius: 16, borderWidth: 1, borderColor: Palette.blue100, backgroundColor: Palette.white, paddingHorizontal: 12, justifyContent: 'center' },
  activeChoice: { borderColor: Palette.blue600, backgroundColor: Palette.blue50 },
  choiceText: { ...semibold, fontSize: 13, lineHeight: 18, letterSpacing: -0.26, color: Palette.gray700 },
  activeChoiceText: { color: Palette.blue600 },
  metrics: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  metric: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  divider: { width: 1, height: 12, backgroundColor: '#E5E5E5', marginRight: 4 },
  metricIcon: { width: 16, height: 16 },
  metricText: { fontFamily: DesignFonts.regular, includeFontPadding: false, fontSize: 14, lineHeight: 22, letterSpacing: -0.28, color: Palette.gray700 },
  actions: { flexDirection: 'row', gap: 8 },
  button: { flex: 1, minHeight: 44, borderRadius: 6, paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: Palette.blue600 },
  lightButton: { backgroundColor: Palette.blue50 },
  pressed: { opacity: 0.75 },
  buttonText: { ...semibold, fontSize: 14, lineHeight: 22, letterSpacing: -0.28, color: Palette.white },
});
