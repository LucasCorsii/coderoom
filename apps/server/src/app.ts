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
  getHistory,
  type ChatHistory,
} from "./chat.js";
import type { Config } from "./config.js";
import { createId } from "./ids.js";
import { admitPeer, createRoomsState, disconnectPeer, sweepExpiredRooms, type RoomsState } from "./rooms.js";

export interface CodeRoomServer {
  http: Server;
  sync: WebSocketServer;
  chat: WebSocketServer;
  close(): Promise<void>;
}

export interface CodeRoomServerOptions {
  /** Com que frequência as salas vazias expiradas são varridas. */
  sweepIntervalMs?: number;
}

const DEFAULT_SWEEP_INTERVAL_MS = 60_000;
/** Ping em sockets de chat, para derrubar conexões mortas e liberar a vaga. */
const CHAT_PING_INTERVAL_MS = 30_000;
const SYNC_MAX_PAYLOAD_BYTES = 4 * 1024 * 1024;
const CHAT_MAX_PAYLOAD_BYTES = 64 * 1024;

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

  const http = createServer(handleHttpRequest);
  // Duas instâncias sem servidor HTTP próprio: o `upgrade` decide qual atende.
  const sync = new WebSocketServer({ noServer: true, maxPayload: SYNC_MAX_PAYLOAD_BYTES });
  const chat = new WebSocketServer({ noServer: true, maxPayload: CHAT_MAX_PAYLOAD_BYTES });

  http.on("upgrade", (request, socket, head) => {
    const target = isChatUpgrade(parseUrl(request).pathname) ? chat : sync;
    target.handleUpgrade(request, socket, head, (ws) => {
      target.emit("connection", ws, request);
    });
  });

  sync.on("connection", handleSyncConnection);
  chat.on("connection", handleChatConnection);

  const sweeper = setInterval(sweepExpired, options.sweepIntervalMs ?? DEFAULT_SWEEP_INTERVAL_MS);
  sweeper.unref();

  /** Remove as salas vazias há mais tempo que o TTL e libera os recursos delas. */
  function sweepExpired(): void {
    for (const roomName of sweepExpiredRooms(rooms, Date.now(), ttlMs)) {
      const doc = docs.get(roomName);
      if (doc !== undefined) {
        void doc.destroy();
        docs.delete(roomName);
      }
      clearHistory(history, roomName);
      chatSockets.delete(roomName);
    }
  }

  function handleHttpRequest(request: IncomingMessage, response: ServerResponse): void {
    const { pathname } = parseUrl(request);
    if (request.method === "GET" && pathname === "/health") {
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
    const roomName = url.pathname;

    ws.on("error", logSocketError);
    const admission = admitPeer(rooms, roomName, url.searchParams.get("peer"), createId);
    if (!admission.ok) {
      ws.close(WS_CLOSE_CODE.ROOM_FULL, "sala cheia");
      return;
    }

    ws.on("close", () => disconnectPeer(rooms, roomName, admission.peerId, Date.now()));
    setupWSConnection(ws, request, { docName: roomName });
  }

  /** `/chat?room=<código>&peer=<id>`: relay de chat da sala. */
  function handleChatConnection(ws: WebSocket, request: IncomingMessage): void {
    const url = parseUrl(request);
    const roomId = url.searchParams.get("room");
    ws.on("error", logSocketError);

    if (roomId === null || !isRoomId(roomId)) {
      ws.close(WS_CLOSE_CODE.INVALID_ROOM, "sala inválida");
      return;
    }

    // Mesmo nome da sala de sync: vaga e TTL valem para a sala inteira.
    const roomName = syncRoomName(roomId);
    const admission = admitPeer(rooms, roomName, url.searchParams.get("peer"), createId);
    if (!admission.ok) {
      ws.close(WS_CLOSE_CODE.ROOM_FULL, "sala cheia");
      return;
    }

    const connection = createChatConnection(Date.now());
    const peers = chatSockets.get(roomName) ?? new Set<WebSocket>();
    peers.add(ws);
    chatSockets.set(roomName, peers);

    // Participante novo recebe o histórico ao conectar.
    sendJson(ws, {
      type: "chat.history",
      messages: getHistory(history, roomName),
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
        now: Date.now(),
        newId: createId,
      });

      if (result.type === "message") {
        broadcast(peers, { type: "chat.message", message: result.message });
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
      disconnectPeer(rooms, roomName, admission.peerId, Date.now());
    });
  }

  return {
    http,
    sync,
    chat,
    async close() {
      clearInterval(sweeper);
      for (const client of chat.clients) client.terminate();
      for (const client of sync.clients) client.terminate();
      await Promise.all([closeWebSocketServer(chat), closeWebSocketServer(sync)]);
      await new Promise<void>((resolve, reject) => {
        http.close((error) => (error ? reject(error) : resolve()));
      });
      for (const doc of docs.values()) {
        void doc.destroy();
      }
      docs.clear();
    },
  };
}

/* ─────────────────────────── Auxiliares ─────────────────────────── */

function parseUrl(request: IncomingMessage): URL {
  return new URL(request.url ?? "/", "http://coderoom.local");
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

function broadcast(peers: Set<WebSocket>, message: ChatServerMessage): void {
  const frame = JSON.stringify(message);
  for (const peer of peers) {
    if (peer.readyState === WebSocket.OPEN) {
      peer.send(frame);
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
