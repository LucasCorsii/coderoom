import { createRequire } from "node:module";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { connect as openTcpSocket, type AddressInfo } from "node:net";
import { WebSocket } from "ws";
import { docs } from "y-websocket/bin/utils";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CHAT_PATH, WS_CLOSE_CODE, type ChatMessage, type ChatServerMessage } from "@coderoom/shared";
import { createCodeRoomServer, type CodeRoomServer } from "../app.js";
import { CHAT_RATE_CAPACITY } from "../chat.js";
import { MAX_SOCKETS_PER_PEER } from "../rooms.js";

// O servidor carrega o `yjs` CJS (via `y-websocket/bin/utils`); os "navegadores"
// simulados usam a MESMA cópia, senão o Yjs acusa duas instâncias no processo.
const moduleRequire = createRequire(import.meta.url);
const Y = moduleRequire("yjs") as typeof import("yjs");
const { WebsocketProvider } = moduleRequire("y-websocket") as typeof import("y-websocket");
type YDoc = InstanceType<typeof Y.Doc>;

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

async function listen(target: CodeRoomServer): Promise<string> {
  target.http.listen(0, "127.0.0.1");
  await once(target.http, "listening");
  const { port } = target.http.address() as AddressInfo;
  return `ws://127.0.0.1:${port}`;
}

beforeAll(async () => {
  server = createCodeRoomServer({ port: 0, roomTtlMinutes: 30 });
  base = await listen(server);
  httpBase = base.replace("ws://", "http://");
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
function connect(path: string, target = base): Client {
  const ws = new WebSocket(`${target}${path}`);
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

/** Entra no chat (consome o histórico) e devolve nada: só garante que a conexão é válida. */
async function joinChat(client: Client, author = AUTHOR): Promise<void> {
  await client.opened;
  expect((await client.nextJson()).type).toBe("chat.history");
  client.send({ type: "chat.join", author });
}

function expectDelivery(received: ChatServerMessage, expected: Partial<ChatMessage>, own: boolean): void {
  expect(received).toMatchObject({ type: "chat.message", delivery: { own, message: expected } });
}

/** Envia uma requisição HTTP crua, sem cliente, para exercitar alvos que o parser rejeita. */
function rawRequest(target: string, headers = "Host: localhost\r\nConnection: close\r\n"): Promise<string> {
  const port = new URL(base).port;
  return new Promise((resolve, reject) => {
    const socket = openTcpSocket(Number(port), "127.0.0.1", () => {
      socket.write(`GET ${target} HTTP/1.1\r\n${headers}\r\n`);
    });
    let response = "";
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      response += chunk;
    });
    socket.on("close", () => resolve(response));
    socket.on("error", reject);
  });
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

  it("requisição com alvo que o parser de URL rejeita recebe 400 e não derruba o servidor", async () => {
    for (const target of ["//[", "///[", "http://["]) {
      const response = await rawRequest(target);
      // O corpo prova que quem respondeu foi o handler (o parser do Node também devolve 400).
      expect(response).toMatch(/^HTTP\/1\.1 400/);
      expect(response).toContain("Requisição inválida.");
    }

    const health = await fetch(`${httpBase}/health`);
    expect(health.status).toBe(200);
  });

  it("upgrade com alvo inválido é descartado e o servidor segue de pé", async () => {
    const upgrade =
      "Host: localhost\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n" +
      "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n";

    const response = await rawRequest("//[", upgrade);
    expect(response === "" || /^HTTP\/1\.1 400/.test(response)).toBe(true);

    const health = await fetch(`${httpBase}/health`);
    expect(health.status).toBe(200);
  });
});

describe("relay de chat", () => {
  it("envia o histórico e o TTL da sala ao conectar", async () => {
    const ana = connect(chatPath(CODE, "ana"));
    await ana.opened;

    expect(await ana.nextJson()).toEqual({ type: "chat.history", messages: [], ttlMinutes: 30 });
  });

  it("faz broadcast para todos da sala, marcando como own só para quem enviou", async () => {
    const ana = connect(chatPath("hhh2345678", "ana"));
    const bruno = connect(chatPath("hhh2345678", "bruno"));
    await Promise.all([joinChat(ana), joinChat(bruno, { name: "Bruno", color: "#60a5fa" })]);

    ana.send({ type: "chat.send", text: "  olá  ", ref: "r1" });

    const [recebidoPorAna, recebidoPorBruno] = await Promise.all([ana.nextJson(), bruno.nextJson()]);
    const mensagemDeAna = { roomId: "hhh2345678", author: AUTHOR, text: "olá" };
    expectDelivery(recebidoPorAna, mensagemDeAna, true);
    expectDelivery(recebidoPorBruno, mensagemDeAna, false);

    for (const received of [recebidoPorAna, recebidoPorBruno]) {
      if (received.type === "chat.message") {
        expect(received.delivery.message.id).toHaveLength(21);
        expect(received.delivery.message.sentAt).toBeGreaterThan(0);
      }
    }

    bruno.send({ type: "chat.send", text: "oi, Ana" });
    const [deBrunoParaAna, deBrunoParaBruno] = await Promise.all([ana.nextJson(), bruno.nextJson()]);
    const mensagemDeBruno = { roomId: "hhh2345678", author: { name: "Bruno", color: "#60a5fa" }, text: "oi, Ana" };
    expectDelivery(deBrunoParaAna, mensagemDeBruno, false);
    expectDelivery(deBrunoParaBruno, mensagemDeBruno, true);
  });

  it("o identificador do par remetente nunca vai ao wire", async () => {
    const ana = connect(chatPath("hhh2345678", "ana"));

    // O histórico já tem mensagens de "ana" e de "bruno": nenhum dos dois ids pode aparecer.
    const history = await ana.nextJson();

    const wire = JSON.stringify(history);
    expect(wire).toContain("oi, Ana");
    expect(wire).not.toContain("peerId");
    expect(wire).not.toContain('"ana"');
    expect(wire).not.toContain('"bruno"');
  });

  it("participante novo recebe o histórico ao conectar", async () => {
    const bruno = connect(chatPath("hhh2345678", "bruno"));
    await bruno.opened;

    expect(await bruno.nextJson()).toEqual({
      type: "chat.history",
      messages: [
        { own: false, message: expect.objectContaining({ author: AUTHOR, text: "olá" }) },
        { own: true, message: expect.objectContaining({ author: { name: "Bruno", color: "#60a5fa" }, text: "oi, Ana" }) },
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

  it(`não deixa o mesmo par abrir mais que ${MAX_SOCKETS_PER_PEER} sockets`, async () => {
    const ROOM = "z2x3c4v5b6";
    const sockets = Array.from({ length: MAX_SOCKETS_PER_PEER }, () => connect(`/sync/${ROOM}?peer=solo`));
    await Promise.all(sockets.map((socket) => socket.opened));

    const umACoisa = connect(chatPath(ROOM, "solo"));
    expect(await umACoisa.closed).toBe(WS_CLOSE_CODE.TOO_MANY_CONNECTIONS);

    // O teto é por par: outra pessoa entra normalmente.
    const outra = connect(chatPath(ROOM, "outra"));
    await joinChat(outra);
  });
});

describe("TTL das salas", () => {
  it("sala vazia some ao completar o TTL, junto com o documento e o histórico", async () => {
    const START = 1_700_000_000_000;
    let now = START;
    // Varredura periódica desligada na prática: o teste chama `sweep()` à mão.
    const efemero = createCodeRoomServer(
      { port: 0, roomTtlMinutes: 1 },
      { now: () => now, sweepIntervalMs: 3_600_000 },
    );
    const efemeroBase = await listen(efemero);
    const ROOM = "tt72345678";
    const roomName = `/sync/${ROOM}`;

    try {
      const editor = connect(`/sync/${ROOM}?peer=ana`, efemeroBase);
      await editor.opened;
      await editor.nextBinary();
      const chatDaAna = connect(chatPath(ROOM, "ana"), efemeroBase);
      await joinChat(chatDaAna);
      chatDaAna.send({ type: "chat.send", text: "mensagem que vai sumir" });
      expect((await chatDaAna.nextJson()).type).toBe("chat.message");
      expect(docs.has(roomName)).toBe(true);

      editor.close();
      chatDaAna.close();

      // Antes de completar o TTL, nada é removido.
      now = START + 30_000;
      expect(efemero.sweep()).toEqual([]);

      // Com o TTL completo, a sala é varrida. O relógio avança a cada tentativa
      // porque o servidor registra a saída alguns ms depois do `close`.
      let removidas: string[] = [];
      for (let tentativa = 0; tentativa < 50 && removidas.length === 0; tentativa++) {
        now += 30_000;
        removidas = efemero.sweep();
        if (removidas.length === 0) {
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
      }

      expect(removidas).toEqual([roomName]);
      expect(docs.has(roomName)).toBe(false);

      const deVolta = connect(chatPath(ROOM, "bruno"), efemeroBase);
      await deVolta.opened;
      expect(await deVolta.nextJson()).toEqual({ type: "chat.history", messages: [], ttlMinutes: 1 });
    } finally {
      await efemero.close();
    }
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

/* ═══════════════════════ QA adversarial (a partir daqui) ═══════════════════════
   Tudo abaixo foi escrito para quebrar o servidor: bytes que nenhum cliente
   de verdade manda, relógios controlados, "navegadores" reais do y-websocket.
   Helpers locais — este arquivo é autocontido. */

const QA_PORT = () => Number(new URL(base).port);
const OP_TEXT = 0x1;
const OP_BINARY = 0x2;
const OP_CLOSE = 0x8;
const OP_PING = 0x9;
const OP_PONG = 0xa;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Voltas reais do loop de eventos (para o I/O de rede respirar) sem depender de timers — funciona com timers falsos. */
const ioTicks = async (rounds = 5): Promise<void> => {
  for (let i = 0; i < rounds; i++) await new Promise<void>((resolve) => setImmediate(resolve));
};

/** Espera a condição ficar verdadeira (o servidor registra a saída alguns ms depois do `close`). Só truthy conta. */
async function waitFor<T>(probe: () => T | null | undefined | false, label: string, timeoutMs = 2_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = probe();
    if (value !== null && value !== undefined && value !== false) return value;
    if (Date.now() > deadline) throw new Error(`waitFor: "${label}" não aconteceu`);
    await sleep(10);
  }
}

/** Cabeçalhos de upgrade válidos; `null` remove uma linha. */
function upgradeHeaders(overrides: Record<string, string | null> = {}): string {
  const headers: Record<string, string> = {
    Host: "127.0.0.1",
    Connection: "Upgrade",
    Upgrade: "websocket",
    "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
    "Sec-WebSocket-Version": "13",
  };
  for (const [name, value] of Object.entries(overrides)) {
    if (value === null) delete headers[name];
    else headers[name] = value;
  }
  return Object.entries(headers)
    .map(([name, value]) => `${name}: ${value}\r\n`)
    .join("");
}

function frameLengthBytes(length: number): Buffer {
  if (length < 126) return Buffer.from([length]);
  if (length < 65_536) {
    const out = Buffer.alloc(3);
    out[0] = 126;
    out.writeUInt16BE(length, 1);
    return out;
  }
  const out = Buffer.alloc(9);
  out[0] = 127;
  out.writeBigUInt64BE(BigInt(length), 1);
  return out;
}

/** Frame mascarado, como um cliente de verdade enviaria (o `ws` recusa frame sem máscara). */
function maskFrame(opcode: number, payload: Buffer, fin = true): Buffer {
  const mask = randomBytes(4);
  const masked = Buffer.alloc(payload.length);
  for (let i = 0; i < payload.length; i++) masked[i] = payload.readUInt8(i) ^ mask.readUInt8(i % 4);
  const length = frameLengthBytes(payload.length);
  length[0] = length.readUInt8(0) | 0x80;
  return Buffer.concat([Buffer.from([(fin ? 0x80 : 0) | opcode]), length, mask, masked]);
}

interface RawFrame {
  opcode: number;
  payload: Buffer;
}

/**
 * Cliente WebSocket escrito à mão sobre TCP: o handshake e os frames ficam
 * sob controle do teste (mandar bytes crus, ignorar ping, mandar frame sem máscara).
 */
function rawWebSocket(target: string, headers = upgradeHeaders()) {
  const socket = openTcpSocket(QA_PORT(), "127.0.0.1");
  const frames: RawFrame[] = [];
  const waiters: Array<(frame: RawFrame) => void> = [];
  let buffer: Buffer = Buffer.alloc(0);
  let handshaken = false;
  let autoPong = true;
  let resolveHandshake: (status: number, head: string) => void = () => undefined;
  let rejectHandshake: (error: Error) => void = () => undefined;
  const handshake = new Promise<{ status: number; head: string }>((resolve, reject) => {
    resolveHandshake = (status, head) => resolve({ status, head });
    rejectHandshake = reject;
  });
  const closed = new Promise<void>((resolve) => socket.once("close", () => resolve()));

  const drain = () => {
    let frame: RawFrame | null = null;
    while ((frame = readFrame()) !== null) {
      if (frame.opcode === OP_PING && autoPong) socket.write(maskFrame(OP_PONG, frame.payload));
      else {
        const waiter = waiters.shift();
        if (waiter) waiter(frame);
        else frames.push(frame);
      }
    }
  };
  const readFrame = (): RawFrame | null => {
    if (buffer.length < 2) return null;
    const opcode = buffer.readUInt8(0) & 0x0f;
    const second = buffer.readUInt8(1);
    let length = second & 0x7f;
    let offset = 2;
    if (length === 126) {
      if (buffer.length < 4) return null;
      length = buffer.readUInt16BE(2);
      offset = 4;
    } else if (length === 127) {
      if (buffer.length < 10) return null;
      length = Number(buffer.readBigUInt64BE(2));
      offset = 10;
    }
    if (buffer.length < offset + length) return null;
    const payload = Buffer.from(buffer.subarray(offset, offset + length));
    buffer = buffer.subarray(offset + length);
    return { opcode, payload };
  };

  socket.on("connect", () => socket.write(`GET ${target} HTTP/1.1\r\n${headers}\r\n`));
  socket.on("data", (chunk: Buffer) => {
    if (!handshaken) {
      const text = buffer.toString("latin1") + chunk.toString("latin1");
      const separator = text.indexOf("\r\n\r\n");
      if (separator === -1) {
        buffer = Buffer.from(text, "latin1");
        return;
      }
      handshaken = true;
      const status = Number(/^HTTP\/1\.[01] (\d{3})/.exec(text)?.[1] ?? NaN);
      resolveHandshake(status, text.slice(0, separator));
      buffer = Buffer.from(text.slice(separator + 4), "latin1");
    } else {
      buffer = buffer.length === 0 ? chunk : Buffer.concat([buffer, chunk]);
    }
    drain();
  });
  socket.on("close", () => rejectHandshake(new Error(`TCP fechado antes do handshake (${handshaken})`)));
  socket.on("error", () => undefined);

  return {
    handshake,
    closed,
    get autoPong() {
      return autoPong;
    },
    set autoPong(value: boolean) {
      autoPong = value;
    },
    nextFrame: () =>
      new Promise<RawFrame>((resolve) => {
        const frame = frames.shift();
        if (frame) resolve(frame);
        else waiters.push(resolve);
      }),
    sendText: (text: string) => socket.write(maskFrame(OP_TEXT, Buffer.from(text, "utf8"))),
    sendBinary: (data: Buffer) => socket.write(maskFrame(OP_BINARY, data)),
    sendFrame: (opcode: number, payload: Buffer, fin = true) => socket.write(maskFrame(opcode, payload, fin)),
    sendBytes: (bytes: Buffer) => socket.write(bytes),
    /** TCP fechado com RST, sem frame de close: "a rede caiu". */
    reset: () => socket.resetAndDestroy(),
  };
}

/** Código no payload de um frame de close (2 bytes big-endian), ou null se vier vazio. */
function closeCode(frame: RawFrame): number | null {
  return frame.opcode === OP_CLOSE && frame.payload.length >= 2 ? frame.payload.readUInt16BE(0) : null;
}

/** HTTP cru com `Connection: close`: resolve quando o servidor fecha o socket. */
function rawClose(target: string, headers = "Host: 127.0.0.1\r\n", requestLine = `GET ${target} HTTP/1.1`, timeoutMs = 3_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = openTcpSocket(QA_PORT(), "127.0.0.1");
    let response = "";
    const timer = setTimeout(() => finish(new Error("rawClose: sem resposta")), timeoutMs);
    let done = false;
    const finish = (error?: Error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket.destroy();
      if (error) reject(error);
      else resolve(response);
    };
    socket.setEncoding("utf8");
    socket.on("connect", () => socket.write(`${requestLine}\r\n${headers}Connection: close\r\n\r\n`));
    socket.on("data", (chunk: string) => {
      response += chunk;
    });
    socket.on("close", () => finish());
    socket.on("error", (error) => finish(error));
  });
}

const statusOf = (response: string): number => Number(/^HTTP\/1\.[01] (\d{3})/.exec(response)?.[1] ?? NaN);

async function healthStatus(): Promise<number> {
  const response = await fetch(`${httpBase}/health`);
  await response.arrayBuffer();
  return response.status;
}

describe("QA · alvos de upgrade: para onde cada path vai", () => {
  const ROOM = "qa72345678";

  /** Primeiro acontecimento do socket: frame binário (sync), texto (chat) ou close com código. */
  async function outcome(target: string): Promise<string> {
    const raw = rawWebSocket(target);
    const { status } = await raw.handshake;
    if (status !== 101) return `http ${status}`;
    const frame = await Promise.race([raw.nextFrame(), raw.closed.then(() => ({ opcode: -1, payload: Buffer.alloc(0) }))]);
    if (frame.opcode === OP_BINARY) return "sync";
    if (frame.opcode === OP_TEXT) return `chat ${JSON.parse(frame.payload.toString("utf8")).type}`;
    if (frame.opcode === OP_CLOSE) return `close ${closeCode(frame)}`;
    return "tcp fechado";
  }

  it.each([
    ["//outro-host/sync/qa72345679", "sync"],
    ["/sync/../chat?room=qa72345678&peer=p", "chat chat.history"],
    ["/%63hat?room=qa72345678&peer=p", "sync"],
    ["/chat/qualquer?room=qa72345678&peer=p", "chat chat.history"],
    ["/%2e%2e/chat?room=qa72345678&peer=p", "chat chat.history"],
    ["/%2E%2E/sync/qa72345677", "sync"],
    ["/chat/", `close ${WS_CLOSE_CODE.INVALID_ROOM}`],
    ["/chat?", `close ${WS_CLOSE_CODE.INVALID_ROOM}`],
    ["/chat?peer=p", `close ${WS_CLOSE_CODE.INVALID_ROOM}`],
    ["/chat?room=", `close ${WS_CLOSE_CODE.INVALID_ROOM}`],
    [`/chat?room=${ROOM.toUpperCase()}`, `close ${WS_CLOSE_CODE.INVALID_ROOM}`],
    [`/chat?room=${ROOM}%20`, `close ${WS_CLOSE_CODE.INVALID_ROOM}`],
    [`/chat?room=${ROOM}&room=nao-e-codigo`, "chat chat.history"],
    [`/chat?room=${ROOM}&room=${ROOM}&peer=a&peer=b`, "chat chat.history"],
    [`/CHAT?room=${ROOM}`, "sync"],
    [`/${ROOM}?room=${ROOM}`, "sync"],
    [`/sync/${ROOM}/`, "sync"],
    ["/chat;jsessionid=1", "sync"],
    ["/chat%2F", "sync"],
    ["/..//", "sync"],
    ["/a\\b", "sync"],
    ["/[", "sync"],
    ["/]", "sync"],
    ["/%%", "sync"],
    ["/%zz", "sync"],
    [`http://outro-host/sync/qa72345676?peer=p`, "sync"],
    // O fragment nem chega a ser considerado: o parser de URL descarta o que vem depois de `#`.
    ["/sync/qa72345673#frag", "sync"],
    [`/sync/${ROOM.toUpperCase()}?peer=p`, "sync"],
  ])("%s → %s", async (target, expected) => {
    expect(await outcome(target)).toBe(expected);
  });

  it.each(["//[", "/\\[", "//"])("%s derruba o socket e o servidor segue de pé", async (target) => {
    const raw = rawWebSocket(target);
    await expect(raw.handshake).rejects.toThrow();
    expect(await healthStatus()).toBe(200);
  });

  it.each([
    ["/\t", 400],
    ["/sync/\u0000x", 400],
    ["/a b", 400],
  ])("alvo %j é barrado pelo parser HTTP do Node (%i) antes de chegar ao app", async (target, status) => {
    const response = await rawClose(String(target), upgradeHeaders());
    expect(statusOf(response)).toBe(status);
    expect(response).not.toContain("Requisição inválida");
    expect(await healthStatus()).toBe(200);
  });

  it("alvo `*` (asterisco) vira uma sala de sync chamada /*", async () => {
    expect(await outcome("*")).toBe("sync");
    expect(docs.has("/*")).toBe(true);
  });

  it("fragment é descartado: /sync/x#qualquer-coisa é a sala /sync/x", async () => {
    expect(docs.has("/sync/qa72345673")).toBe(true);
    expect([...docs.keys()].some((name) => name.includes("#"))).toBe(false);
  });

  it("o relay não normaliza o código: maiúsculas só passam no sync, onde viram outra sala", async () => {
    expect(docs.has(`/sync/${ROOM.toUpperCase()}`)).toBe(true);
    expect(docs.has(`/sync/${ROOM}`)).toBe(false);
  });
});

describe("QA · handshake e headers", () => {
  const ROOM = "qa72345679";

  it.each([
    ["sem Sec-WebSocket-Key", upgradeHeaders({ "Sec-WebSocket-Key": null })],
    ["Sec-WebSocket-Key inválida", upgradeHeaders({ "Sec-WebSocket-Key": "x" })],
    ["Sec-WebSocket-Version 7", upgradeHeaders({ "Sec-WebSocket-Version": "7" })],
  ])("%s é recusado (400) sem derrubar o servidor", async (_label, headers) => {
    const response = await rawClose(`/${ROOM}`, headers);
    expect(statusOf(response)).toBe(400);
    expect(await healthStatus()).toBe(200);
  });

  it("versão recusada anuncia as versões aceitas pela lib (13 e 8)", async () => {
    const response = await rawClose(`/${ROOM}`, upgradeHeaders({ "Sec-WebSocket-Version": "7" }));
    expect(response).toMatch(/Sec-WebSocket-Version: 13, 8/i);
  });

  // Comportamento do `ws` 8 (websocket-server.js:276 aceita 8 e 13): não é bug do CodeRoom,
  // mas vale saber que um cliente de versão 8 é aceito e fala o protocolo de hoje.
  it("Sec-WebSocket-Version 8 é aceita pelo `ws` (101) e a conexão funciona", async () => {
    const raw = rawWebSocket(`/sync/${ROOM}?peer=v8`, upgradeHeaders({ "Sec-WebSocket-Version": "8" }));
    expect((await raw.handshake).status).toBe(101);
    expect((await raw.nextFrame()).opcode).toBe(OP_BINARY);
    raw.reset();
  });

  it("POST com cabeçalhos de upgrade recebe 405 (Allow: GET)", async () => {
    const response = await rawClose(`/${ROOM}`, upgradeHeaders(), "POST /x HTTP/1.1");
    expect(statusOf(response)).toBe(405);
    expect(response).toMatch(/Allow: GET/i);
  });

  it("sem `Upgrade: websocket` ou sem `Connection: Upgrade` vira HTTP comum (404 do handler)", async () => {
    expect(statusOf(await rawClose("/chat?room=abcdefghj2", upgradeHeaders({ Upgrade: null })))).toBe(404);
    expect(statusOf(await rawClose("/chat?room=abcdefghj2", upgradeHeaders({ Connection: "keep-alive" })))).toBe(404);
  });

  it("HTTP/1.1 sem Host é recusado pelo Node (400) e o servidor segue de pé", async () => {
    const response = await rawClose("/health", "Connection: close\r\n".replace("Connection: close\r\n", ""));
    expect(statusOf(response)).toBe(400);
    expect(await healthStatus()).toBe(200);
  });

  it("Host duplicado em HTTP/1.1 não derruba o servidor", async () => {
    const response = await rawClose("/health", "Host: a\r\nHost: b\r\n");
    expect([200, 400]).toContain(statusOf(response));
    expect(await healthStatus()).toBe(200);
  });

  it("linha de requisição sem versão não derruba o servidor (o Node trata como HTTP/0.9)", async () => {
    const response = await rawClose("/health", "Host: 127.0.0.1\r\n", "GET /health");
    expect([200, 400]).toContain(statusOf(response));
    expect(await healthStatus()).toBe(200);
  });

  it("cabeçalho de 20 KB estoura o limite do Node e o servidor segue de pé", async () => {
    const response = await rawClose("/health", `Host: 127.0.0.1\r\nX-Grande: ${"a".repeat(20_000)}\r\n`);
    expect([400, 431]).toContain(statusOf(response));
    expect(await healthStatus()).toBe(200);
  });

  it("path de 20 KB é recusado e o servidor segue de pé", async () => {
    const response = await rawClose(`/${"a".repeat(20_000)}`, "Host: 127.0.0.1\r\n");
    expect([400, 431, 414]).toContain(statusOf(response));
    expect(await healthStatus()).toBe(200);
  });

  it("200 cabeçalhos pequenos são recusados (limite de headers) sem derrubar", async () => {
    const headers = Array.from({ length: 200 }, (_, i) => `X-${i}: v\r\n`).join("");
    const response = await rawClose("/health", `Host: 127.0.0.1\r\n${headers}`);
    expect([200, 400, 431]).toContain(statusOf(response));
    expect(await healthStatus()).toBe(200);
  });

  it("byte inválido no cabeçalho é recusado (400)", async () => {
    const response = await rawClose("/health", "Host: 127.0.0.1\r\nX: a\x01b\r\n");
    expect(statusOf(response)).toBe(400);
  });

  it("keep-alive: duas respostas e um upgrade no mesmo socket TCP", async () => {
    const socket = openTcpSocket(QA_PORT(), "127.0.0.1");
    let text = "";
    const got = (marker: string) => text.includes(marker);
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      text += chunk;
    });
    await once(socket, "connect");
    const write = (data: string) => socket.write(data);

    write("GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
    await waitFor(() => (got('"ok":true') && got("0\r\n\r\n") ? true : null), "health keep-alive");
    write("GET /nao-existe HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
    await waitFor(() => (got("404") && text.split("0\r\n\r\n").length >= 3 ? true : null), "404 keep-alive");
    write(`GET /sync/qa72345674?peer=p HTTP/1.1\r\n${upgradeHeaders()}\r\n`);
    await waitFor(() => (got("101 Switching Protocols") ? true : null), "upgrade no mesmo socket");
    expect(text.match(/HTTP\/1\.1 \d{3}/g)).toEqual(["HTTP/1.1 200", "HTTP/1.1 404", "HTTP/1.1 101"]);
    socket.destroy();
  });

  it("/health só aceita GET no path exato (fragment e query são ignorados)", async () => {
    expect(await healthStatus()).toBe(200);
    expect(statusOf(await rawClose("/health?x=1"))).toBe(200);
    expect(statusOf(await rawClose("/health/"))).toBe(404);
    expect(statusOf(await rawClose("/health", "Host: 127.0.0.1\r\n", "POST /health HTTP/1.1"))).toBe(404);
    expect(statusOf(await rawClose("/", "Host: 127.0.0.1\r\n", "HEAD /health HTTP/1.1"))).toBe(404);
    expect(statusOf(await rawClose("/health#frag"))).toBe(200);
  });
});

describe("QA · bytes crus depois do handshake", () => {
  const ROOM = "qa72345679";

  it("segunda requisição HTTP no socket já upado fecha a conexão (1002) e o servidor segue de pé", async () => {
    const raw = rawWebSocket(`/sync/${ROOM}?peer=crus`);
    expect((await raw.handshake).status).toBe(101);
    await raw.nextFrame(); // SyncStep1
    raw.sendBytes(Buffer.from("GET /health HTTP/1.1\r\nHost: x\r\n\r\n", "latin1"));
    const frame = await Promise.race([raw.nextFrame(), raw.closed.then(() => ({ opcode: -1, payload: Buffer.alloc(0) }))]);
    expect([OP_CLOSE, -1]).toContain(frame.opcode);
    expect(await healthStatus()).toBe(200);
  });

  it.each([
    ["frame de texto sem máscara", Buffer.from([0x81, 0x00])],
    ["RSV1 ligado sem extensão", Buffer.from([0xc1, 0x80, 0, 0, 0, 0])],
    ["opcode reservado (3)", Buffer.from([0x83, 0x80, 0, 0, 0, 0])],
    ["opcode de continuação sem início", Buffer.from([0x80, 0x80, 0, 0, 0, 0])],
    ["texto em UTF-8 inválido", maskFrame(OP_TEXT, Buffer.from([0xc3, 0x28]))],
    ["close com código inválido (999)", maskFrame(OP_CLOSE, Buffer.from([0x03, 0xe7]))],
    ["close com código 1005 (reservado)", maskFrame(OP_CLOSE, Buffer.from([0x03, 0xed]))],
    ["close com payload de 1 byte", maskFrame(OP_CLOSE, Buffer.from([0x03]))],
  ])("%s fecha a conexão sem derrubar o servidor", async (_label, bytes) => {
    const raw = rawWebSocket(`/chat?room=${ROOM}&peer=crus`);
    expect((await raw.handshake).status).toBe(101);
    await raw.nextFrame(); // histórico
    raw.sendBytes(bytes);
    await raw.closed;
    expect(await healthStatus()).toBe(200);
  });

  it("frame fragmentado em dois pedaços vira uma mensagem só (o `ws` remonta)", async () => {
    const raw = rawWebSocket(`/chat?room=${ROOM}&peer=fragmentado`);
    await raw.handshake;
    await raw.nextFrame();
    raw.sendText('{"type":"chat.join","author":{"name":"Ana","color":"#f87171"}}');
    raw.sendFrame(OP_TEXT, Buffer.from('{"type":"chat.send","te'), false);
    raw.sendFrame(0x0, Buffer.from('xt":"olá"}'), true);
    const reply = await raw.nextFrame();
    expect(JSON.parse(reply.payload.toString("utf8")).type).toBe("chat.message");
  });
});

/* ───────────────────── "Navegadores" reais (WebsocketProvider) ───────────────────── */

const providers: InstanceType<typeof WebsocketProvider>[] = [];

afterEach(() => {
  while (providers.length > 0) {
    providers.pop()?.destroy();
  }
});

/** Um navegador no editor: documento próprio conectado ao servidor com o `WebsocketProvider` real. */
function browser(target: string, room: string, peer: string, user: { name: string; color: string }): {
  doc: YDoc;
  provider: InstanceType<typeof WebsocketProvider>;
  synced: Promise<void>;
} {
  const doc = new Y.Doc();
  const provider = new WebsocketProvider(target, `sync/${room}`, doc, { disableBc: true, params: { peer } });
  providers.push(provider);
  provider.awareness.setLocalStateField("user", { ...user, colorLight: `${user.color}40` });
  const synced = new Promise<void>((resolve) => {
    if (provider.synced) resolve();
    else provider.on("sync", (isSynced: boolean) => {
      if (isSynced) resolve();
    });
  });
  return { doc, provider, synced };
}

const usersOf = (provider: InstanceType<typeof WebsocketProvider>) =>
  [...provider.awareness.getStates().values()]
    .map((state) => state.user)
    .filter((user): user is { name: string; color: string } => typeof user === "object" && user !== null);

/** Código de sala único por chamada, no alfabeto canônico (evita estado residual entre testes). */
let roomSequence = 0;
const uniqueRoom = (): string => {
  roomSequence += 1;
  const digits = "23456789";
  const octal = roomSequence.toString(8).padStart(8, "0").slice(-8);
  return `qa${[...octal].map((char) => digits[Number(char)] ?? "2").join("")}`;
};

describe("QA · sync Yjs com o cliente real do y-websocket", () => {
  it("dois navegadores sincronizam texto, linguagem e presença nos dois sentidos", async () => {
    const ROOM = uniqueRoom();
    const ana = browser(base, ROOM, "ana", { name: "Ana", color: "#f87171" });
    await ana.synced;
    ana.doc.getText("code").insert(0, "olá ");
    ana.doc.getMap("meta").set("language", "python");

    const bruno = browser(base, ROOM, "bruno", { name: "Bruno", color: "#60a5fa" });
    await bruno.synced;
    expect(bruno.doc.getText("code").toString()).toBe("olá ");
    expect(bruno.doc.getMap("meta").get("language")).toBe("python");

    bruno.doc.getText("code").insert(5, "mundo");
    await waitFor(() => (ana.doc.getText("code").toString() === "olá mundo" ? true : null), "texto de Bruno em Ana");

    const visibleToAna = waitFor(() => (usersOf(ana.provider).some((u) => u.name === "Bruno") ? true : null), "presença de Bruno em Ana");
    const visibleToBruno = waitFor(() => (usersOf(bruno.provider).some((u) => u.name === "Ana") ? true : null), "presença de Ana em Bruno");
    await Promise.all([visibleToAna, visibleToBruno]);
  });

  it("editor + chat do mesmo par é um participante: quatro navegadores lotam e o quinto é recusado nos dois canais", async () => {
    const ROOM = uniqueRoom();
    const navigators = ["n1", "n2", "n3", "n4"].map((peer) => {
      const page = browser(base, ROOM, peer, { name: peer, color: "#f87171" });
      const chat = connect(chatPath(ROOM, peer));
      return { page, chat };
    });
    await Promise.all(navigators.map(({ page, chat }) => Promise.all([page.synced, joinChat(chat)])));

    const fifthPage = browser(base, ROOM, "n5", { name: "n5", color: "#f87171" });
    const closedCode = new Promise<number>((resolve) => fifthPage.provider.on("connection-close", (event: CloseEvent | null) => resolve(event?.code ?? 0)));
    const fifthChat = connect(chatPath(ROOM, "n5"));
    expect(await closedCode).toBe(WS_CLOSE_CODE.ROOM_FULL);
    expect(await fifthChat.closed).toBe(WS_CLOSE_CODE.ROOM_FULL);
    expect(fifthPage.provider.synced).toBe(false);
  });

  it("reconectar o mesmo navegador três vezes não vaga vagas: continuam quatro, e o quinto é recusado", async () => {
    const ROOM = uniqueRoom();
    const ana = browser(base, ROOM, "ana", { name: "Ana", color: "#f87171" });
    await ana.synced;
    for (let round = 0; round < 3; round++) {
      ana.provider.disconnect();
      await sleep(20);
      ana.provider.connect();
      await ana.synced;
    }
    const others = ["b", "c", "d"].map((peer) => browser(base, ROOM, peer, { name: peer, color: "#f87171" }));
    await Promise.all(others.map((page) => page.synced));

    const fifth = browser(base, ROOM, "e", { name: "e", color: "#f87171" });
    const closedCode = new Promise<number>((resolve) => fifth.provider.on("connection-close", (event: CloseEvent | null) => resolve(event?.code ?? 0)));
    expect(await closedCode).toBe(WS_CLOSE_CODE.ROOM_FULL);
  });

  it("o conteúdo sobrevive à reconexão (o servidor mantém o documento)", async () => {
    const ROOM = uniqueRoom();
    const ana = browser(base, ROOM, "ana", { name: "Ana", color: "#f87171" });
    await ana.synced;
    ana.doc.getText("code").insert(0, "persiste");
    await sleep(50);

    ana.provider.disconnect();
    await sleep(50);
    ana.provider.connect();
    await ana.synced;
    expect(ana.doc.getText("code").toString()).toBe("persiste");

    const bruno = browser(base, ROOM, "bruno", { name: "Bruno", color: "#f87171" });
    await bruno.synced;
    expect(bruno.doc.getText("code").toString()).toBe("persiste");
  });

  it(`par com ${MAX_SOCKETS_PER_PEER} sockets: o quinto socket do mesmo par é recusado (4005) e entra depois de uma vaga liberar`, async () => {
    const ROOM = uniqueRoom();
    const page = browser(base, ROOM, "solo", { name: "Solo", color: "#f87171" });
    await page.synced;
    const extras = Array.from({ length: MAX_SOCKETS_PER_PEER - 1 }, (_, i) => connect(`/sync/${ROOM}?peer=solo&i=${i}`));
    await Promise.all(extras.map((extra) => extra.opened));

    const fifth = connect(`/sync/${ROOM}?peer=solo&i=extra`);
    expect(await fifth.closed).toBe(WS_CLOSE_CODE.TOO_MANY_CONNECTIONS);

    const extra = extras[0];
    if (extra === undefined) throw new Error("socket extra não criado");
    extra.close();
    await extra.closed;
    await joinWhenVacantSync(`/sync/${ROOM}?peer=solo&i=depois`);
  });

  it.each([
    ["frame vazio", Buffer.alloc(0)],
    ["só o tipo sync (0)", Buffer.from([0])],
    ["sync com varUint gigante", Buffer.from([0, 0xff, 0xff, 0xff, 0xff, 0x0f])],
    ["sync Step1 truncado", Buffer.from([0, 0, 0x05, 0x01])],
    ["awareness (1) com payload inválido", Buffer.from([1, 0xff, 0xff, 0xff, 0xff, 0x0f])],
    ["awareness com clock sem cliente", Buffer.from([1, 0x00, 0x80])],
    ["tipo auth (2), que o servidor não trata", Buffer.from([2, 0x00])],
    ["tipo queryAwareness (3), que o servidor não trata", Buffer.from([3])],
    ["tipo desconhecido (255)", Buffer.from([255])],
    ["texto cru", Buffer.from("hello", "utf8")],
    ["JSON de chat no canal de sync", Buffer.from(JSON.stringify({ type: "chat.send", text: "oi" }), "utf8")],
    ["tipo 0 com 1 MB de lixo", Buffer.concat([Buffer.from([0]), Buffer.alloc(1024 * 1024, 0x42)])],
  ])("frame malformado no sync (%s) não derruba o servidor nem corrompe a sala", async (_label, frame) => {
    const ROOM = uniqueRoom();
    const ana = browser(base, ROOM, "ana", { name: "Ana", color: "#f87171" });
    await ana.synced;
    ana.doc.getText("code").insert(0, "intacto");

    const attacker = connect(`/sync/${ROOM}?peer=atacante`);
    await attacker.opened;
    await attacker.nextBinary(); // SyncStep1
    attacker.sendRaw(frame);
    await sleep(30);
    attacker.close();

    expect(await healthStatus()).toBe(200);
    const bruno = browser(base, ROOM, "bruno", { name: "Bruno", color: "#f87171" });
    await bruno.synced;
    expect(bruno.doc.getText("code").toString()).toBe("intacto");
  });

  it("payload de exatamente 4 MiB no sync é aceito pelo transporte (o frame vira lixo inofensivo)", async () => {
    const ana = connect(`/sync/${uniqueRoom()}?peer=ana`);
    await ana.opened;
    await ana.nextBinary();
    const fourMiB = 4 * 1024 * 1024;
    const outcome = ana.closed.then((code) => `fechado:${code}`);
    ana.sendRaw(Buffer.concat([Buffer.from([255]), Buffer.alloc(fourMiB - 1)]));
    // Se o limite tivesse estourado, o socket já estaria fechado com 1009.
    expect(await Promise.race([outcome, sleep(300).then(() => "aberto")])).toBe("aberto");
    expect(await healthStatus()).toBe(200);
    ana.close();
  });

  it("payload acima de 4 MiB no sync fecha com 1009 e o servidor segue de pé", async () => {
    const ana = connect(`/sync/${uniqueRoom()}?peer=ana`);
    await ana.opened;
    await ana.nextBinary();
    ana.sendRaw(Buffer.alloc(4 * 1024 * 1024 + 1));
    expect(await ana.closed).toBe(1009);
    expect(await healthStatus()).toBe(200);
  });

  it("o servidor retransmite a awareness sem validar: um nome de 50 KB chega inteiro ao outro participante", async () => {
    const ROOM = uniqueRoom();
    const ana = browser(base, ROOM, "ana", { name: "Ana", color: "#f87171" });
    const bruno = browser(base, ROOM, "bruno", { name: "Bruno", color: "#f87171" });
    await Promise.all([ana.synced, bruno.synced]);

    const huge = "x".repeat(50_000);
    ana.provider.awareness.setLocalStateField("user", { name: huge, color: "red", colorLight: "red" });

    const seen = await waitFor(() => usersOf(bruno.provider).find((u) => u.name === huge), "awareness gigante em Bruno", 4_000);
    expect(seen?.name).toHaveLength(50_000);
    expect(seen?.color).toBe("red");
  });

  it("socket de sync que morre com RST libera a vaga sem frame de close", async () => {
    const ROOM = uniqueRoom();
    const pages = ["a", "b", "c"].map((peer) => browser(base, ROOM, peer, { name: peer, color: "#f87171" }));
    await Promise.all(pages.map((page) => page.synced));
    const ghost = rawWebSocket(`/sync/${ROOM}?peer=fantasma`);
    await ghost.handshake;
    await ghost.nextFrame();

    const fifth = connect(`/sync/${ROOM}?peer=quinto`);
    expect(await fifth.closed).toBe(WS_CLOSE_CODE.ROOM_FULL);

    ghost.reset();
    await joinWhenVacantSync(`/sync/${ROOM}?peer=quinto`);
  });

  it("sem resposta ao ping, o servidor expulsa o socket fantasma em 60 s (sync e chat) e libera a vaga", async () => {
    const ROOM = uniqueRoom();
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout"] });
    try {
      const ghostSync = rawWebSocket(`/sync/${ROOM}?peer=fantasma-sync`);
      ghostSync.autoPong = false;
      await ghostSync.handshake;
      await ghostSync.nextFrame();
      const ghostChat = rawWebSocket(`/chat?room=${ROOM}&peer=fantasma-chat`);
      ghostChat.autoPong = false;
      await ghostChat.handshake;
      await ghostChat.nextFrame();

      // Dois navegadores de verdade + o fantasma do chat = 4 participantes; o quinto não entra.
      const pages = ["a", "b"].map((peer) => browser(base, ROOM, peer, { name: peer, color: "#f87171" }));
      await Promise.all(pages.map((page) => page.synced));
      const fifth = connect(`/sync/${ROOM}?peer=quinto`);
      expect(await fifth.closed).toBe(WS_CLOSE_CODE.ROOM_FULL);

      vi.advanceTimersByTime(30_001); // ping nos dois canais
      await ioTicks();
      vi.advanceTimersByTime(30_001); // sem pong: o chat é terminado; o sync recebe close e espera 30 s
      await ioTicks();
      vi.advanceTimersByTime(30_001);
      await Promise.all([ghostSync.closed, ghostChat.closed]);
      // O `close` do TCP só chega ao cliente depois que o servidor rodou os handlers de saída.
      expect(docs.get(`/sync/${ROOM}`)?.conns.size ?? 0).toBe(pages.length);

      const redeemer = rawWebSocket(`/sync/${ROOM}?peer=quinto`);
      expect((await redeemer.handshake).status).toBe(101);
      redeemer.reset();
    } finally {
      vi.useRealTimers();
    }
  });
});

/** Como `joinWhenVacant`, mas para o canal de sync (aceito = SyncStep1; recusado = close com código). */
async function joinWhenVacantSync(path: string): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt++) {
    const candidate = connect(path);
    const outcome = await Promise.race([
      candidate.nextBinary().then((data) => (data.length > 0 ? "aceito" : "outro")),
      candidate.closed.then((code) => `fechado:${code}`),
    ]);
    if (outcome === "aceito") return;
    await sleep(20);
  }
  throw new Error("a vaga de sync não liberou");
}

/* ───────────────────────── TTL com relógio controlado ───────────────────────── */

const MINUTE = 60_000;

describe("QA · TTL: fronteira exata, reocupação, salas juntas", () => {
  const START = 1_700_000_000_000;
  let now = START;
  let srv: CodeRoomServer;
  let srvBase: string;
  let srvHttp: string;

  beforeEach(async () => {
    now = START;
    // Varredura periódica desligada na prática: cada teste chama `sweep()` à mão.
    srv = createCodeRoomServer({ port: 0, roomTtlMinutes: 1 }, { now: () => now, sweepIntervalMs: 3_600_000 });
    srvBase = await listen(srv);
    srvHttp = srvBase.replace("ws://", "http://");
  });

  afterEach(async () => {
    await srv.close();
  });

  /** O servidor já registrou todas as saídas (os Sets de clientes esvaziam no mesmo evento `close`). */
  const idle = () => waitFor(() => (srv.sync.clients.size === 0 && srv.chat.clients.size === 0 ? true : null), "servidor sem clientes");
  const health = async () => (await (await fetch(`${srvHttp}/health`)).json()) as { ok: boolean; rooms: number; ttlMinutes: number };

  it("fronteira exata: 1 ms antes do TTL nada acontece; no TTL exato a sala some com documento e histórico", async () => {
    const ROOM = uniqueRoom();
    const roomName = `/sync/${ROOM}`;
    const page = browser(srvBase, ROOM, "ana", { name: "Ana", color: "#f87171" });
    await page.synced;
    page.doc.getText("code").insert(0, "código da entrevista");
    const chat = connect(chatPath(ROOM, "ana"), srvBase);
    await joinChat(chat);
    chat.send({ type: "chat.send", text: "mensagem que vai sumir" });
    expect((await chat.nextJson()).type).toBe("chat.message");
    expect(docs.has(roomName)).toBe(true);

    page.provider.destroy();
    chat.close();
    await chat.closed;
    await idle();

    now = START + MINUTE - 1;
    expect(srv.sweep()).toEqual([]);
    expect(docs.has(roomName)).toBe(true);
    expect((await health()).rooms).toBe(1);

    now = START + MINUTE;
    expect(srv.sweep()).toEqual([roomName]);
    expect(docs.has(roomName)).toBe(false);
    expect((await health()).rooms).toBe(0);

    const novoChat = connect(chatPath(ROOM, "bruno"), srvBase);
    await novoChat.opened;
    expect(await novoChat.nextJson()).toEqual({ type: "chat.history", messages: [], ttlMinutes: 1 });
    const novaPagina = browser(srvBase, ROOM, "carla", { name: "Carla", color: "#f87171" });
    await novaPagina.synced;
    expect(novaPagina.doc.getText("code").toString()).toBe("");
  });

  it("sala reocupada 1 ms antes de expirar mantém o conteúdo e recomeça a contagem", async () => {
    const ROOM = uniqueRoom();
    const roomName = `/sync/${ROOM}`;
    const page = browser(srvBase, ROOM, "ana", { name: "Ana", color: "#f87171" });
    await page.synced;
    page.doc.getText("code").insert(0, "ainda aqui");
    const chat = connect(chatPath(ROOM, "ana"), srvBase);
    await joinChat(chat);
    chat.send({ type: "chat.send", text: "boa sorte!" });
    expect((await chat.nextJson()).type).toBe("chat.message");

    page.provider.destroy();
    chat.close();
    await chat.closed;
    await idle();

    now = START + MINUTE - 1;
    const bruno = connect(chatPath(ROOM, "bruno"), srvBase);
    await bruno.opened;
    const history = await bruno.nextJson();
    expect(history.type === "chat.history" && history.messages.map((m) => m.message.text)).toEqual(["boa sorte!"]);
    const paginaDoBruno = browser(srvBase, ROOM, "bruno", { name: "Bruno", color: "#f87171" });
    await paginaDoBruno.synced;
    expect(paginaDoBruno.doc.getText("code").toString()).toBe("ainda aqui");

    now = START + MINUTE; // momento em que teria expirado
    expect(srv.sweep()).toEqual([]);
    expect(docs.has(roomName)).toBe(true);

    paginaDoBruno.provider.destroy();
    bruno.close();
    await bruno.closed;
    await idle();

    now = START + 2 * MINUTE - 1;
    expect(srv.sweep()).toEqual([]);
    now = START + 2 * MINUTE;
    expect(srv.sweep()).toEqual([roomName]);
  });

  it("quatro salas esvaziam juntas, uma continua ocupada: só as três vazias expiram", async () => {
    const rooms = [uniqueRoom(), uniqueRoom(), uniqueRoom(), uniqueRoom()];
    const sessions = rooms.map((room, index) => ({
      room,
      page: browser(srvBase, room, `p${index}`, { name: `P${index}`, color: "#f87171" }),
      chat: connect(chatPath(room, `p${index}`), srvBase),
    }));
    for (const { page, chat } of sessions) {
      await Promise.all([page.synced, joinChat(chat)]);
      chat.send({ type: "chat.send", text: "histórico da sala" });
      expect((await chat.nextJson()).type).toBe("chat.message");
    }
    expect((await health()).rooms).toBe(4);

    const [stays, ...leave] = sessions;
    if (stays === undefined) throw new Error("sessões não criadas");
    for (const { page, chat } of leave) {
      page.provider.destroy();
      chat.close();
      await chat.closed;
    }
    // A sala que continua ocupada: o chat fecha, o editor fica — a sala nunca fica vazia.
    stays.chat.close();
    await stays.chat.closed;
    await waitFor(() => (srv.chat.clients.size === 0 ? true : null), "chats fechados");
    await waitFor(() => (srv.sync.clients.size === 1 ? true : null), "um editor restante");

    now = START + MINUTE;
    expect([...srv.sweep()].sort()).toEqual(leave.map(({ room }) => `/sync/${room}`).sort());
    expect(docs.has(`/sync/${stays.room}`)).toBe(true);
    for (const { room } of leave) expect(docs.has(`/sync/${room}`)).toBe(false);
    expect((await health()).rooms).toBe(1);
  });

  it("sala criada só pelo chat (sem documento) expira e o histórico some", async () => {
    const ROOM = uniqueRoom();
    const roomName = `/sync/${ROOM}`;
    const chat = connect(chatPath(ROOM, "ana"), srvBase);
    await joinChat(chat);
    chat.send({ type: "chat.send", text: "só chat" });
    expect((await chat.nextJson()).type).toBe("chat.message");
    expect(docs.has(roomName)).toBe(false);

    chat.close();
    await chat.closed;
    await idle();
    now = START + MINUTE;
    expect(srv.sweep()).toEqual([roomName]);

    const deNovo = connect(chatPath(ROOM, "bruno"), srvBase);
    await deNovo.opened;
    const history = await deNovo.nextJson();
    expect(history.type === "chat.history" ? history.messages : null).toEqual([]);
  });

  it("sweep() repetido depois de expirada é inofensivo (devolve vazio)", async () => {
    const ROOM = uniqueRoom();
    const roomName = `/sync/${ROOM}`;
    const chat = connect(chatPath(ROOM, "ana"), srvBase);
    await joinChat(chat);
    chat.close();
    await chat.closed;
    await idle();
    now = START + MINUTE;
    expect(srv.sweep()).toEqual([roomName]);
    expect(srv.sweep()).toEqual([]);
    expect(srv.sweep()).toEqual([]);
  });

  it("a varredura periódica expira a sala sozinha, sem ninguém chamar sweep()", async () => {
    await srv.close();
    const curto = createCodeRoomServer({ port: 0, roomTtlMinutes: 0.002 }, { sweepIntervalMs: 15 }); // 120 ms
    const curtoBase = await listen(curto);
    srv = curto; // o afterEach fecha este
    const ROOM = uniqueRoom();
    const chat = connect(chatPath(ROOM, "ana"), curtoBase);
    await joinChat(chat);
    const curtoHttp = curtoBase.replace("ws://", "http://");
    const roomsNow = async () => ((await (await fetch(`${curtoHttp}/health`)).json()) as { rooms: number }).rooms;
    expect(await roomsNow()).toBe(1);
    chat.close();
    await chat.closed;
    const deadline = Date.now() + 2_000;
    while ((await roomsNow()) !== 0) {
      if (Date.now() > deadline) throw new Error("a sala não expirou sozinha");
      await sleep(20);
    }
  });

  it("close() com clientes conectados resolve, derruba os sockets e libera os documentos", async () => {
    const ROOM = uniqueRoom();
    const roomName = `/sync/${ROOM}`;
    const page = browser(srvBase, ROOM, "ana", { name: "Ana", color: "#f87171" });
    await page.synced;
    const chat = connect(chatPath(ROOM, "ana"), srvBase);
    await joinChat(chat);
    expect(docs.has(roomName)).toBe(true);

    await srv.close();
    expect(docs.has(roomName)).toBe(false);
    expect(await chat.closed).toBe(1006);
    srv = createCodeRoomServer({ port: 0, roomTtlMinutes: 1 }, { now: () => now, sweepIntervalMs: 3_600_000 });
    await listen(srv); // para o afterEach ter o que fechar
  });
});

/* ───────────────────────── Concorrência ───────────────────────── */

describe("QA · concorrência", () => {
  it("12 editores ao mesmo tempo numa sala nova: exatamente 4 entram e 8 levam 4003", async () => {
    const ROOM = uniqueRoom();
    const contenders = Array.from({ length: 12 }, (_, i) => connect(`/sync/${ROOM}?peer=p${i}`));
    const outcomes = await Promise.all(
      contenders.map((contender) =>
        Promise.race([contender.nextBinary().then((data) => (data[0] === 0 ? "entrou" : "outro")), contender.closed.then((code) => `fechado:${code}`)]),
      ),
    );
    expect(outcomes.filter((o) => o === "entrou")).toHaveLength(4);
    expect(outcomes.filter((o) => o === `fechado:${WS_CLOSE_CODE.ROOM_FULL}`)).toHaveLength(8);
  });

  it("12 chats ao mesmo tempo numa sala nova: 4 recebem histórico e 8 levam 4003", async () => {
    const ROOM = uniqueRoom();
    const contenders = Array.from({ length: 12 }, (_, i) => connect(chatPath(ROOM, `p${i}`)));
    const outcomes = await Promise.all(
      contenders.map((contender) =>
        Promise.race([contender.nextJson().then((m) => (m.type === "chat.history" ? "entrou" : "outro")), contender.closed.then((code) => `fechado:${code}`)]),
      ),
    );
    expect(outcomes.filter((o) => o === "entrou")).toHaveLength(4);
    expect(outcomes.filter((o) => o === `fechado:${WS_CLOSE_CODE.ROOM_FULL}`)).toHaveLength(8);
  });

  it("6 editores + 6 chats com pares distintos ao mesmo tempo: 4 entram no total", async () => {
    const ROOM = uniqueRoom();
    const contenders = [
      ...Array.from({ length: 6 }, (_, i) => connect(`/sync/${ROOM}?peer=s${i}`)),
      ...Array.from({ length: 6 }, (_, i) => connect(chatPath(ROOM, `c${i}`))),
    ];
    const outcomes = await Promise.all(
      contenders.map((contender) =>
        Promise.race([
          contender.nextBinary().then(() => "entrou"),
          contender.nextJson().then(() => "entrou"),
          contender.closed.then((code) => `fechado:${code}`),
        ]),
      ),
    );
    expect(outcomes.filter((o) => o === "entrou")).toHaveLength(4);
    expect(outcomes.filter((o) => o === `fechado:${WS_CLOSE_CODE.ROOM_FULL}`)).toHaveLength(8);
  });

  it("mensagens simultâneas de dois remetentes chegam na mesma ordem para todos, com a ordem de cada um preservada", async () => {
    const ROOM = uniqueRoom();
    const ana = connect(chatPath(ROOM, "ana"));
    const bruno = connect(chatPath(ROOM, "bruno"));
    const carla = connect(chatPath(ROOM, "carla"));
    await Promise.all([joinChat(ana), joinChat(bruno, { name: "Bruno", color: "#60a5fa" }), joinChat(carla, { name: "Carla", color: "#4ade80" })]);

    for (let i = 0; i < CHAT_RATE_CAPACITY; i++) {
      ana.send({ type: "chat.send", text: `ana ${i}` });
      bruno.send({ type: "chat.send", text: `bruno ${i}` });
    }
    const collect = async (client: ReturnType<typeof connect>) => {
      const texts: string[] = [];
      for (let i = 0; i < 2 * CHAT_RATE_CAPACITY; i++) {
        const message = await client.nextJson();
        if (message.type === "chat.message") texts.push(message.delivery.message.text);
      }
      return texts;
    };
    const [seenByAna, seenByBruno, seenByCarla] = await Promise.all([collect(ana), collect(bruno), collect(carla)]);

    expect(seenByAna).toEqual(seenByCarla);
    expect(seenByBruno).toEqual(seenByCarla);
    expect(seenByCarla).toHaveLength(10);
    for (const sender of ["ana", "bruno"]) {
      const own = seenByCarla.filter((text) => text.startsWith(sender));
      expect(own).toEqual(Array.from({ length: CHAT_RATE_CAPACITY }, (_, i) => `${sender} ${i}`));
    }
  });

  it("histórico no limite: 205 mensagens (relógio controlado) e o participante novo recebe exatamente as últimas 200", async () => {
    let now = 5_000_000;
    const srv = createCodeRoomServer({ port: 0, roomTtlMinutes: 1 }, { now: () => now, sweepIntervalMs: 3_600_000 });
    const srvBase = await listen(srv);
    const ROOM = uniqueRoom();
    try {
      const ana = connect(chatPath(ROOM, "ana"), srvBase);
      await joinChat(ana);
      const sentIds: string[] = [];
      for (let batch = 0; batch < 41; batch++) {
        for (let i = 0; i < CHAT_RATE_CAPACITY; i++) {
          ana.send({ type: "chat.send", text: `mensagem ${batch}-${i}` });
          const echo = await ana.nextJson();
          if (echo.type === "chat.message") sentIds.push(echo.delivery.message.id);
        }
        now += 5_000; // repõe o balde inteiro
      }
      expect(sentIds).toHaveLength(205);

      const bruno = connect(chatPath(ROOM, "bruno"), srvBase);
      await bruno.opened;
      const history = await bruno.nextJson();
      expect(history.type).toBe("chat.history");
      if (history.type !== "chat.history") return;
      expect(history.messages).toHaveLength(200);
      expect(history.messages.map((m) => m.message.id)).toEqual(sentIds.slice(5));
      expect(history.messages.every((m) => m.own === false)).toBe(true);
      expect(history.messages.at(-1)?.message.text).toBe("mensagem 40-4");
    } finally {
      await srv.close();
    }
  });

  it("o rate limit é por conexão: quatro sockets do mesmo par têm quatro baldes (20 mensagens na mesma rajada)", async () => {
    const ROOM = uniqueRoom();
    const sockets = Array.from({ length: 4 }, () => connect(chatPath(ROOM, "solo")));
    await Promise.all(sockets.map((socket) => joinChat(socket)));
    // Cada socket manda as suas 5; como todos são o mesmo par, cada um recebe as 20 (5 own + 15 dos outros).
    for (const socket of sockets) {
      for (let i = 0; i < CHAT_RATE_CAPACITY; i++) socket.send({ type: "chat.send", text: "msg" });
    }
    const echoes = sockets.flatMap((socket) => Array.from({ length: 4 * CHAT_RATE_CAPACITY }, () => socket.nextJson()));
    const replies = await Promise.all(echoes);
    expect(replies.filter((r) => r.type === "chat.message")).toHaveLength(80);
    expect(replies.filter((r) => r.type === "chat.error")).toHaveLength(0);
  });
});
