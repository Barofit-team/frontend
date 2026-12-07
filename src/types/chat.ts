export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  created_at: string;
}

export interface ChatSession {
  session_id: string;
  created_at: string;
  updated_at: string;
  message_count: number;
}

export interface ChatHistory extends ChatSession {
  messages: ChatMessage[];
}

export interface ChatResponse {
  session_id: string;
  answer: string;
  success: boolean;
  error: string | null;
  tools_used: string[];
  iterations: number;
  mock_mode: boolean;
  mock_llm: boolean;
}

export interface ChatIndexEntry extends ChatSession {
  title: string;
}
