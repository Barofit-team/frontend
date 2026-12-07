import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, AppState, Easing, StyleSheet, View } from 'react-native';
import { Palette } from '@/constants/designTokens';

export function ChatSkeleton({ active }: { active: boolean }) {
  const progress = useRef(new Animated.Value(0)).current;
  const [width, setWidth] = useState(0);
  const [reduced, setReduced] = useState(true);
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  useEffect(() => {
    let live = true;
    void AccessibilityInfo.isReduceMotionEnabled().then(value => { if (live) setReduced(value); }).catch(() => {});
    const motion = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    const app = AppState.addEventListener('change', value => setForeground(value === 'active'));
    return () => { live = false; motion.remove(); app.remove(); };
  }, []);
  useEffect(() => {
    progress.setValue(0);
    if (!active || reduced || !foreground || !width) return;
    const animation = Animated.loop(Animated.timing(progress, {
      toValue: 1, duration: 1400, easing: Easing.linear, useNativeDriver: true, isInteraction: false,
    }));
    animation.start();
    return () => animation.stop();
  }, [active, reduced, foreground, width, progress]);
  return <View accessible={false} style={styles.lines} onLayout={event => setWidth(event.nativeEvent.layout.width)}>
    {[1, 1, 239 / 343].map((fraction, index) => <View key={index} style={[styles.line, { width: `${fraction * 100}%` }]}>
      {!reduced && <Animated.View style={[styles.light, { transform: [{ translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [-120, width + 120] }) }] }]} />}
    </View>)}
  </View>;
}

const styles = StyleSheet.create({
  lines: { gap: 6, paddingVertical: 6, marginTop: 8, width: '100%' },
  line: { height: 14, borderRadius: 8, overflow: 'hidden', backgroundColor: Palette.gray100 },
  light: { position: 'absolute', top: 0, bottom: 0, left: 0, width: 120,
    backgroundImage: 'linear-gradient(to right, #FFFFFF00 0%, #FFFFFFD9 50%, #FFFFFF00 100%)' },
});
