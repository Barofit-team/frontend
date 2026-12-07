import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { claimCelebration } from '@/services/engagementService';
import { useAuthStore } from '@/stores/useAuthStore';
export default function EngagementCelebration() {
  const { id, kind } = useLocalSearchParams<{ id: string; kind: string }>();
  const owner = useAuthStore(s => s.user?.id);
  const [show, setShow] = useState(false);
  useEffect(() => { let active = true;
    if (!id) { router.back(); return; }
    const guard = () => active && useAuthStore.getState().user?.id === owner;
    void claimCelebration(id, guard).then(result => { if (!guard()) return; if (result.show) setShow(true); else router.back(); }).catch(() => { if (guard()) router.back(); });
    return () => { active = false; };
  }, [id, owner]);
  return <View style={{ flex: 1, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', padding: 28 }}>
    {!show ? <ActivityIndicator /> : <><Text style={{ fontSize: 64 }}>🎉</Text><Text style={{ fontSize: 26, fontWeight: '700', marginTop: 24 }}>{kind === 'STREAK_4' ? '4주 연속 목표 달성!' : '첫 주간 목표 달성!'}</Text><Text style={{ marginVertical: 20 }}>꾸준히 운동한 나에게 박수를 보내요.</Text><Pressable onPress={() => router.back()} style={{ backgroundColor: '#2563eb', padding: 18, borderRadius: 10 }}><Text style={{ color: '#fff' }}>계속하기</Text></Pressable></>}
  </View>;
}
