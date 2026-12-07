import { rememberPushToken } from '@/services/pushDeviceRegistry';
import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { useAuthStore } from '@/stores/useAuthStore';
import { registerPushDevice, visitEngagement } from '@/services/engagementService';

/** Foreground heartbeats use the server's Korean date; opening a notification never starts exercise automatically. */
export function useWeeklyEngagement() {
  const owner = useAuthStore(s => s.user?.id);
  const onboarded = useAuthStore(s => s.isOnboarded);
  useEffect(() => {
    if (!owner || owner === 'dev-user' || !onboarded) return;
    let active = true;
    const guard = () => active && useAuthStore.getState().user?.id === owner;
    const visit = () => { if (guard()) void visitEngagement(guard).catch(() => {}); };
    const register = async () => {
      await visitEngagement(guard);
      if (!guard() || Platform.OS === 'web') return;
      const projectId = Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId ?? process.env.EXPO_PUBLIC_EAS_PROJECT_ID;
      if (!projectId || !(await Notifications.getPermissionsAsync()).granted) return;
      const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
      if (!guard()) return;
      await registerPushDevice(token, guard); await rememberPushToken(token);
    };
    void register().catch(() => {});
    const app = AppState.addEventListener('change', state => { if (state === 'active') visit(); });
    const interval = setInterval(() => { if (AppState.currentState === 'active') visit(); }, 5 * 60 * 1000);
    if (Platform.OS === 'web') return () => { active = false; app.remove(); clearInterval(interval); };
    const handle = (response: Notifications.NotificationResponse) => {
      const data = response.notification.request.content.data;
      if (!guard() || !data || data.owner !== owner) return;
      if (data.route === '/plan-postpone') router.push('/plan-postpone');
      else if (data.route === '/today-routine') router.push('/today-routine');
    };
    const push = Notifications.addNotificationResponseReceivedListener(handle);
    void Notifications.getLastNotificationResponseAsync().then(response => {
      if (response) { handle(response); void Notifications.clearLastNotificationResponseAsync(); }
    });
    const rotated = Notifications.addPushTokenListener(() => { void register().catch(() => {}); });
    return () => { active = false; app.remove(); clearInterval(interval); push.remove(); rotated.remove(); };
  }, [owner, onboarded]);
}
