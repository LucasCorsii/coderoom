import type { ChatDelivery, ChatErrorCode } from "@coderoom/shared";

/**
 * Estado do chat do cliente, como funções puras (sem React, sem DOM) para
 * poder ser testado fora do navegador.
 */

export type ChatStatus = "connecting" | "online" | "offline" | "full";

export interface ChatError {
  code: ChatErrorCode;
  message: string;
  /** Texto da mensagem recusada, para devolver ao campo de digitação. */
  draft: string | null;
}

export interface ChatState {
  status: ChatStatus;
  /** Mensagens na ordem; `own` vem do servidor, que sabe quem enviou. */
  messages: ChatDelivery[];
  /** Mensagens que chegaram com o painel recolhido e ainda não foram vistas. */
  unread: number;
  /** TTL da sala, informado pelo servidor ao conectar. */
  ttlMinutes: number | null;
  error: ChatError | null;
  /** True enquanto o servidor pede para esperar (rate limit). */
  blocked: boolean;
  /** Painel aberto? Fica aqui para o cálculo de não lidas ficar em um lugar só. */
  open: boolean;
}

export type ChatAction =
  | { type: "open"; open: boolean }
  | { type: "status"; status: ChatStatus }
  | { type: "history"; messages: ChatDelivery[]; ttlMinutes: number }
  | { type: "message"; delivery: ChatDelivery }
  | { type: "error"; error: ChatError; blocked: boolean }
  | { type: "unblock" }
  | { type: "dismiss-error" };

export const INITIAL_CHAT_STATE: ChatState = {
  status: "connecting",
  messages: [],
  unread: 0,
  ttlMinutes: null,
  error: null,
  blocked: false,
  open: false,
};

export function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case "open":
      // Abrir o painel zera as não lidas; fechar apenas para de contar a partir daqui.
      return { ...state, open: action.open, unread: action.open ? 0 : state.unread };
    case "status":
      return state.status === action.status ? state : { ...state, status: action.status };
    case "history":
      // O servidor é a fonte da verdade: ao reconectar, o histórico substitui a lista local.
      return { ...state, messages: action.messages, ttlMinutes: action.ttlMinutes };
    case "message": {
      if (state.messages.some((delivery) => delivery.message.id === action.delivery.message.id)) {
        return state;
      }
      return {
        ...state,
        messages: [...state.messages, action.delivery],
        // Mensagem própria (o eco de um envio) nunca é "não lida".
        unread: state.open || action.delivery.own ? state.unread : state.unread + 1,
      };
    }
    case "error":
      return { ...state, error: action.error, blocked: action.blocked };
    case "unblock":
      return state.blocked ? { ...state, blocked: false } : state;
    case "dismiss-error":
      return state.error === null ? state : { ...state, error: null };
  }
}
