import type { ChatStreamEvent } from '@/types/chat';

// Network chunks need not end at a UTF-8 codepoint, line, or SSE event boundary.
export function createChatStreamParser(onEvent: (event: ChatStreamEvent) => void) {
  let buffer = '';
  const names = new Set(['start', 'status', 'delta', 'routine_cards', 'done', 'error']);
  return (chunk: string) => {
    buffer += chunk;
    if (buffer.length > 2_000_000) throw new Error('SSE frame too large');
    let match: RegExpExecArray | null;
    while ((match = /\r?\n\r?\n/.exec(buffer))) {
      const frame = buffer.slice(0, match.index);
      buffer = buffer.slice(match.index + match[0].length);
      let event = '';
      const data: string[] = [];
      for (const line of frame.split(/\r?\n/)) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
      }
      if (names.has(event) && data.length) onEvent({ event, data: JSON.parse(data.join('\n')) } as ChatStreamEvent);
    }
  };
}
