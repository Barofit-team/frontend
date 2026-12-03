export const AI_FAILURE_CODES = ['MODEL_INIT_FAILED', 'INFERENCE_FAILED', 'ANALYZER_FAILED', 'LOCAL_TTS_FAILED'] as const;
export type AiFailureCode = typeof AI_FAILURE_CODES[number];
export interface AiFailureEvent {
  code: AiFailureCode;
  platform: 'IOS' | 'ANDROID' | 'WEB' | 'OTHER';
  appVersion: string;
  osVersion: string;
  modelVersion: string;
  analyzerVersion: string;
  occurredAt: string;
  occurrences: number;
}

/** Best-effort, memory-only failure reports. No durable queue, token refresh or unbounded retry. */
export function createAiFailureBuffer(deps: {
  token: () => Promise<string | null>;
  send: (events: AiFailureEvent[], token: string) => Promise<void>;
  now?: () => number;
  schedule?: (fn: () => void, delay: number) => ReturnType<typeof setTimeout>;
  cancel?: (timer: ReturnType<typeof setTimeout>) => void;
}) {
  const now = deps.now ?? Date.now;
  const schedule = deps.schedule ?? setTimeout;
  const cancel = deps.cancel ?? clearTimeout;
  const pending = new Map<AiFailureCode, AiFailureEvent>();
  const lastSent = new Map<AiFailureCode, number>();
  let ownerToken: string | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inFlight = false;
  const clear = () => {
    if (timer !== null) cancel(timer);
    timer = null;
    pending.clear();
    lastSent.clear();
    ownerToken = null;
  };
  const readyAt = (code: AiFailureCode) => (lastSent.get(code) ?? -Infinity) + 300_000;
  const plan = () => {
    if (timer !== null || pending.size === 0) return;
    const delay = Math.max(10_000, Math.min(...[...pending.keys()].map(readyAt)) - now());
    timer = schedule(() => { timer = null; void flush(); }, delay);
  };
  const flush = async () => {
    if (inFlight || !pending.size) return;
    inFlight = true;
    try {
      const token = await deps.token();
      if (!token || token !== ownerToken) { clear(); return; }
      const events = [...pending.values()].filter(event => readyAt(event.code) <= now());
      if (!events.length) return;
      for (const event of events) {
        pending.delete(event.code);
        lastSent.set(event.code, now());
      }
      await deps.send(events, token);
    } catch {
      // Reporting failures never affect the workout and never recursively report themselves.
      pending.clear();
    } finally {
      inFlight = false;
      plan();
    }
  };
  return {
    async record(event: AiFailureEvent) {
      try {
        if (!AI_FAILURE_CODES.includes(event.code)) return;
        const queued = pending.get(event.code);
        if (queued) {
          // Native failures may repeat every frame; avoid a secure-storage read per frame.
          // Account ownership is checked again immediately before transmission.
          pending.set(event.code, { ...queued, occurrences: Math.min(100, queued.occurrences + 1) });
          plan();
          return;
        }
        const token = await deps.token();
        if (!token) { clear(); return; }
        if (ownerToken !== token) { clear(); ownerToken = token; }
        const current = pending.get(event.code);
        pending.set(event.code, current
          ? { ...current, occurrences: Math.min(100, current.occurrences + 1) }
          : { ...event, occurrences: 1 });
        plan();
      } catch { /* Secure storage failures must not break model execution. */ }
    },
    flush,
    clear,
  };
}
