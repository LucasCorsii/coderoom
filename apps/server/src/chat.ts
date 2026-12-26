import {
  MAX_AUTHOR_NAME_CHARS,
  MAX_CHAT_MESSAGE_CHARS,
  MAX_CHAT_REF_LENGTH,
  type ChatAuthor,
  type ChatDelivery,
  type ChatErrorCode,
  type ChatMessage,
} from "@coderoom/shared";

/**
 * Lógica do relay de chat em funções puras: validação, histórico e rate limit.
 * Recebem estado e relógio (`now`) por parâmetro; o wiring do `ws` só as chama.
 */

/** Máximo de mensagens guardadas por sala (as mais recentes). */
export const CHAT_HISTORY_LIMIT = 200;

/** Rate limit por conexão (token bucket): rajada de `CHAT_RATE_CAPACITY` mensagens, depois 1 a cada `CHAT_RATE_REFILL_MS`. */
export const CHAT_RATE_CAPACITY = 5;
export const CHAT_RATE_REFILL_MS = 1000;

export const CHAT_ERROR_MESSAGES: Record<ChatErrorCode, string> = {
  bad_request: "Mensagem inválida.",
  invalid_join: "Nome ou cor inválidos para entrar no chat.",
  not_joined: "Entre na sala antes de enviar mensagens.",
  invalid_message: "A mensagem não pode estar vazia.",
  message_too_long: `A mensagem passa do limite de ${MAX_CHAT_MESSAGE_CHARS} caracteres.`,
  rate_limited: "Muitas mensagens em sequência. Espere um instante e tente de novo.",
};

type Validated<T> = { ok: true; value: T } | { ok: false; error: ChatErrorCode };

/* ─────────────────────────── Validação ─────────────────────────── */

const COLOR_PATTERN = /^#[0-9a-f]{6}$/i;

/** Nome obrigatório (1 a `MAX_AUTHOR_NAME_CHARS` caracteres) e cor `#rrggbb`. */
export function validateAuthor(input: unknown): Validated<ChatAuthor> {
  if (typeof input !== "object" || input === null) {
    return { ok: false, error: "invalid_join" };
  }
  const { name, color } = input as Record<string, unknown>;
  if (typeof name !== "string" || typeof color !== "string") {
    return { ok: false, error: "invalid_join" };
  }
  const trimmedName = name.trim();
  if (trimmedName.length === 0 || trimmedName.length > MAX_AUTHOR_NAME_CHARS) {
    return { ok: false, error: "invalid_join" };
  }
  if (!COLOR_PATTERN.test(color)) {
    return { ok: false, error: "invalid_join" };
  }
  return { ok: true, value: { name: trimmedName, color: color.toLowerCase() } };
}

/** Texto obrigatório, sem espaços nas pontas, de até `MAX_CHAT_MESSAGE_CHARS` caracteres. */
export function validateText(input: unknown): Validated<string> {
  if (typeof input !== "string") {
    return { ok: false, error: "invalid_message" };
  }
  if (input.length > MAX_CHAT_MESSAGE_CHARS) {
    return { ok: false, error: "message_too_long" };
  }
  const text = input.trim();
  if (text.length === 0) {
    return { ok: false, error: "invalid_message" };
  }
  return { ok: true, value: text };
}

type ParsedInbound =
  | { kind: "join"; author: unknown }
  | { kind: "send"; text: unknown; ref: string | undefined };

/**
 * Verifica a forma da mensagem vinda do cliente. Não valida autor nem texto —
 * isso é papel de `validateAuthor` e `validateText`.
 */
export function parseInbound(raw: unknown): ParsedInbound | null {
  if (typeof raw !== "object" || raw === null) {
    return null;
  }
  const record = raw as Record<string, unknown>;
  if (record.type === "chat.join") {
    return { kind: "join", author: record.author };
  }
  if (record.type === "chat.send") {
    const ref =
      typeof record.ref === "string" && record.ref.length <= MAX_CHAT_REF_LENGTH ? record.ref : undefined;
    return { kind: "send", text: record.text, ref };
  }
  return null;
}

/* ─────────────────────────── Histórico ─────────────────────────── */

/** Registro interno: a mensagem como vai ao cliente + o par que enviou. */
export interface StoredMessage {
  message: ChatMessage;
  peerId: string;
}

/** Histórico por sala: nome da sala → mensagens, da mais antiga para a mais recente. */
export type ChatHistory = Map<string, StoredMessage[]>;

export function createChatHistory(): ChatHistory {
  return new Map();
}

/** Guarda a mensagem e descarta as mais antigas acima de `CHAT_HISTORY_LIMIT`. */
export function appendMessage(history: ChatHistory, roomName: string, stored: StoredMessage): void {
  const messages = history.get(roomName) ?? [];
  messages.push(stored);
  if (messages.length > CHAT_HISTORY_LIMIT) {
    messages.splice(0, messages.length - CHAT_HISTORY_LIMIT);
  }
  history.set(roomName, messages);
}

/** Cópia do histórico da sala (para usar sem expor o array interno). */
export function getHistory(history: ChatHistory, roomName: string): StoredMessage[] {
  return [...(history.get(roomName) ?? [])];
}

export function clearHistory(history: ChatHistory, roomName: string): void {
  history.delete(roomName);
}

/**
 * Prepara uma mensagem para ir ao cliente `viewerPeerId`. É o único ponto em
 * que o par remetente é lido: no wire só sai a mensagem e a marca `own`.
 */
export function toDelivery(stored: StoredMessage, viewerPeerId: string | null): ChatDelivery {
  return { message: stored.message, own: stored.peerId === viewerPeerId };
}

export function deliverHistory(history: ChatHistory, roomName: string, viewerPeerId: string): ChatDelivery[] {
  return getHistory(history, roomName).map((stored) => toDelivery(stored, viewerPeerId));
}

/* ─────────────────────── Rate limit (token bucket) ─────────────────────── */

export interface TokenBucket {
  readonly capacity: number;
  /** Milissegundos para repor 1 token. */
  readonly refillMs: number;
  /** Tokens disponíveis (pode ser fracionário). */
  tokens: number;
  /** Epoch ms do último refill. */
  updatedAt: number;
}

export function createTokenBucket(
  now: number,
  options: { capacity?: number; refillMs?: number } = {},
): TokenBucket {
  const capacity = options.capacity ?? CHAT_RATE_CAPACITY;
  return {
    capacity,
    refillMs: options.refillMs ?? CHAT_RATE_REFILL_MS,
    tokens: capacity,
    updatedAt: now,
  };
}

function refill(bucket: TokenBucket, now: number): void {
  const elapsed = Math.max(0, now - bucket.updatedAt);
  if (elapsed > 0) {
    bucket.tokens = Math.min(bucket.capacity, bucket.tokens + elapsed / bucket.refillMs);
  }
  // Relógio voltando não deve "roubar" tokens: mantém a maior marca vista.
  bucket.updatedAt = Math.max(bucket.updatedAt, now);
}

/** Consome 1 token se houver; senão informa quanto tempo falta para o próximo. */
export function takeToken(bucket: TokenBucket, now: number): { ok: true } | { ok: false; retryInMs: number } {
  refill(bucket, now);
  if (bucket.tokens >= 1) {
    bucket.tokens -= 1;
    return { ok: true };
  }
  return { ok: false, retryInMs: Math.ceil((1 - bucket.tokens) * bucket.refillMs) };
}

/* ─────────────────────── Fluxo de uma conexão ─────────────────────── */

export interface ChatConnection {
  /** Quem entrou; null até o `chat.join` ser aceito. */
  author: ChatAuthor | null;
  bucket: TokenBucket;
}

export function createChatConnection(now: number): ChatConnection {
  return { author: null, bucket: createTokenBucket(now) };
}

export type ChatInbound =
  | { type: "joined" }
  | { type: "message"; stored: StoredMessage }
  | { type: "rejected"; code: ChatErrorCode; ref?: string; retryInMs?: number };

/**
 * Interpreta uma mensagem JSON do cliente e aplica o efeito sobre a conexão e
 * o histórico. Devolve o que o wiring deve fazer: nada (join), fazer broadcast
 * (message) ou responder com erro (rejected).
 */
export function applyInbound(input: {
  raw: unknown;
  connection: ChatConnection;
  history: ChatHistory;
  /** Nome da sala no relay (chave do histórico). */
  roomName: string;
  /** Código da sala, como vai na mensagem. */
  roomId: string;
  /** Par que enviou a mensagem. Fica só no servidor: nunca vai ao cliente. */
  peerId: string;
  now: number;
  newId: () => string;
}): ChatInbound {
  const { raw, connection, history, roomName, roomId, peerId, now, newId } = input;

  const parsed = parseInbound(raw);
  if (parsed === null) {
    return { type: "rejected", code: "bad_request" };
  }

  if (parsed.kind === "join") {
    const author = validateAuthor(parsed.author);
    if (!author.ok) {
      return { type: "rejected", code: author.error };
    }
    connection.author = author.value;
    return { type: "joined" };
  }

  if (connection.author === null) {
    return { type: "rejected", code: "not_joined", ref: parsed.ref };
  }

  const text = validateText(parsed.text);
  if (!text.ok) {
    return { type: "rejected", code: text.error, ref: parsed.ref };
  }

  const rate = takeToken(connection.bucket, now);
  if (!rate.ok) {
    return { type: "rejected", code: "rate_limited", ref: parsed.ref, retryInMs: rate.retryInMs };
  }

  const stored: StoredMessage = {
    message: {
      id: newId(),
      roomId,
      author: connection.author,
      text: text.value,
      sentAt: now,
    },
    peerId,
  };
  appendMessage(history, roomName, stored);
  return { type: "message", stored };
}
