import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { useFonts } from 'expo-font';

import { DesignFonts, RecommendationColors as Colors, Palette } from '@/constants/designTokens';

const icons = {
  recommendation: require('@/assets/images/home/recommendation/recommendation.svg'),
  completed: require('@/assets/images/home/recommendation/completed-calendar.svg'),
  count: require('@/assets/images/home/recommendation/exercise-count.svg'),
  timer: require('@/assets/images/home/recommendation/timer.svg'),
  calories: require('@/assets/images/home/recommendation/calories.svg'),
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
  children?: ReactNode;
};

/** Figma Home Main A/A1; data and navigation remain owned by the home screen. */
export function RecommendationCard({
  heading, title, action, notice, badge, count, minutes, calories,
  busy, completed, paused, onStop, onPress, children,
}: Props) {
  const [fontsLoaded] = useFonts({
    [DesignFonts.regular]: require('@/assets/fonts/Pretendard-Regular.otf'),
    [DesignFonts.semibold]: require('@/assets/fonts/Pretendard-SemiBold.otf'),
  });
  const semibold = fontsLoaded ? styles.semibold : styles.fallbackSemibold;
  const regular = fontsLoaded ? styles.regular : undefined;
  const metrics = [
    { icon: icons.count, label: `${count} 종목` },
    { icon: icons.timer, label: `${minutes} 분` },
    ...(calories === null ? [] : [{ icon: icons.calories, label: `${calories} kcal` }]),
  ];

  if (paused) return <View style={styles.completedBorder}><View style={[styles.completedContainer,{gap:12}]}>
    <View style={styles.headingRow}><View style={styles.headingLabel}><Image source={icons.completed} style={styles.icon}/><Text style={[styles.heading,semibold,styles.completedHeading]}>오늘의 운동</Text></View><View style={{backgroundColor:'#FFF2CA',borderRadius:8,paddingHorizontal:8,paddingVertical:4}}><Text style={[styles.badgeText,semibold,{color:'#A23C00',letterSpacing:-0.26,lineHeight:18}]}>진행 중</Text></View></View>
    <View style={[styles.routine,{borderWidth:2,borderColor:'#B9D2FF',padding:16}]}>
      <View style={styles.summary}><Text style={[styles.title,semibold]}>{title}</Text><View style={styles.metrics}>{metrics.map((item,index)=><View key={index} style={[styles.metric,index>0&&styles.metricDivider]}><Image source={item.icon} style={styles.metricIcon}/><Text style={[styles.metricText,semibold]}>{item.label}</Text></View>)}</View></View>
      <View style={{flexDirection:'row',gap:8}}>
        <Pressable accessibilityRole="button" disabled={busy} onPress={onStop} style={({pressed})=>[styles.button,{flex:1,backgroundColor:'#F0F5FF'},pressed&&styles.pressed]}><Text style={[styles.buttonText,semibold,{color:'#2060DF'}]}>중단하기</Text></Pressable>
        <Pressable accessibilityRole="button" disabled={busy} onPress={onPress} style={({pressed})=>[styles.button,{flex:1},pressed&&styles.buttonPressed]}>{busy?<ActivityIndicator color="#FFFFFF"/>:<Text style={[styles.buttonText,semibold]}>이어하기</Text>}</Pressable>
      </View>
    </View>
  </View></View>;

  return (
    <View style={completed ? styles.completedBorder : styles.border}>
    <View style={[styles.container, completed && styles.completedContainer]}>
      <View style={styles.headingRow}>
        <View style={styles.headingLabel}>
          <Image source={completed ? icons.completed : icons.recommendation} style={styles.icon} contentFit="contain" accessible={false} />
          <Text style={[styles.heading, semibold, completed && styles.completedHeading]}>{heading}</Text>
        </View>
        {badge && <View style={[styles.badge, completed && styles.completedBadge]}><Text style={[styles.badgeText, semibold, completed && styles.completedBadgeText]}>{badge}</Text></View>}
      </View>
      {title || completed ? (
        <View style={styles.content}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${title ?? heading} ${action}`}
            accessibilityState={{ disabled: busy, busy }}
            disabled={busy}
            onPress={onPress}
            style={({ pressed }) => [styles.routine, completed && styles.completedRoutine, pressed && styles.pressed]}
          >
            {({ pressed }) => (
              <>
                {title ? <View style={styles.summary}>
                  <View style={styles.titleRow}>
                    <Text style={[styles.title, semibold]}>{title}</Text>
                  </View>
                  <View style={styles.metrics} accessible accessibilityLabel={metrics.map(item => item.label).join(', ')}>
                    {metrics.map((item, index) => (
                      <View key={index} style={[styles.metric, index > 0 && styles.metricDivider]}>
                        <Image source={item.icon} style={styles.metricIcon} contentFit="contain" accessible={false} />
                        <Text style={[styles.metricText, semibold]}>{item.label}</Text>
                      </View>
                    ))}
                  </View>
                </View> : children}
                <View style={[styles.button, completed && styles.completedButton, pressed && !completed && styles.buttonPressed]}>
                  {busy ? <ActivityIndicator color={completed ? Colors.primary : Colors.onPrimary} /> : (
                    <Text style={[styles.buttonText, semibold, completed && styles.completedButtonText]}>{action}</Text>
                  )}
                </View>
              </>
            )}
          </Pressable>
          {!completed && <View style={styles.notice}><Text style={[styles.noticeText, regular]}>{notice}</Text></View>}
        </View>
      ) : children}
    </View>
    </View>
  );
}

const styles = StyleSheet.create({
  border: { borderRadius: 8, padding: 2, backgroundImage: Colors.borderGradient },
  container: {
    backgroundColor: Colors.background,
    borderRadius: 6,
    padding: 14, gap: 12,
  },
  regular: { fontFamily: DesignFonts.regular },
  semibold: { fontFamily: DesignFonts.semibold },
  fallbackSemibold: { fontWeight: '600' },
  headingRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  headingLabel: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1 },
  heading: { fontSize: 16, lineHeight: 24, letterSpacing: -0.32, color: Colors.heading, flexShrink: 1, includeFontPadding: false },
  icon: { width: 20, height: 20, flexShrink: 0 },
  metricIcon: { width: 16, height: 16, flexShrink: 0 },
  badge: { borderRadius: 6, backgroundColor: Colors.primary, paddingHorizontal: 8, paddingVertical: 4 },
  badgeText: { color: Colors.onPrimary, fontSize: 13, lineHeight: 18, includeFontPadding: false },
  content: { gap: 8 },
  routine: { backgroundColor: Colors.innerBackground, borderWidth: 1, borderColor: Colors.innerBorder, borderRadius: 8, padding: 15, gap: 20 },
  summary: { gap: 12 },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 },
  title: { flex: 1, color: Colors.title, fontSize: 18, lineHeight: 26, letterSpacing: -0.36, includeFontPadding: false },
  metrics: { flexDirection: 'row', alignItems: 'center', backgroundColor: Colors.metricBackground, borderWidth: 1, borderColor: Colors.metricBorder, borderRadius: 8, paddingVertical: 8 },
  metric: { flex: 1, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 4, paddingHorizontal: 4 },
  metricDivider: { borderLeftWidth: 1, borderLeftColor: Colors.metricDivider },
  metricText: { flexShrink: 1, fontSize: 14, lineHeight: 22, letterSpacing: -0.28, color: Colors.metricText, includeFontPadding: false },
  button: { minHeight: 44, borderRadius: 6, backgroundColor: Colors.primary, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8, paddingVertical: 11 },
  buttonPressed: { backgroundColor: Colors.primaryPressed },
  buttonText: { fontSize: 14, lineHeight: 22, letterSpacing: -0.28, color: Colors.onPrimary, textAlign: 'center', includeFontPadding: false },
  completedBorder: { borderRadius: 8, padding: 16, borderWidth: 1, borderColor: Palette.white, backgroundColor: 'rgba(255,255,255,0.8)' },
  completedContainer: { backgroundColor: 'transparent', padding: 0 },
  completedHeading: { color: Palette.gray700 },
  completedBadge: { backgroundColor: Palette.gray100, borderRadius: 8 },
  completedBadgeText: { color: Palette.gray700 },
  completedRoutine: { borderColor: Palette.gray100, padding: 16 },
  completedButton: { backgroundColor: Colors.background },
  completedButtonText: { color: Colors.primary },
  pressed: { opacity: 0.85 },
  notice: { alignSelf: 'flex-start', maxWidth: '100%', backgroundColor: Colors.innerBackground, borderWidth: 1, borderColor: Colors.border, borderTopRightRadius: 8, borderBottomLeftRadius: 8, borderBottomRightRadius: 8, paddingHorizontal: 12, paddingVertical: 8 },
  noticeText: { flexShrink: 1, fontSize: 14, lineHeight: 22, letterSpacing: -0.28, color: Colors.noticeText, includeFontPadding: false },
});
