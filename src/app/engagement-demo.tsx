import { useState } from 'react';
import { Alert, Pressable, ScrollView, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { demoEngagement, type EngagementState } from '@/services/engagementService';
export default function EngagementDemo() {
 const [state,setState]=useState<EngagementState|null>(null);const [busy,setBusy]=useState(false);
 if (!__DEV__ || process.env.EXPO_PUBLIC_ENGAGEMENT_DEMO !== '1') return null;
 const run=async(action:'reset'|'time'|'complete',body:object={})=>{if(busy)return;setBusy(true);try{setState(await demoEngagement(action,body));}catch{Alert.alert('시연 요청 실패','서버 시연 기능과 허용 계정을 확인해 주세요.');}finally{setBusy(false);}};
 const buttons:[string,()=>void][]=[
  ['첫 운동 전으로 초기화',()=>void run('reset',{firstWorkout:true,shields:false})],
  ['주간 1/3 · 연속 3주 · 방어권 있음',()=>void run('reset',{firstWorkout:false,shields:true})],
  ['주간 1/3 · 연속 3주 · 방어권 없음',()=>void run('reset',{firstWorkout:false,shields:false})],
  ['토요일 22시 알림 실행',()=>void run('time',{now:'2026-12-12T13:00:00Z',absent:true})],
  ['일요일 22시 알림 실행',()=>void run('time',{now:'2026-12-13T13:00:00Z',absent:true})],
  ['시연 날짜 운동 완료',()=>void run('complete')],
  ['다음 월요일 · 주 종료 정산',()=>void run('time',{now:'2026-12-13T15:00:00Z'})],
 ];
 return <SafeAreaView style={{flex:1,padding:20,backgroundColor:'#fff'}}><Pressable onPress={()=>router.back()}><Text>‹ 돌아가기</Text></Pressable><ScrollView><Text style={{fontSize:24,marginVertical:20}}>허용된 시연 계정 전용</Text><Text>실제 운동·경험치 기록은 변경하지 않아요. 시간 이동은 순서대로 진행하며 되돌리려면 초기화해 주세요.</Text>{buttons.map(([label,action])=><Pressable key={label} disabled={busy} onPress={action} style={{padding:16,marginVertical:6,backgroundColor:'#eef3ff',borderRadius:10}}><Text>{label}</Text></Pressable>)}{state&&<Text selectable>{JSON.stringify(state,null,2)}</Text>}</ScrollView></SafeAreaView>;
}
