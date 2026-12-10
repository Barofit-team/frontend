import { StyleSheet, View } from 'react-native';
import { GradientFill } from '@/components/workout-preparation/GradientFill';

/** Figma BG gradient: blue 50 to gray 100.
 * Render as the first child of the area it decorates, before foreground content.
 * Absolute positioning covers the parent; pointerEvents only controls touches.
 */
export function ScreenBackground({ fullHeight = false }: { fullHeight?: boolean }) {
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: '#F2F2F4' }]}>
      <GradientFill from="#F0F5FF" to="#F2F2F4" style={fullHeight ? undefined : { bottom: '26.97%' }} />
    </View>
  );
}
