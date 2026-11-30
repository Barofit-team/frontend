import { Image } from 'expo-image';
import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useFonts } from 'expo-font';

/** Explicit SVG dimensions and a base64 data URI keep Android's SVG decoder reliable. */
export function ringSource(progress:number) {
 const value=Math.min(100,Math.max(0,progress));
 const angle=value/100*2*Math.PI;
 const x=65+58.5*Math.sin(angle), y=65-58.5*Math.cos(angle);
 // SVG arcs start at 12 o'clock and sweep clockwise; no rotation transform required.
 const arc=value>=100
   ? '<circle cx="65" cy="65" r="58.5" fill="none" stroke="#3677F8" stroke-width="13"/>'
   : value>0 ? `<path d="M 65 6.5 A 58.5 58.5 0 ${value>50?1:0} 1 ${x} ${y}" fill="none" stroke="#3677F8" stroke-width="13" stroke-linecap="round"/>` : '';
 const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="130" height="130" viewBox="0 0 130 130"><circle cx="65" cy="65" r="58.5" fill="none" stroke="#F0F5FF" stroke-width="13"/>${arc}</svg>`;
 return `data:image/svg+xml;base64,${btoa(svg)}`;
}

type Props = { done?: boolean; onFinished?: () => void };
/** Visual progress waits at 90% until saving succeeds. */
export function PlanLoading({done=false,onFinished}:Props) {
 useFonts({'Pretendard-SemiBold':require('../../../assets/fonts/Pretendard-SemiBold.otf')});
 const [progress,setProgress]=useState(0);
 const finished=useRef(false);
 const callback=useRef(onFinished);callback.current=onFinished;
 useEffect(()=>{const timer=setInterval(()=>setProgress(p=>Math.min(done?100:90,p+1)),20);return()=>clearInterval(timer)},[done]);
 useEffect(()=>{if(!done||progress<100||finished.current)return;const timer=setTimeout(()=>{finished.current=true;callback.current?.()},180);return()=>clearTimeout(timer)},[done,progress]);
 return <View style={styles.container} accessibilityRole="progressbar" accessibilityLabel="맞춤 운동 플랜 준비 중" accessibilityValue={{min:0,max:100,now:progress}}>
  <View style={styles.group}>
   <View style={styles.ring}>
    <Image source={{uri:ringSource(progress)}} style={StyleSheet.absoluteFill} contentFit="contain" transition={0} cachePolicy="memory" accessible={false}/>
    <Text style={styles.percent}>{progress}%</Text>
   </View>
   <Text style={styles.heading}>{'맞춤 운동 플랜을\n생성하고 있어요'}</Text>
  </View>
 </View>;
}
const styles=StyleSheet.create({
 container:{flex:1,backgroundColor:'#FFFFFF',alignItems:'center',justifyContent:'center'},group:{alignItems:'center',gap:24},
 ring:{width:130,height:130,alignItems:'center',justifyContent:'center'},track:{position:'absolute',left:0,right:0,top:0,bottom:0,borderRadius:65,borderWidth:13,borderColor:'#F0F5FF'},arc:{position:'absolute',width:13,height:13,borderRadius:6.5,backgroundColor:'#3677F8'},
 percent:{fontFamily:'Pretendard-SemiBold',fontSize:32,lineHeight:42,letterSpacing:-0.64,color:'#2060DF',includeFontPadding:false},
 heading:{paddingHorizontal:20,paddingVertical:12,fontFamily:'Pretendard-SemiBold',fontSize:24,lineHeight:32,letterSpacing:-0.48,color:'#1F1F1F',textAlign:'center',includeFontPadding:false},
});
