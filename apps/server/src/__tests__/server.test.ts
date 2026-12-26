import { once } from "node:events";
import { connect as openTcpSocket, type AddressInfo } from "node:net";
import { WebSocket } from "ws";
import { docs } from "y-websocket/bin/utils";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { CHAT_PATH, WS_CLOSE_CODE, type ChatMessage, type ChatServerMessage } from "@coderoom/shared";
import { createCodeRoomServer, type CodeRoomServer } from "../app.js";
import { CHAT_RATE_CAPACITY } from "../chat.js";
import { MAX_SOCKETS_PER_PEER } from "../rooms.js";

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
