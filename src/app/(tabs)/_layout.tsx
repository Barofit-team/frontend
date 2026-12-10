import { GradientFill } from '@/components/workout-preparation/GradientFill';
import { Tabs } from 'expo-router';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Keyboard, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Image } from 'expo-image';
import { useFonts } from 'expo-font';
import { DesignFonts, Palette } from '@/constants/designTokens';

type TabBarProps = Parameters<
  NonNullable<React.ComponentProps<typeof Tabs>['tabBar']>
>[0];

const TAB_CONFIG: Record<
  string,
  {
    label: string;
    accentColor?: string;
    renderIcon: (color: string) => React.ReactNode;
  }
> = {
  home: {
    label: '홈',
    renderIcon: (color) => <Image source={require('@/assets/images/home/navigation/home.svg')} style={styles.icon} tintColor={color} contentFit="contain" accessible={false} />,
  },
  record: {
    label: '기록',
    renderIcon: (color) => <Image source={require('@/assets/images/home/navigation/record.svg')} style={styles.icon} tintColor={color} contentFit="contain" accessible={false} />,
  },
  chat: {
    label: '대화',
    renderIcon: (color) => <View style={styles.icon}><Image source={require('@/assets/images/chat/rofi.svg')} style={{ width: 16, height: 19, marginLeft: 4, marginTop: 2 }} tintColor={color} contentFit="contain" accessible={false} /></View>,
  },
  profile: {
    label: '나',
    renderIcon: (color) => <Image source={require('@/assets/images/home/navigation/profile.svg')} style={styles.icon} tintColor={color} contentFit="contain" accessible={false} />,
  },
};

function useReducedMotion() {
  const [reduceMotion, setReduceMotion] = useState(false);
  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isReduceMotionEnabled()
      .then(enabled => { if (active) setReduceMotion(enabled); })
      .catch(() => {});
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion);
    return () => { active = false; subscription.remove(); };
  }, []);
  return reduceMotion;
}

function FloatingTabBar({
  state,
  descriptors,
  emitter,
  navigateToTab,
}: TabBarProps) {
  const insets = useSafeAreaInsets();
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setKeyboardVisible(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardVisible(false));
    return () => { show.remove(); hide.remove(); };
  }, []);
  const [fontsLoaded] = useFonts({ [DesignFonts.semibold]: require('@/assets/fonts/Pretendard-SemiBold.otf') });
  const [layouts, setLayouts] = useState<Record<string, { x: number; y: number; width: number; height: number }>>({});
  const reduceMotion = useReducedMotion();
  const translateX = useRef(new Animated.Value(0)).current;
  const positioned = useRef(false);
  const focusedLayout = layouts[state.routes[state.index]?.key];

  useLayoutEffect(() => {
    if (!focusedLayout) {
      positioned.current = false;
      return;
    }
    // Place the highlight immediately on first layout; animate subsequent tab changes.
    if (!positioned.current || reduceMotion) {
      translateX.setValue(focusedLayout.x);
      positioned.current = true;
      return;
    }
    const animation = Animated.timing(translateX, {
      toValue: focusedLayout.x,
      duration: 220,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [focusedLayout, reduceMotion, translateX]);

  if (keyboardVisible && state.routes[state.index]?.name === 'chat') return null;

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.wrapper,
        { bottom: Math.max(insets.bottom, 12) + 4 },
      ]}>
      {state.routes[state.index]?.name === 'home' && (
        <View pointerEvents="none" accessible={false} style={styles.navFade}>
          <GradientFill from="rgba(242,242,242,0)" to="#F2F2F4" />
          <View style={[styles.navFadeTail, { height: Math.max(insets.bottom, 12) + 4 }]} />
        </View>
      )}
      <View style={styles.pillContainer}>
        <View style={styles.tabTrack}>
        {focusedLayout && (
          <Animated.View
            pointerEvents="none"
            accessible={false}
            style={[
              styles.activeHighlight,
              { width: focusedLayout.width,
                transform: [{ translateX }] },
            ]}
          />
        )}
        {state.routes.map((route, index) => {
          const config = TAB_CONFIG[route.name];
          if (!config) return null;

          const { options } = descriptors[route.key];
          const isFocused = state.index === index;

          const tintColor =
            config.accentColor ?? (isFocused ? Palette.blue600 : Palette.gray600);

          const onPress = () => {
            const event = emitter.emit({
              type: 'tabPress',
              target: route.key,
              canPreventDefault: true,
            });

            if (!isFocused && !event.defaultPrevented) {
              navigateToTab(route.key);
            }
          };

          const onLongPress = () => {
            emitter.emit({
              type: 'tabLongPress',
              target: route.key,
            });
          };

          return (
            <Pressable
              key={route.key}
              accessibilityRole="button"
              accessibilityState={isFocused ? { selected: true } : {}}
              accessibilityLabel={options.tabBarAccessibilityLabel ?? config.label}
              onPress={onPress}
              onLongPress={onLongPress}
              onLayout={({ nativeEvent: { layout } }) => {
                const { x, y, width, height } = layout;
                setLayouts(previous => {
                  const old = previous[route.key];
                  if (old?.x === x && old.y === y && old.width === width && old.height === height) return previous;
                  return { ...previous, [route.key]: { x, y, width, height } };
                });
              }}
              style={({ pressed }) => [
                styles.tabItem,
                isFocused && !focusedLayout && styles.tabItemActive,
                pressed && styles.tabItemPressed,
              ]}>
              {config.renderIcon(tintColor)}
              <Text
                style={[
                  styles.tabLabel,
                  fontsLoaded && styles.font,
                  { color: tintColor },
                  isFocused && styles.tabLabelActive,
                ]}>
                {config.label}
              </Text>
            </Pressable>
          );
        })}
        </View>
      </View>
    </View>
  );
}

export default function TabsLayout() {
  const reduceMotion = useReducedMotion();
  const { width } = useWindowDimensions();
  return (
    <Tabs
      tabBar={(props) => <FloatingTabBar {...props} />}
      screenOptions={{
        headerShown: false,
        animation: reduceMotion ? 'none' : 'shift',
        sceneStyleInterpolator: ({ current }) => ({
          sceneStyle: {
            opacity: 1,
            transform: [{
              translateX: current.progress.interpolate({
                inputRange: [-1, 0, 1],
                outputRange: [-width, 0, width],
              }),
            }],
          },
        }),
        transitionSpec: {
          animation: 'timing',
          config: { duration: 220, easing: Easing.out(Easing.cubic) },
        },
      }}>
      <Tabs.Screen name="home" options={{ title: '홈' }} />
      <Tabs.Screen name="chat" options={{ title: '대화' }} />
      <Tabs.Screen name="record" options={{ title: '기록' }} />
      <Tabs.Screen name="workout" options={{ href: null }} />
      <Tabs.Screen name="profile" options={{ title: '나' }} />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  icon: { width: 24, height: 24 },
  font: { fontFamily: DesignFonts.semibold, fontWeight: 'normal' },
  wrapper: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  navFade: { ...StyleSheet.absoluteFill },
  navFadeTail: { position: 'absolute', top: '100%', left: 0, right: 0, backgroundColor: '#F2F2F4' },
  pillContainer: {
    width: 282,
    height: 64,
    borderRadius: 999,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: Palette.gray200,
    padding: 4,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  tabTrack: {
    flex: 1,
    alignSelf: 'stretch',
    flexDirection: 'row',
  },
  tabItem: {
    flex: 1,
    alignSelf: 'stretch',
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  tabItemActive: {
    backgroundColor: Palette.blue50,
  },
  activeHighlight: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    borderRadius: 999,
    backgroundColor: Palette.blue50,
  },
  tabItemPressed: {
    opacity: 0.75,
  },
  tabLabel: {
    fontSize: 12,
    lineHeight: 18,
    fontWeight: '600',
    letterSpacing: -0.24,
    includeFontPadding: false,
  },
  tabLabelActive: {
    fontWeight: '600',
  },
});
