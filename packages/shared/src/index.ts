/**
 * Contrato compartilhado entre `@coderoom/web` e `@coderoom/server`.
 *
 * Só tipos, constantes e validadores puros — zero dependências — para que os
 * dois lados concordem sobre os mesmos limites, nomes de sala e formato das
 * mensagens de chat.
 */

/* ───────────────────────────── Salas ───────────────────────────── */

/** Máximo de participantes por sala. */
export const MAX_PARTICIPANTS_PER_ROOM = 4;

/** Tamanho do código da sala. */
export const ROOM_ID_LENGTH = 10;

/**
 * Alfabeto do código da sala: minúsculas, sem `0/o` nem `1/l/i`,
 * para não haver confusão quando o código é ditado ou digitado à mão.
 */
export const ROOM_ID_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

/** TTL padrão (em minutos) de uma sala vazia; o servidor pode alterá-lo via `ROOM_TTL_MINUTES`. */
export const DEFAULT_ROOM_TTL_MINUTES = 30;

/** Verifica se `value` é um código de sala no formato canônico. */
export function isRoomId(value: unknown): value is string {
  if (typeof value !== "string" || value.length !== ROOM_ID_LENGTH) {
    return false;
  }
  for (const char of value) {
    if (!ROOM_ID_ALPHABET.includes(char)) {
      return false;
    }
  }
  return true;
}

/** Aceita o código como as pessoas digitam (com espaços e maiúsculas) e devolve o formato canônico. */
export function normalizeRoomId(value: string): string {
  return value.trim().toLowerCase();
}

/* ─────────────────── Rotas do servidor WebSocket ─────────────────── */

/** `/sync/<roomId>`: sala de sync Yjs. Qualquer outro path também é uma sala, cujo nome é o próprio path. */
export const SYNC_PATH = "/sync";

/** `/chat?room=<roomId>`: relay de chat. */
export const CHAT_PATH = "/chat";

/**
 * Nome de uma sala do CodeRoom: é o path do WebSocket de sync
 * (`/sync/<roomId>`). O relay de chat da mesma sala usa este mesmo nome,
 * então limite de participantes e TTL valem para a sala inteira.
 */
export function syncRoomName(roomId: string): string {
  return `${SYNC_PATH}/${roomId}`;
}

/** Códigos de fechamento com que o servidor recusa uma conexão WebSocket. */
export const WS_CLOSE_CODE = {
  /** A sala já tem o máximo de participantes. */
  ROOM_FULL: 4003,
  /** Sala inexistente ou parâmetros inválidos. */
  INVALID_ROOM: 4004,
  /** O mesmo par abriu sockets demais na mesma sala. */
  TOO_MANY_CONNECTIONS: 4005,
} as const;

/* ───────────────────────────── Chat ───────────────────────────── */

export const MAX_CHAT_MESSAGE_CHARS = 2000;
export const MAX_AUTHOR_NAME_CHARS = 40;
/** Tamanho máximo do `ref` (id de correlação do cliente) aceito nas mensagens. */
export const MAX_CHAT_REF_LENGTH = 64;

/** Quem enviou a mensagem. Enviado pelo próprio cliente no `chat.join` (sem auth nesta fase). */
export interface ChatAuthor {
  name: string;
  /** Cor no formato `#rrggbb`, usada também no cursor do editor. */
  color: string;
}

export interface ChatMessage {
  id: string;
  roomId: string;
  author: ChatAuthor;
  text: string;
  /** Epoch em milissegundos. */
  sentAt: number;
}

/**
 * Mensagem como chega a cada cliente. `own` marca as que o próprio cliente
 * enviou — o servidor é quem sabe, então o identificador do remetente não
 * precisa circular pela rede.
 */
export interface ChatDelivery {
  message: ChatMessage;
  own: boolean;
}

export type ChatErrorCode =
  /** JSON inválido ou formato desconhecido. */
  | "bad_request"
  /** Nome ou cor fora do permitido no `chat.join`. */
  | "invalid_join"
  /** Tentou enviar mensagem antes do `chat.join`. */
  | "not_joined"
  /** Texto vazio ou que não é uma string. */
  | "invalid_message"
  /** Texto acima de `MAX_CHAT_MESSAGE_CHARS`. */
  | "message_too_long"
  /** Estourou o rate limit (token bucket) da conexão. */
  | "rate_limited";

/** Mensagens que o cliente envia ao relay de chat. */
export type ChatClientMessage =
  /** Primeira mensagem da conexão: identifica quem entrou. */
  | { type: "chat.join"; author: ChatAuthor }
  /** Envia uma mensagem. `ref` volta nos erros para o cliente saber qual envio falhou. */
  | { type: "chat.send"; text: string; ref?: string };

/** Mensagens que o relay de chat envia aos clientes. */
export type ChatServerMessage =
  /** Enviada ao conectar: histórico da sala e por quanto tempo ela sobrevive vazia. */
  | { type: "chat.history"; messages: ChatDelivery[]; ttlMinutes: number }
  /** Broadcast para todos da sala, incluindo quem enviou (que recebe `own: true`). */
  | { type: "chat.message"; delivery: ChatDelivery }
  /** Erro referente à última mensagem enviada por esta conexão. */
  | {
      type: "chat.error";
      code: ChatErrorCode;
      message: string;
      ref?: string;
      retryInMs?: number;
    };
