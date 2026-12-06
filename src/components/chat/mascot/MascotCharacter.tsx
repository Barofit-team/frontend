import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, AppState, View, type StyleProp, type ViewStyle } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import { MASCOT_HTML } from './mascot-html';

export type MascotState = 'idle' | 'typing' | 'thinking' | 'streaming' | 'done' | 'error';
export type MascotProps = {
  state?: MascotState;
  gazeTarget?: { x: number; y: number };
  size?: number;
  /** Pass useIsFocused() or equivalent when screen stays mounted offscreen. */
  active?: boolean;
  style?: StyleProp<ViewStyle>;
  onStateChange?: (state: MascotState) => void;
};
const names: Record<MascotState, string> = {idle:'대기 중',typing:'입력 중',thinking:'답변 생성 중',streaming:'답변 출력 중',done:'답변 완료',error:'오류'};

/** Offline SVG renderer using the project's existing react-native-webview dependency. */
export function MascotCharacter({ state = 'idle', gazeTarget, size = 120, active = true, style, onStateChange }: MascotProps) {
  const web = useRef<WebView<object>>(null);
  const [ready, setReady] = useState(false);
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  const [reduceMotion, setReduceMotion] = useState<boolean | null>(null);
  const [displayState, setDisplayState] = useState<MascotState>(state);
  useEffect(() => {
    let live = true;
    AccessibilityInfo.isReduceMotionEnabled().then(v => {if (live) setReduceMotion(v);}).catch(() => {if(live)setReduceMotion(true);});
    const motion = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion);
    const app = AppState.addEventListener('change', value => setForeground(value === 'active'));
    return () => {live=false;motion.remove();app.remove();};
  }, []);
  // Stable source: state updates do not reload the WebView or replace the SVG.
  const source = useMemo(() => ({ html: MASCOT_HTML }), []);
  const command = useCallback(() => {
    if (!ready) return;
    web.current?.injectJavaScript(`window.applyMascotCommand(${JSON.stringify({state, gazeTarget, reduceMotion, active:active && foreground})}); true;`);
  }, [ready, state, gazeTarget?.x, gazeTarget?.y, reduceMotion, active, foreground]);
  useEffect(command, [command]);
  const onMessage = (event: WebViewMessageEvent) => {
    try {
      const message = JSON.parse(event.nativeEvent.data);
      if(message.type==='ready') setReady(true);
      if(message.type==='state' && message.state in names) {setDisplayState(message.state);onStateChange?.(message.state);}
    } catch { /* Ignore unrelated bridge messages. */ }
  };
  return <View style={[{width:size,height:size},style]} accessible accessibilityRole="image" accessibilityLabel={`챗봇: ${names[displayState]}`} pointerEvents="none">
    {reduceMotion!==null && <WebView<object> ref={web} source={source} onMessage={onMessage}
      onLoadStart={() => setReady(false)} javaScriptEnabled scrollEnabled={false} bounces={false}
      originWhitelist={['about:blank']} onShouldStartLoadWithRequest={r => r.url==='about:blank'}
      style={{backgroundColor:'transparent',width:size+32,height:size+32}} containerStyle={{backgroundColor:'transparent',position:'absolute',left:-16,top:-16,width:size+32,height:size+32}}
      accessible={false} androidLayerType="hardware" />}
  </View>;
}
