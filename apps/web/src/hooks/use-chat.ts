"use client";

import { useCallback, useEffect, useReducer, useRef } from "react";
import {
  CHAT_PATH,
  WS_CLOSE_CODE,
  type ChatErrorCode,
  type ChatMessage,
  type ChatServerMessage,
} from "@coderoom/shared";
import { createMessageRef } from "@/lib/ids";
import { getServerWsUrl } from "@/lib/server-url";

export type ChatStatus = "connecting" | "online" | "offline" | "full";

export interface ChatError {
  code: ChatErrorCode;
  message: string;
  /** Texto da mensagem recusada, para devolver ao campo de digitação. */
  draft: string | null;
}

interface ChatState {
  status: ChatStatus;
  messages: ChatMessage[];
  /** Mensagens que chegaram com o painel recolhido e ainda não foram vistas. */
  unread: number;
  /** TTL da sala, informado pelo servidor ao conectar. */
  ttlMinutes: number | null;
  error: ChatError | null;
  /** True enquanto o servidor pede para esperar (rate limit). */
  blocked: boolean;
  /** Painel aberto? Fica no reducer para o cálculo de não lidas ficar em um lugar só. */
  open: boolean;
}

type ChatAction =
  | { type: "open"; open: boolean }
  | { type: "status"; status: ChatStatus }
  | { type: "history"; messages: ChatMessage[]; ttlMinutes: number }
  | { type: "message"; message: ChatMessage }
  | { type: "error"; error: ChatError; blocked: boolean }
  | { type: "unblock" }
  | { type: "dismiss-error" };

function reducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case "open":
      return { ...state, open: action.open, unread: action.open ? 0 : state.unread };
    case "status":
      return state.status === action.status ? state : { ...state, status: action.status };
    case "history":
      // O servidor é a fonte da verdade: ao reconectar, o histórico substitui a lista local.
      return { ...state, messages: action.messages, ttlMinutes: action.ttlMinutes };
    case "message": {
      if (state.messages.some((message) => message.id === action.message.id)) {
        return state;
      }
      return {
        ...state,
        messages: [...state.messages, action.message],
        unread: state.open ? state.unread : state.unread + 1,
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

const INITIAL_STATE: ChatState = {
  status: "connecting",
  messages: [],
  unread: 0,
  ttlMinutes: null,
  error: null,
  blocked: false,
  open: false,
};

const MAX_BACKOFF_MS = 8_000;
/** Guarda rascunhos só o suficiente para cobrir mensagens em voo. */
const MAX_TRACKED_DRAFTS = 50;

export interface ChatHandle extends ChatState {
  /** Envia uma mensagem. Devolve false se está sem conexão ou bloqueado por rate limit. */
  send: (text: string) => boolean;
  dismissError: () => void;
}

/**
 * Conexão com o relay de chat da sala. Envia `chat.join` ao abrir, recebe o
 * histórico, reconecta com backoff e conta não lidas enquanto o painel está fechado.
 */
export function useChat(
  roomId: string,
  peerId: string,
  author: { name: string; color: string },
  open: boolean,
): ChatHandle {
  const [state, dispatch] = useReducer(reducer, INITIAL_STATE);
  const socketRef = useRef<WebSocket | null>(null);
  const draftsRef = useRef(new Map<string, string>());
  /** Até quando o servidor pediu para esperar (epoch ms). Lido por `send`, fora do render. */
  const blockedUntilRef = useRef(0);
  const joinMessage = JSON.stringify({ type: "chat.join", author });

  useEffect(() => {
    dispatch({ type: "open", open });
  }, [open]);

  // O bloqueio de rate limit passa sozinho quando o prazo do servidor vence.
  useEffect(() => {
    if (!state.blocked) return undefined;
    const timer = window.setTimeout(
      () => dispatch({ type: "unblock" }),
      Math.max(0, blockedUntilRef.current - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [state.blocked]);

  useEffect(() => {
    const url = `${getServerWsUrl()}${CHAT_PATH}?room=${encodeURIComponent(roomId)}&peer=${encodeURIComponent(peerId)}`;
    let attempts = 0;
    let reconnectTimer: number | undefined;
    let disposed = false;

    const handleServerMessage = (message: ChatServerMessage) => {
      switch (message.type) {
        case "chat.history":
          dispatch({ type: "history", messages: message.messages, ttlMinutes: message.ttlMinutes });
          break;
        case "chat.message":
          dispatch({ type: "message", message: message.message });
          break;
        case "chat.error": {
          const draft = message.ref === undefined ? null : (draftsRef.current.get(message.ref) ?? null);
          if (message.ref !== undefined) {
            draftsRef.current.delete(message.ref);
          }
          const rateLimited = message.code === "rate_limited" && message.retryInMs !== undefined;
          if (rateLimited) {
            blockedUntilRef.current = Date.now() + (message.retryInMs ?? 0);
          }
          dispatch({
            type: "error",
            error: { code: message.code, message: message.message, draft },
            blocked: rateLimited,
          });
          break;
        }
      }
    };

    const connect = () => {
      if (disposed) return;
      const socket = new WebSocket(url);
      socketRef.current = socket;

      socket.onopen = () => {
        attempts = 0;
        dispatch({ type: "status", status: "online" });
        socket.send(joinMessage);
      };
      socket.onmessage = (event: MessageEvent<string>) => {
        handleServerMessage(JSON.parse(event.data) as ChatServerMessage);
      };
      socket.onclose = (event: CloseEvent) => {
        if (disposed) return;
        if (event.code === WS_CLOSE_CODE.ROOM_FULL) {
          dispatch({ type: "status", status: "full" });
          return;
        }
        // Qualquer outra queda (inclusive rede) tenta de novo com backoff.
        dispatch({ type: "status", status: "offline" });
        reconnectTimer = window.setTimeout(connect, Math.min(500 * 2 ** attempts++, MAX_BACKOFF_MS));
      };
    };

    connect();
    return () => {
      disposed = true;
      window.clearTimeout(reconnectTimer);
      socketRef.current?.close();
      socketRef.current = null;
    };
  }, [roomId, peerId, joinMessage]);

  const send = useCallback((text: string): boolean => {
    const socket = socketRef.current;
    if (socket === null || socket.readyState !== WebSocket.OPEN || Date.now() < blockedUntilRef.current) {
      return false;
    }
    const ref = createMessageRef();
    const drafts = draftsRef.current;
    if (drafts.size >= MAX_TRACKED_DRAFTS) {
      const oldest = drafts.keys().next().value;
      if (oldest !== undefined) drafts.delete(oldest);
    }
    drafts.set(ref, text);
    socket.send(JSON.stringify({ type: "chat.send", text, ref }));
    return true;
  }, []);

  const dismissError = useCallback(() => dispatch({ type: "dismiss-error" }), []);

  return { ...state, send, dismissError };
}
