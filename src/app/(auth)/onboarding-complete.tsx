import { Image } from 'expo-image';
import { Redirect, router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import { useEffect, useRef } from 'react';
import { useFonts } from 'expo-font';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAuthStore } from '@/stores/useAuthStore';

export default function OnboardingCompleteScreen() {
  useFonts({'Pretendard-SemiBold':require('../../../assets/fonts/Pretendard-SemiBold.otf')});
  const scale=useRef(new Animated.Value(0)).current;
  useEffect(()=>{const motion=Animated.timing(scale,{toValue:1,duration:360,easing:Easing.out(Easing.cubic),useNativeDriver:true});motion.start();return()=>motion.stop()},[scale]);
  const isOnboarded = useAuthStore((state) => state.isOnboarded);
  const insets = useSafeAreaInsets();
  if (!isOnboarded) return <Redirect href="/onboarding" />;
  return (
    <View style={styles.container}>

      <StatusBar style="dark" />
      <SafeAreaView style={styles.content} edges={['top', 'left', 'right']}>
        <View style={styles.hero}>
          <Animated.View style={{width:130,height:130,transform:[{scale}],opacity:scale}} accessibilityLabel="온보딩 완료" accessibilityRole="image">
            <Image source={require('../../../assets/images/onboarding/final-check.svg')} style={{position:'absolute',left:-16,top:-8,width:162,height:162}}/>
          </Animated.View>
          <Text style={styles.heading}>{'오늘 루틴이 준비됐어요\n바로 시작해봐요'}</Text>
        </View>
        <View style={[styles.footer, { paddingBottom: insets.bottom + 16 }]}>
          <Pressable accessibilityRole="button" accessibilityLabel="시작하기"
            onPress={() => router.replace('/home')}
            style={({ pressed }) => [styles.button, pressed && { opacity: 0.8 }]}>
            <Text style={styles.buttonText}>시작하기</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#FFFFFF',backgroundImage:'linear-gradient(to bottom, #DCE9FF 0%, #FFFFFF 46.86%)' },
  content: { flex: 1, paddingHorizontal: 16 },
  hero: { position:'absolute',left:0,right:0,top:0,bottom:0,alignItems:'center',justifyContent:'center',gap:24 },
  badge: { width: 128, height: 128, borderRadius: 64, backgroundColor: '#3473E9', borderWidth: 3,
    borderColor: '#2865DD', alignItems: 'center', justifyContent: 'center',
    boxShadow: '0px 4px 10px rgba(0, 0, 0, 0.18)' },
  check: { width: 44, height: 24, borderLeftWidth: 6, borderBottomWidth: 6, borderColor: '#FFFFFF',
    transform: [{ rotate: '-45deg' }], marginTop: -10 },
  heading: {paddingVertical:12,paddingHorizontal:20,color:'#1F1F1F',fontSize:24,lineHeight:32,letterSpacing:-0.48,fontFamily:'Pretendard-SemiBold',textAlign:'center',includeFontPadding:false },
  footer: {marginTop:'auto',paddingTop:16 },
  button: { height: 52, borderRadius: 8, backgroundColor: '#2060DF', alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: '#FFFFFF', fontFamily:'Pretendard-SemiBold',fontSize:16,lineHeight:24,letterSpacing:-0.32 },
});
