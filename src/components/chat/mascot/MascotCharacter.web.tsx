import { useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { MASCOT_HTML } from './mascot-html';
import type { MascotProps, MascotState } from './MascotCharacter';
export type { MascotState } from './MascotCharacter';

// Same supplied SVG/controller as native; isolated local document, no remote assets.
export function MascotCharacter({ state = 'idle', gazeTarget, size = 120, active = true, style, onStateChange }: MascotProps) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  const [reduced, setReduced] = useState(true);
  const callback = useRef(onStateChange);
  callback.current = onStateChange;
  const source = useMemo(() => MASCOT_HTML.replace('<script>', `<script>
    window.ReactNativeWebView={postMessage:function(value){parent.postMessage({barofitMascot:value},'*');}};
    window.addEventListener('message',function(e){if(e.source===parent && e.data?.type==='mascot-command')window.applyMascotCommand?.(e.data.command);});
  `), []);
  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReduced(media.matches);
    update(); media.addEventListener('change', update);
    const receive = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || typeof event.data?.barofitMascot !== 'string') return;
      try {
        const message = JSON.parse(event.data.barofitMascot);
        if (message.type === 'ready') setReady(true);
        if (message.type === 'state' && ['idle', 'typing', 'thinking', 'streaming', 'done', 'error'].includes(message.state)) callback.current?.(message.state as MascotState);
      } catch { /* Ignore malformed bridge messages. */ }
    };
    window.addEventListener('message', receive);
    return () => { media.removeEventListener('change', update); window.removeEventListener('message', receive); };
  }, []);
  useEffect(() => {
    if (ready) frame.current?.contentWindow?.postMessage({ type: 'mascot-command', command: { state, gazeTarget, active, reduceMotion: reduced } }, '*');
  }, [ready, state, gazeTarget?.x, gazeTarget?.y, active, reduced]);
  return <View style={[{ width: size, height: size }, style]} accessibilityLabel="로피 캐릭터" accessibilityRole="image" pointerEvents="none">
    <iframe ref={frame} title="로피 캐릭터 애니메이션" srcDoc={source} sandbox="allow-scripts" tabIndex={-1} onLoad={() => setReady(true)} style={{ position: 'absolute', left: -16, top: -16, border: 0, width: size + 32, height: size + 32, background: 'transparent' }} />
  </View>;
}
