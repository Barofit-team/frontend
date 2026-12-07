import { useCallback, useState } from 'react';
import { Alert, Pressable, ScrollView, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect } from 'expo-router';
import { apiFetch } from '@/services/api';
import { getEngagement } from '@/services/engagementService';
import { getWorkoutPlanWeek } from '@/services/routineService';
import { previewPostpone, type PlanMove } from '@/services/planPostpone';
import { useWeeklyPlanStore } from '@/stores/useWeeklyPlanStore';
import { useAuthStore } from '@/stores/useAuthStore';
import { useTodayRoutineStore } from '@/stores/useTodayRoutineStore';
import { fetchAvailableRoutineItems } from '@/services/weeklyPlanService';
import type { RecommendedRoutineItem } from '@/types/weeklyPlan';
export default function PlanPostpone() {
 const owner=useAuthStore(s=>s.user?.id);const [moves,setMoves]=useState<PlanMove[]>([]);const [short,setShort]=useState<RecommendedRoutineItem[]>([]);const [busy,setBusy]=useState(false);const [loaded,setLoaded]=useState(false);const [today,setToday]=useState<string|null>(null);
 useFocusEffect(useCallback(()=>{let active=true;setLoaded(false);setMoves([]);
  void (async()=>{const state=await getEngagement();const week=state.weeks[0];if(!week)return;const plan=await getWorkoutPlanWeek(week.weekStart);
   const available=await fetchAvailableRoutineItems();if(!active||useAuthStore.getState().user?.id!==owner)return;
   setToday(state.asOf);setMoves(previewPostpone(plan.days,state.asOf,week.completedDates));setShort(available.filter(r=>r.difficulty==='BEGINNER'&&r.durationMinutes<=10).sort((a,b)=>a.durationMinutes-b.durationMinutes).slice(0,3));setLoaded(true);
  })().catch(()=>{if(active)Alert.alert('불러오지 못했어요','연결 상태를 확인하고 다시 들어와 주세요.');});return()=>{active=false;};
 },[owner]));
 const save=async()=>{if(busy||!moves.length)return;setBusy(true);try{
  await apiFetch(`/api/v1/workout-plans/${moves[0].beforeDate}/postpone`,{method:'POST',auth:true,ownerGuard:()=>useAuthStore.getState().user?.id===owner,body:JSON.stringify({expectedPlanId:moves[0].planId,expectedVersion:moves[0].version,expectedChanges:moves})});
  if(useAuthStore.getState().user?.id!==owner)return;
  await useWeeklyPlanStore.getState().loadWeeklyPlan();Alert.alert('일정을 미뤘어요','변경한 날짜를 기준으로 운동 알림이 제공돼요.');router.replace('/home');
 }catch{Alert.alert('변경하지 못했어요','완료된 날짜나 다른 기기에서 변경한 일정이 있을 수 있어요. 계획을 다시 확인해 주세요.');}finally{setBusy(false);}};
 return <SafeAreaView style={{flex:1,padding:20,backgroundColor:'#fff'}}><Pressable onPress={()=>router.back()}><Text>‹ 돌아가기</Text></Pressable><ScrollView><Text style={{fontSize:24,fontWeight:'700',marginVertical:24}}>오늘은 가볍게 해볼까요?</Text>
  {short.map(r=><Pressable key={r.id} style={{padding:16,backgroundColor:'#f3f6ff',marginBottom:10}} onPress={()=>{if(!r.routineSnapshot||!today)return;useTodayRoutineStore.getState().setPlan(r.routineSnapshot,today,'selected');router.push('/today-routine');}}><Text>{r.title} · 약 {r.durationMinutes}분</Text></Pressable>)}
  <Text style={{fontSize:20,fontWeight:'700',marginVertical:16}}>일정을 내일로 미루기</Text>
  {moves.map(m=><Text key={m.beforeDate} style={{marginBottom:12}}>{m.routineName}{'\n'}{m.beforeDate} → {m.afterDate}</Text>)}
  {loaded&&!moves.length&&<Text>이번 주 안에서 더 미룰 수 있는 일정이 없어요.</Text>}
  {!!moves.length&&<Pressable disabled={busy} onPress={()=>Alert.alert('이 일정으로 변경할까요?','위에 표시된 계획이 함께 이동하며 완료 기록은 유지돼요.',[{text:'취소',style:'cancel'},{text:'확인 후 저장',onPress:()=>void save()}])} style={{backgroundColor:'#2563eb',padding:18,borderRadius:10}}><Text style={{color:'#fff',textAlign:'center'}}>{busy?'저장 중…':'변경 확인하기'}</Text></Pressable>}
 </ScrollView></SafeAreaView>;
}
