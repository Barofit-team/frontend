/**
 * 네이티브 이미지로 렌더링하는 연속 그라데이션 배경.
 * 부모를 꽉 채우며 터치를 가로채지 않습니다.
 */
import { Image } from 'expo-image';
import { memo } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

type Rgba = [number, number, number, number];

function parseColor(color: string): Rgba {
  const hex = color.trim().match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    const n = parseInt(hex[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
  }
  const rgba = color.match(/^rgba?\(([^)]+)\)$/i);
  if (rgba) {
    const [r, g, b, a = '1'] = rgba[1].split(',').map(v => v.trim());
    return [Number(r), Number(g), Number(b), Number(a)];
  }
  return [0, 0, 0, 0];
}

type GradientFillProps = {
  /** 위 → 아래 색. hex(#RRGGBB) 또는 rgb/rgba */
  from: string;
  to: string;
  style?: StyleProp<ViewStyle>;
  diagonal?: boolean;
};

export const GradientFill = memo(function GradientFill({ from, to, style, diagonal = false }: GradientFillProps) {
  const a = parseColor(from);
  const b = parseColor(to);
  // Native image rendering avoids CSS-gradient support differences and translucent band seams.
  const stop = (c: Rgba, offset: number) => `<stop offset="${offset}" stop-color="rgb(${c[0]},${c[1]},${c[2]})" stop-opacity="${c[3]}"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256"><defs><linearGradient id="g" x1="0" y1="0" x2="${diagonal ? '1' : '0'}" y2="1">${stop(a, 0)}${stop(b, 1)}</linearGradient></defs><rect width="256" height="256" fill="url(#g)"/></svg>`;
  return (
    <View style={[StyleSheet.absoluteFill, style]} pointerEvents="none">
      <Image source={{uri: `data:image/svg+xml;base64,${btoa(svg)}`}} style={StyleSheet.absoluteFill} contentFit="fill" transition={0} />
    </View>
  );
});
