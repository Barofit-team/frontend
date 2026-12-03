import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { tokenStorage } from '@/services/tokenStorage';
import { createAiFailureBuffer, type AiFailureCode } from '@/services/aiFailureBuffer';
import { AI_BUILD_METADATA } from '@/constants/aiBuildMetadata';

const baseUrl = (process.env.EXPO_PUBLIC_API_URL ?? '').replace(/\/+$/, '');
const safeVersion = (value: unknown) => {
  const text = String(value ?? 'unknown');
  return /^[A-Za-z0-9._-]{1,80}$/.test(text) ? text : 'unknown';
};
const buffer = createAiFailureBuffer({
  token: tokenStorage.getAccessToken,
  async send(events, token) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 5000);
    try {
      // Deliberately bypass apiFetch: no request-body logging or auth/session side effects.
      await fetch(`${baseUrl}/api/v1/workout-sessions/telemetry/ai-failures`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ events }),
        signal: abort.signal,
      });
    } finally { clearTimeout(timer); }
  },
});

/** Only fatal model/runtime or final local speech failures. Never pass Error, frames or text. */
export function reportAiFailure(code: AiFailureCode): void {
  if (!baseUrl || process.env.EXPO_PUBLIC_AI_TELEMETRY_ENABLED === 'false') return;
  void buffer.record({
    code,
    platform: Platform.OS === 'ios' ? 'IOS' : Platform.OS === 'android' ? 'ANDROID' : Platform.OS === 'web' ? 'WEB' : 'OTHER',
    appVersion: safeVersion(Constants.expoConfig?.version),
    osVersion: safeVersion(Platform.Version),
    modelVersion: AI_BUILD_METADATA.modelVersion,
    analyzerVersion: AI_BUILD_METADATA.analyzerVersion,
    occurredAt: new Date().toISOString(),
    occurrences: 1,
  });
}

/** Flush before backgrounding; transport remains bounded and best-effort. */
export const flushAiFailures = buffer.flush;
export const clearAiFailures = buffer.clear;
