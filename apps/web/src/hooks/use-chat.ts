"use client";

import { useCallback, useEffect, useReducer, useRef } from "react";
import { CHAT_PATH, WS_CLOSE_CODE, type ChatServerMessage } from "@coderoom/shared";
import { createMessageRef } from "@/lib/ids";
import { getServerWsUrl } from "@/lib/server-url";
import { chatReducer, INITIAL_CHAT_STATE, type ChatState } from "@/lib/chat-reducer";

export type { ChatError, ChatState, ChatStatus } from "@/lib/chat-reducer";

const MAX_BACKOFF_MS = 8_000;
/** Espera antes de reconectar depois que o servidor recusa por teto de sockets do par. */
const PEER_LIMIT_RETRY_MS = 2_000;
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
 *
 * `peerId` é o mesmo do socket de sync: o servidor conta um participante por par.
 */
export function useChat(
  roomId: string,
  peerId: string,
  author: { name: string; color: string },
  open: boolean,
): ChatHandle {
  const [state, dispatch] = useReducer(chatReducer, INITIAL_CHAT_STATE);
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
          dispatch({ type: "message", delivery: message.delivery });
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
        if (event.code === WS_CLOSE_CODE.TOO_MANY_CONNECTIONS) {
          // Sockets antigos deste navegador ainda no servidor: espera antes de tentar de novo.
          dispatch({ type: "status", status: "offline" });
          reconnectTimer = window.setTimeout(connect, PEER_LIMIT_RETRY_MS);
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
