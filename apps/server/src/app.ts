import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { WebSocket, WebSocketServer, type RawData } from "ws";
import { docs, setupWSConnection } from "y-websocket/bin/utils";
import {
  CHAT_PATH,
  WS_CLOSE_CODE,
  isRoomId,
  syncRoomName,
  type ChatServerMessage,
} from "@coderoom/shared";
import {
  CHAT_ERROR_MESSAGES,
  applyInbound,
  clearHistory,
  createChatConnection,
  createChatHistory,
  deliverHistory,
  toDelivery,
  type ChatHistory,
  type StoredMessage,
} from "./chat.js";
import type { Config } from "./config.js";
import { createId } from "./ids.js";
import {
  admitPeer,
  createRoomsState,
  disconnectPeer,
  sweepExpiredRooms,
  type RoomsState,
} from "./rooms.js";

export interface CodeRoomServer {
  http: Server;
  sync: WebSocketServer;
  chat: WebSocketServer;
  /** Aplica o TTL agora e devolve os nomes das salas removidas. */
  sweep(): string[];
  close(): Promise<void>;
}

export interface CodeRoomServerOptions {
  /** Com que frequência as salas vazias expiradas são varridas. */
  sweepIntervalMs?: number;
  /** Relógio injetável (epoch ms), para testes determinísticos do TTL. */
  now?: () => number;
}

const DEFAULT_SWEEP_INTERVAL_MS = 60_000;
/** Ping em sockets de chat, para derrubar conexões mortas e liberar a vaga. */
const CHAT_PING_INTERVAL_MS = 30_000;
const SYNC_MAX_PAYLOAD_BYTES = 4 * 1024 * 1024;
const CHAT_MAX_PAYLOAD_BYTES = 64 * 1024;

type Refusal = "room_full" | "peer_limit";

const REFUSAL_REASONS: Record<Refusal, { code: number; reason: string }> = {
  room_full: { code: WS_CLOSE_CODE.ROOM_FULL, reason: "sala cheia" },
  peer_limit: { code: WS_CLOSE_CODE.TOO_MANY_CONNECTIONS, reason: "conexões demais para o mesmo par" },
};

/**
 * Um processo, uma porta. Toda decisão (limite de participantes, TTL,
 * validação, rate limit) vem das funções puras de `rooms.ts` e `chat.ts`;
 * aqui fica só o wiring do `ws` e do `y-websocket`.
 */
export function createCodeRoomServer(config: Config, options: CodeRoomServerOptions = {}): CodeRoomServer {
  const rooms: RoomsState = createRoomsState();
  const history: ChatHistory = createChatHistory();
  /** Sockets de chat por sala, para o broadcast. */
  const chatSockets = new Map<string, Set<WebSocket>>();
  const ttlMs = config.roomTtlMinutes * 60_000;
  const now = options.now ?? Date.now;

  const http = createServer(handleHttpRequest);
  // Duas instâncias sem servidor HTTP próprio: o `upgrade` decide qual atende.
  const sync = new WebSocketServer({ noServer: true, maxPayload: SYNC_MAX_PAYLOAD_BYTES });
  const chat = new WebSocketServer({ noServer: true, maxPayload: CHAT_MAX_PAYLOAD_BYTES });

  http.on("upgrade", (request, socket, head) => {
    const url = parseUrl(request);
    if (url === null) {
      socket.destroy();
      return;
    }
    const target = isChatUpgrade(url.pathname) ? chat : sync;
    target.handleUpgrade(request, socket, head, (ws) => {
      target.emit("connection", ws, request);
    });
  });

  sync.on("connection", handleSyncConnection);
  chat.on("connection", handleChatConnection);

  const sweeper = setInterval(sweep, options.sweepIntervalMs ?? DEFAULT_SWEEP_INTERVAL_MS);
  sweeper.unref();

  /** Remove as salas vazias há mais tempo que o TTL e libera os recursos delas. */
  function sweep(): string[] {
    const expired = sweepExpiredRooms(rooms, now(), ttlMs);
    for (const roomName of expired) {
      const doc = docs.get(roomName);
      if (doc !== undefined) {
        doc.destroy();
        docs.delete(roomName);
      }
      clearHistory(history, roomName);
      chatSockets.delete(roomName);
    }
    return expired;
  }

  function handleHttpRequest(request: IncomingMessage, response: ServerResponse): void {
    const url = parseUrl(request);
    if (url === null) {
      response.writeHead(400, { "content-type": "text/plain; charset=utf-8" });
      response.end("Requisição inválida.");
      return;
    }
    if (request.method === "GET" && url.pathname === "/health") {
      response.writeHead(200, {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      });
      response.end(JSON.stringify({ ok: true, rooms: rooms.size, ttlMinutes: config.roomTtlMinutes }));
      return;
    }
    response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    response.end("Não encontrado. Este servidor atende WebSocket em /sync/<sala> e /chat.");
  }

  /** `/sync/<sala>` (ou qualquer path fora de /chat): sala de sync Yjs cujo nome é o path. */
  function handleSyncConnection(ws: WebSocket, request: IncomingMessage): void {
    const url = parseUrl(request);
    ws.on("error", logSocketError);
    if (url === null) {
      ws.close(WS_CLOSE_CODE.INVALID_ROOM, "sala inválida");
      return;
    }
    const roomName = url.pathname;

    const admission = admitPeer(rooms, roomName, url.searchParams.get("peer"), createId);
    if (!admission.ok) {
      refuse(ws, admission.reason);
      return;
    }

    ws.on("close", () => disconnectPeer(rooms, roomName, admission.peerId, now()));
    setupWSConnection(ws, request, { docName: roomName });
  }

  /** `/chat?room=<código>&peer=<id>`: relay de chat da sala. */
  function handleChatConnection(ws: WebSocket, request: IncomingMessage): void {
    const url = parseUrl(request);
    ws.on("error", logSocketError);
    const roomId = url?.searchParams.get("room") ?? null;

    if (url === null || roomId === null || !isRoomId(roomId)) {
      ws.close(WS_CLOSE_CODE.INVALID_ROOM, "sala inválida");
      return;
    }

    // Mesmo nome da sala de sync: vaga e TTL valem para a sala inteira.
    const roomName = syncRoomName(roomId);
    const admission = admitPeer(rooms, roomName, url.searchParams.get("peer"), createId);
    if (!admission.ok) {
      refuse(ws, admission.reason);
      return;
    }

    const connection = createChatConnection(now());
    const peers = chatSockets.get(roomName) ?? new Set<WebSocket>();
    peers.add(ws);
    chatSockets.set(roomName, peers);

    // Participante novo recebe o histórico ao conectar.
    sendJson(ws, {
      type: "chat.history",
      messages: deliverHistory(history, roomName, admission.peerId),
      ttlMinutes: config.roomTtlMinutes,
    });

    let alive = true;
    ws.on("pong", () => {
      alive = true;
    });
    const ping = setInterval(() => {
      if (!alive) {
        ws.terminate();
        return;
      }
      alive = false;
      ws.ping();
    }, CHAT_PING_INTERVAL_MS);

    ws.on("message", (data: RawData, isBinary: boolean) => {
      // Frame binário não é JSON: cai em `bad_request` como qualquer payload ilegível.
      const result = applyInbound({
        raw: isBinary ? null : parseJson(data),
        connection,
        history,
        roomName,
        roomId,
        peerId: admission.peerId,
        now: now(),
        newId: createId,
      });

      if (result.type === "message") {
        broadcastDelivery(ws, peers, result.stored);
      } else if (result.type === "rejected") {
        sendJson(ws, {
          type: "chat.error",
          code: result.code,
          message: CHAT_ERROR_MESSAGES[result.code],
          ref: result.ref,
          retryInMs: result.retryInMs,
        });
      }
    });

    ws.on("close", () => {
      clearInterval(ping);
      peers.delete(ws);
      if (peers.size === 0) {
        chatSockets.delete(roomName);
      }
      disconnectPeer(rooms, roomName, admission.peerId, now());
    });
  }

  return {
    http,
    sync,
    chat,
    sweep,
    async close() {
      clearInterval(sweeper);
      for (const client of chat.clients) client.terminate();
      for (const client of sync.clients) client.terminate();
      await Promise.all([closeWebSocketServer(chat), closeWebSocketServer(sync)]);
      await new Promise<void>((resolve, reject) => {
        http.close((error) => (error ? reject(error) : resolve()));
      });
      for (const doc of docs.values()) {
        doc.destroy();
      }
      docs.clear();
    },
  };
}

/* ─────────────────────────── Auxiliares ─────────────────────────── */

/** Devolve `null` para alvos que o parser de URL rejeita (ex.: `//[`). */
function parseUrl(request: IncomingMessage): URL | null {
  try {
    return new URL(request.url ?? "/", "http://coderoom.local");
  } catch {
    return null;
  }
}

function isChatUpgrade(pathname: string): boolean {
  return pathname === CHAT_PATH || pathname.startsWith(`${CHAT_PATH}/`);
}

/** JSON inválido vira `null`, que o `parseInbound` rejeita como `bad_request`. */
function parseJson(data: RawData): unknown {
  try {
    return JSON.parse(toUtf8(data));
  } catch {
    return null;
  }
}

function toUtf8(data: RawData): string {
  if (Array.isArray(data)) {
    return Buffer.concat(data).toString("utf8");
  }
  if (data instanceof ArrayBuffer) {
    return Buffer.from(data).toString("utf8");
  }
  return data.toString("utf8");
}

function refuse(ws: WebSocket, reason: Refusal): void {
  ws.close(REFUSAL_REASONS[reason].code, REFUSAL_REASONS[reason].reason);
}

/**
 * Dois frames por mensagem: quem enviou recebe `own: true`. O identificador
 * do par remetente nunca vai ao wire — só o servidor o conhece.
 */
function broadcastDelivery(sender: WebSocket, peers: Set<WebSocket>, stored: StoredMessage): void {
  const toSender: ChatServerMessage = { type: "chat.message", delivery: toDelivery(stored, stored.peerId) };
  const toOthers: ChatServerMessage = { type: "chat.message", delivery: toDelivery(stored, null) };
  for (const peer of peers) {
    if (peer.readyState === WebSocket.OPEN) {
      peer.send(JSON.stringify(peer === sender ? toSender : toOthers));
    }
  }
}

function sendJson(ws: WebSocket, message: ChatServerMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(message));
  }
}

function closeWebSocketServer(server: WebSocketServer): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
  });
}

function logSocketError(error: Error): void {
  console.error("[coderoom] erro em conexão WebSocket:", error.message);
}
