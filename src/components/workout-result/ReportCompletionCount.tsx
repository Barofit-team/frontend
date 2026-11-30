import { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';

/** A one-shot visual increment. The endpoint always remains the server count. */
export function ReportCompletionCount({ count }: { count: number | null }) {
  const offset = useRef(new Animated.Value(0)).current;
  const played = useRef(false);
  const previous = count === null ? null : Math.max(0, count - 1);
  useEffect(() => {
    if (count === null) return;
    if (played.current || count <= 0) { offset.setValue(1); return; }
    offset.setValue(0);
    const animation = Animated.timing(offset, {
      toValue: 1, duration: 480, easing: Easing.out(Easing.cubic), useNativeDriver: true,
    });
    const start = setTimeout(() => { played.current = true; animation.start(); }, 100);
    return () => { clearTimeout(start); animation.stop(); offset.setValue(1); };
  }, [count, offset]);
  if (count === null) return <Text style={styles.text}>—</Text>;
  return (
    <View style={styles.row} accessible accessibilityLabel={`${count}번째`}>
      <View style={styles.window} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {/* Invisible final text reserves width, including 9 -> 10. */}
        <Text style={[styles.text, styles.measure]}>{count}</Text>
        <Animated.View style={[styles.numbers, {transform:[{translateY:offset.interpolate({inputRange:[0,1],outputRange:[0,-24]})}]}]}>
          <Text style={styles.text}>{previous}</Text>
          <Text style={styles.text}>{count}</Text>
        </Animated.View>
      </View>
      <Text style={styles.text}>번째</Text>
    </View>
  );
}
const styles = StyleSheet.create({
  row: {flexDirection:'row', alignItems:'center'},
  window: {height:24, overflow:'hidden'},
  numbers: {position:'absolute',top:0,left:0,right:0},
  measure: {opacity:0},
  text: {fontFamily:'Pretendard-SemiBold',fontSize:16,lineHeight:24,letterSpacing:-0.32,includeFontPadding:false,color:'#2060DF',fontVariant:['tabular-nums'],textAlign:'center'},
});
