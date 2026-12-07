import { Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { useTodayRoutineStore } from '@/stores/useTodayRoutineStore';
import { poseBodyView } from '@/services/poseExerciseIds';
export default function ExerciseGuides() {
  const routine = useTodayRoutineStore(s => s.routineSnapshot);
  return <SafeAreaView style={{ flex: 1, backgroundColor: '#fff', padding: 20 }}>
    <Pressable onPress={() => router.back()}><Text>‹ 돌아가기</Text></Pressable>
    <Text style={{ fontSize: 24, fontWeight: '700', marginVertical: 20 }}>운동 전 자세 확인</Text>
    <ScrollView>{!routine && <Text>루틴을 먼저 선택해 주세요.</Text>}
      {routine?.exercises.map(e => <View key={e.id} style={{ padding: 18, marginBottom: 14, backgroundColor: '#f3f6ff', borderRadius: 12 }}>
        <Text style={{ fontSize: 19, fontWeight: '700' }}>{e.name}</Text>
        <Text style={{ marginTop: 12, fontWeight: '600' }}>시작 자세</Text><Text>{e.preparation || '종목 안내를 확인한 후 준비해 주세요.'}</Text>
        <Text style={{ marginTop: 12, fontWeight: '600' }}>촬영 방향</Text><Text>{poseBodyView(e.exerciseId) === 'side' ? '측면에서 전신이 보이게 촬영해 주세요.' : poseBodyView(e.exerciseId) === 'front' ? '정면에서 전신이 보이게 촬영해 주세요.' : '아직 촬영 방향이 등록되지 않았어요.'}</Text>
        <Text style={{ marginTop: 12, fontWeight: '600' }}>핵심 동작</Text><Text>{e.instructions || '상세 안내 준비 중이에요.'}</Text>
        <Text style={{ marginTop: 12, fontWeight: '600' }}>주의사항</Text><Text>{e.precautions || '무리하지 말고 통증이 생기면 중단해 주세요.'}</Text>
      </View>)}
    </ScrollView>
    <Pressable disabled={!routine} onPress={() => router.replace('/workout-preparation')} style={{ padding: 18, backgroundColor: routine ? '#2563eb' : '#ddd', borderRadius: 10 }}><Text style={{ color: '#fff', textAlign: 'center' }}>확인했어요 · 촬영 준비하기</Text></Pressable>
  </SafeAreaView>;
}
