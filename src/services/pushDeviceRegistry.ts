import { removePushDevice } from '@/services/engagementService';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
const key = 'barofit.engagementPushToken';
let registeredToken: string | null = null;
export async function rememberPushToken(token: string) {
  registeredToken = token;
  if (Platform.OS !== 'web') await SecureStore.setItemAsync(key, token);
}
export async function unregisterEngagementPush() {
  const token = registeredToken ?? (Platform.OS === 'web' ? null : await SecureStore.getItemAsync(key));
  registeredToken = null;
  if (token) await removePushDevice(token).catch(() => {});
  if (Platform.OS !== 'web') await SecureStore.deleteItemAsync(key);
}
