import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { WebSocket } from "ws";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { CHAT_PATH, WS_CLOSE_CODE, type ChatServerMessage } from "@coderoom/shared";
import { CHAT_RATE_CAPACITY } from "../chat.js";
import { createCodeRoomServer, type CodeRoomServer } from "../app.js";

/**
 * Integração do wiring: sobe o servidor de verdade e fala com ele por
 * WebSocket, para garantir que as funções puras estão ligadas corretamente.
 */

const CODE = "abcdefghj2";
const AUTHOR = { name: "Ana", color: "#f87171" };

type Frame = { json: ChatServerMessage } | { binary: Buffer };

interface Client {
  readonly opened: Promise<void>;
  /** Código com que a conexão foi fechada. */
  readonly closed: Promise<number>;
  nextJson(): Promise<ChatServerMessage>;
  nextBinary(): Promise<Buffer>;
  send(message: unknown): void;
  sendRaw(data: Buffer): void;
  close(): void;
}

let server: CodeRoomServer;
let base: string;
let httpBase: string;
const clients: WebSocket[] = [];

beforeAll(async () => {
  server = createCodeRoomServer({ port: 0, roomTtlMinutes: 30 }, { sweepIntervalMs: 60_000 });
  server.http.listen(0, "127.0.0.1");
  await once(server.http, "listening");
  const port = (server.http.address() as AddressInfo).port;
  base = `ws://127.0.0.1:${port}`;
  httpBase = `http://127.0.0.1:${port}`;
});

afterEach(() => {
  for (const ws of clients) {
    ws.terminate();
  }
  clients.length = 0;
});

afterAll(async () => {
  await server.close();
});

/** Abre um socket já colecionando os frames desde o início (nada se perde antes do `open`). */
function connect(path: string): Client {
  const ws = new WebSocket(`${base}${path}`);
  clients.push(ws);

  const frames: Frame[] = [];
  const waiters: Array<(frame: Frame) => void> = [];
  ws.on("message", (data, isBinary) => {
    const frame: Frame = isBinary
      ? { binary: Buffer.from(data as Buffer) }
      : { json: JSON.parse(String(data)) as ChatServerMessage };
    const waiter = waiters.shift();
    if (waiter) {
      waiter(frame);
    } else {
      frames.push(frame);
    }
  });

  const nextFrame = (): Promise<Frame> =>
    new Promise((resolve) => {
      const frame = frames.shift();
      if (frame) {
        resolve(frame);
      } else {
        waiters.push(resolve);
      }
    });
  const nextJson = async (): Promise<ChatServerMessage> => {
    for (;;) {
      const frame = await nextFrame();
      if ("json" in frame) {
        return frame.json;
      }
    }
  };
  const nextBinary = async (): Promise<Buffer> => {
    for (;;) {
      const frame = await nextFrame();
      if ("binary" in frame) {
        return frame.binary;
      }
    }
  };

  return {
    opened: new Promise<void>((resolve, reject) => {
      ws.once("open", () => resolve());
      ws.once("error", reject);
    }),
    closed: new Promise<number>((resolve) => {
      ws.once("close", (code) => resolve(code));
      // Depois do `open`, um erro só antecipa o `close`.
      ws.on("error", () => undefined);
    }),
    nextJson,
    nextBinary,
    send: (message) => ws.send(JSON.stringify(message)),
    sendRaw: (data) => ws.send(data),
    close: () => ws.close(),
  };
}

function chatPath(room: string, peer?: string): string {
  return `${CHAT_PATH}?room=${room}${peer === undefined ? "" : `&peer=${peer}`}`;
}

/** Entra no chat (consome o histórico) e devolve o cliente. */
async function joinChat(client: Client, author = AUTHOR): Promise<void> {
  await client.opened;
  expect((await client.nextJson()).type).toBe("chat.history");
  client.send({ type: "chat.join", author });
}

describe("HTTP", () => {
  it("GET /health responde o status do servidor", async () => {
    const response = await fetch(`${httpBase}/health`);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, ttlMinutes: 30 });
  });

  it("outras rotas respondem 404", async () => {
    const response = await fetch(`${httpBase}/qualquer-coisa`);

    expect(response.status).toBe(404);
  });
});

describe("relay de chat", () => {
  it("envia o histórico e o TTL da sala ao conectar", async () => {
    const ana = connect(chatPath(CODE, "ana"));
    await ana.opened;

    expect(await ana.nextJson()).toEqual({ type: "chat.history", messages: [], ttlMinutes: 30 });
  });

  it("faz broadcast para todos da sala, inclusive para quem enviou", async () => {
    const ana = connect(chatPath("hhh2345678", "ana"));
    const bruno = connect(chatPath("hhh2345678", "bruno"));
    await Promise.all([joinChat(ana), joinChat(bruno, { name: "Bruno", color: "#60a5fa" })]);

    ana.send({ type: "chat.send", text: "  olá  ", ref: "r1" });

    for (const received of await Promise.all([ana.nextJson(), bruno.nextJson()])) {
      expect(received).toMatchObject({
        type: "chat.message",
        message: { roomId: "hhh2345678", peerId: "ana", author: AUTHOR, text: "olá" },
      });
      if (received.type === "chat.message") {
        expect(received.message.id).toHaveLength(21);
        expect(received.message.sentAt).toBeGreaterThan(0);
      }
    }

    bruno.send({ type: "chat.send", text: "oi, Ana" });
    await Promise.all([ana.nextJson(), bruno.nextJson()]);
  });

  it("participante novo recebe o histórico ao conectar", async () => {
    const ana = connect(chatPath("hhh2345678", "ana"));
    await ana.opened;

    expect(await ana.nextJson()).toEqual({
      type: "chat.history",
      messages: [
        expect.objectContaining({ author: AUTHOR, text: "olá" }),
        expect.objectContaining({ author: { name: "Bruno", color: "#60a5fa" }, text: "oi, Ana" }),
      ],
      ttlMinutes: 30,
    });
  });

  it("rejeita quem envia antes de entrar", async () => {
    const bruno = connect(chatPath(CODE, "bruno"));
    await bruno.opened;
    await bruno.nextJson(); // histórico

    bruno.send({ type: "chat.send", text: "oi", ref: "r-antes" });

    expect(await bruno.nextJson()).toEqual({
      type: "chat.error",
      code: "not_joined",
      message: "Entre na sala antes de enviar mensagens.",
      ref: "r-antes",
    });
  });

  it("rejeita mensagem acima do limite e devolve o ref", async () => {
    const ana = connect(chatPath(CODE, "ana"));
    await joinChat(ana);

    ana.send({ type: "chat.send", text: "x".repeat(2001), ref: "r-grande" });

    expect(await ana.nextJson()).toMatchObject({ type: "chat.error", code: "message_too_long", ref: "r-grande" });
  });

  it("rejeita payload fora do protocolo", async () => {
    const ana = connect(chatPath(CODE, "ana"));
    await joinChat(ana);

    ana.send("isto não é json");
    expect(await ana.nextJson()).toMatchObject({ type: "chat.error", code: "bad_request" });

    ana.send({ type: "chat.explode" });
    expect(await ana.nextJson()).toMatchObject({ type: "chat.error", code: "bad_request" });

    ana.sendRaw(Buffer.from([0, 1, 2]));
    expect(await ana.nextJson()).toMatchObject({ type: "chat.error", code: "bad_request" });
  });

  it(`aplica o rate limit: rajada de ${CHAT_RATE_CAPACITY}, depois erro`, async () => {
    const ana = connect(chatPath("qrstuv7wxy", "ana"));
    await joinChat(ana);

    for (let i = 0; i < CHAT_RATE_CAPACITY; i++) {
      ana.send({ type: "chat.send", text: `mensagem ${i}` });
      expect((await ana.nextJson()).type).toBe("chat.message");
    }

    ana.send({ type: "chat.send", text: "uma a mais", ref: "r-excesso" });
    expect(await ana.nextJson()).toMatchObject({ type: "chat.error", code: "rate_limited", ref: "r-excesso" });
  });

  it("fecha a conexão quando o código da sala é inválido", async () => {
    const semSala = connect(CHAT_PATH);
    const salaInvalida = connect(chatPath("nao-e-codigo"));

    expect(await semSala.closed).toBe(WS_CLOSE_CODE.INVALID_ROOM);
    expect(await salaInvalida.closed).toBe(WS_CLOSE_CODE.INVALID_ROOM);
  });
});

describe("salas de sync Yjs", () => {
  it("inicia o protocolo y-websocket (SyncStep1) ao conectar", async () => {
    const ana = connect(`/sync/${CODE}?peer=ana`);
    await ana.opened;

    // messageSync = 0; o resto é o vetor de estado do documento.
    const syncStep1 = await ana.nextBinary();
    expect(syncStep1.byteLength).toBeGreaterThan(1);
    expect(syncStep1[0]).toBe(0);
  });

  it("qualquer path fora de /chat é uma sala de sync", async () => {
    const ana = connect("/qualquer-coisa");
    await ana.opened;

    expect((await ana.nextBinary())[0]).toBe(0);
  });

  it("limita a sala a 4 participantes, somando editor e chat", async () => {
    const ROOM = "k2m3n4p5qr";
    const editores = ["p1", "p2", "p3", "p4"].map((peer) => connect(`/sync/${ROOM}?peer=${peer}`));
    await Promise.all(editores.map((editor) => editor.opened));

    // Segundo socket de quem já está na sala (o chat) não ocupa vaga nova.
    const chatDaP1 = connect(chatPath(ROOM, "p1"));
    await joinChat(chatDaP1);

    // A quinta pessoa é recusada no editor e no chat.
    const quintoEditor = connect(`/sync/${ROOM}?peer=p5`);
    const quintoChat = connect(chatPath(ROOM, "p5"));
    expect(await quintoEditor.closed).toBe(WS_CLOSE_CODE.ROOM_FULL);
    expect(await quintoChat.closed).toBe(WS_CLOSE_CODE.ROOM_FULL);

    // Sem peer informado, cada socket é um participante: também recusado.
    const anonimo = connect(`/sync/${ROOM}`);
    expect(await anonimo.closed).toBe(WS_CLOSE_CODE.ROOM_FULL);

    // Quando alguém sai, a vaga libera. O servidor só registra a saída alguns
    // milissegundos depois do `close` chegar ao cliente, então entramos com retry.
    const p4 = editores[3];
    if (p4 === undefined) {
      throw new Error("quarto editor não foi criado");
    }
    p4.close();
    await p4.closed;

    await joinWhenVacant(chatPath(ROOM, "p5"));
  });
});

/**
 * Tenta entrar no chat até haver vaga. Conexão recusada fecha com código;
 * conexão aceita entrega o histórico.
 */
async function joinWhenVacant(path: string): Promise<Client> {
  for (let attempt = 0; attempt < 50; attempt++) {
    const candidate = connect(path);
    const outcome = await Promise.race([
      candidate.nextJson().then((message) => (message.type === "chat.history" ? "aceito" : "outro")),
      candidate.closed.then((code) => `fechado:${code}`),
    ]);
    if (outcome === "aceito") {
      return candidate;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("a vaga não liberou");
}
