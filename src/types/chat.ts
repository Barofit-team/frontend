export interface RoutineCard {
  routine_id: string;
  name: string;
  category: string;
  exercises: string[];
  exercise_count: number;
  estimated_minutes: number | null;
  estimated_kcal: number | null;
  is_mock: boolean;
}
export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  created_at: string;
  response_type?: 'text' | 'routine_recommendation';
  recommended_routines?: RoutineCard[];
}
export interface ChatSession {
  session_id: string;
  created_at: string;
  updated_at: string;
  message_count: number;
}
export interface ChatHistory extends ChatSession { messages: ChatMessage[] }
export interface ChatResponse {
  session_id: string;
  answer: string;
  success: boolean;
  error: string | null;
  tools_used: string[];
  iterations: number;
  mock_mode: boolean;
  mock_llm: boolean;
  response_type?: 'text' | 'routine_recommendation';
  recommended_routines?: RoutineCard[];
}
export interface ChatIndexEntry extends ChatSession { title: string; last_message?: string }
export interface ChatSessionList { total: number; limit: number; offset: number; items: ChatIndexEntry[] }
export interface ChatUsage {
  limit: number;
  used: number;
  reserved: number;
  remaining: number;
  week_start: string;
  starts_at: string;
  resets_at: string;
  mock_mode: boolean;
}
export type ChatStreamEvent =
  | { event: 'start'; data: { session_id: string; replayed?: boolean } }
  | { event: 'status'; data: { stage: string; message?: string } }
  | { event: 'delta'; data: { text: string } }
  | { event: 'routine_cards'; data: { recommended_routines: RoutineCard[] } }
  | { event: 'done'; data: ChatResponse }
  | { event: 'error'; data: { code: string; message?: string; retryable?: boolean } };
