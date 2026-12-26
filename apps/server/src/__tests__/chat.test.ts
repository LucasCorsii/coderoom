import { describe, expect, it } from "vitest";
import { MAX_AUTHOR_NAME_CHARS, MAX_CHAT_MESSAGE_CHARS } from "@coderoom/shared";
import {
  CHAT_HISTORY_LIMIT,
  CHAT_RATE_CAPACITY,
  CHAT_RATE_REFILL_MS,
  appendMessage,
  applyInbound,
  clearHistory,
  createChatConnection,
  createChatHistory,
  createTokenBucket,
  deliverHistory,
  getHistory,
  parseInbound,
  takeToken,
  toDelivery,
  validateAuthor,
  validateText,
  type ChatConnection,
  type ChatHistory,
  type ChatInbound,
  type StoredMessage,
} from "../chat.js";

const T0 = 1_000_000;
/** Mesmo nome que a sala de sync usa no servidor (ver `syncRoomName`). */
const ROOM = "/sync/abcdefghj2";
const ROOM_ID = "abcdefghj2";
const PEER = "par-ana";
const ANA = { name: "Ana", color: "#f87171" };

function mensagem(id: string, texto = `mensagem ${id}`): StoredMessage {
  return { message: { id, roomId: ROOM_ID, author: ANA, text: texto, sentAt: T0 }, peerId: PEER };
}

describe("validateAuthor", () => {
  it("aceita nome e cor válidos, normalizando espaços e caixa da cor", () => {
    expect(validateAuthor({ name: "  Ana  ", color: "#F87171" })).toEqual({
      ok: true,
      value: { name: "Ana", color: "#f87171" },
    });
  });

  it("aceita nome com exatamente o limite de caracteres", () => {
    const name = "a".repeat(MAX_AUTHOR_NAME_CHARS);
    expect(validateAuthor({ name, color: "#f87171" }).ok).toBe(true);
  });

  it.each([
    ["null", null],
    ["string", "ana"],
    ["número", 42],
    ["array", []],
    ["sem nome", { color: "#f87171" }],
    ["sem cor", { name: "Ana" }],
    ["nome vazio", { name: "", color: "#f87171" }],
    ["nome só com espaços", { name: "   ", color: "#f87171" }],
    ["nome acima do limite", { name: "a".repeat(MAX_AUTHOR_NAME_CHARS + 1), color: "#f87171" }],
    ["nome que não é string", { name: 42, color: "#f87171" }],
    ["cor sem #", { name: "Ana", color: "f87171" }],
    ["cor com 3 dígitos", { name: "Ana", color: "#fff" }],
    ["cor com 8 dígitos", { name: "Ana", color: "#f87171ff" }],
    ["cor fora da paleta hexadecimal", { name: "Ana", color: "#zzzzzz" }],
    ["cor que não é string", { name: "Ana", color: 0xf87171 }],
  ])("rejeita %s", (_label, input) => {
    expect(validateAuthor(input)).toEqual({ ok: false, error: "invalid_join" });
  });
});

describe("validateText", () => {
  it("aceita texto válido e remove espaços das pontas", () => {
    expect(validateText("  olá, tudo bem?  ")).toEqual({ ok: true, value: "olá, tudo bem?" });
  });

  it("aceita exatamente o limite de caracteres", () => {
    const text = "a".repeat(MAX_CHAT_MESSAGE_CHARS);
    expect(validateText(text)).toEqual({ ok: true, value: text });
  });

  it("rejeita um caractere acima do limite", () => {
    expect(validateText("a".repeat(MAX_CHAT_MESSAGE_CHARS + 1))).toEqual({
      ok: false,
      error: "message_too_long",
    });
  });

  it("conta unidades UTF-16 (emoji conta como dois)", () => {
    expect(validateText("😀".repeat(MAX_CHAT_MESSAGE_CHARS / 2)).ok).toBe(true);
    expect(validateText("😀".repeat(MAX_CHAT_MESSAGE_CHARS / 2 + 1))).toEqual({
      ok: false,
      error: "message_too_long",
    });
  });

  it.each([
    ["vazio", ""],
    ["só com espaços", " \n\t "],
    ["undefined", undefined],
    ["null", null],
    ["número", 42],
  ])("rejeita texto %s", (_label, input) => {
    expect(validateText(input)).toEqual({ ok: false, error: "invalid_message" });
  });
});

describe("parseInbound", () => {
  it("reconhece chat.join e chat.send", () => {
    expect(parseInbound({ type: "chat.join", author: ANA })).toEqual({ kind: "join", author: ANA });
    expect(parseInbound({ type: "chat.send", text: "oi", ref: "r1" })).toEqual({
      kind: "send",
      text: "oi",
      ref: "r1",
    });
  });

  it("mantém o texto sem validar (isso é papel do validateText)", () => {
    expect(parseInbound({ type: "chat.send", text: 42 })).toEqual({ kind: "send", text: 42, ref: undefined });
  });

  it.each([
    ["null", null],
    ["string", "chat.send"],
    ["array", []],
    ["objeto vazio", {}],
    ["tipo desconhecido", { type: "chat.delete" }],
  ])("rejeita %s", (_label, input) => {
    expect(parseInbound(input)).toBeNull();
  });

  it("descarta ref que não é string ou que é grande demais", () => {
    const refOf = (raw: unknown) => {
      const parsed = parseInbound(raw);
      return parsed?.kind === "send" ? parsed.ref : "não é um send";
    };

    expect(refOf({ type: "chat.send", text: "oi", ref: 42 })).toBeUndefined();
    expect(refOf({ type: "chat.send", text: "oi", ref: "r".repeat(65) })).toBeUndefined();
    expect(refOf({ type: "chat.send", text: "oi", ref: "r".repeat(64) })).toHaveLength(64);
  });
});

describe("histórico", () => {
  const ids = (history: ChatHistory, room: string) => getHistory(history, room).map((stored) => stored.message.id);

  it("começa vazio", () => {
    expect(getHistory(createChatHistory(), ROOM)).toEqual([]);
  });

  it("guarda as mensagens na ordem em que chegam, com o par que enviou", () => {
    const history = createChatHistory();
    appendMessage(history, ROOM, mensagem("a"));
    appendMessage(history, ROOM, mensagem("b"));

    expect(getHistory(history, ROOM)).toEqual([mensagem("a"), mensagem("b")]);
  });

  it("mantém as salas separadas", () => {
    const history = createChatHistory();
    appendMessage(history, "/sync/aaaaaaaaaa", mensagem("a"));
    appendMessage(history, "/sync/bbbbbbbbbb", mensagem("b"));

    expect(ids(history, "/sync/aaaaaaaaaa")).toEqual(["a"]);
    expect(ids(history, "/sync/bbbbbbbbbb")).toEqual(["b"]);
  });

  it("getHistory devolve uma cópia", () => {
    const history = createChatHistory();
    appendMessage(history, ROOM, mensagem("a"));

    getHistory(history, ROOM).length = 0;

    expect(getHistory(history, ROOM)).toHaveLength(1);
  });

  it(`descarta as mais antigas acima de ${CHAT_HISTORY_LIMIT} mensagens`, () => {
    const history = createChatHistory();
    for (let i = 1; i <= CHAT_HISTORY_LIMIT + 5; i++) {
      appendMessage(history, ROOM, mensagem(String(i)));
    }

    const mensagens = getHistory(history, ROOM);
    expect(mensagens).toHaveLength(CHAT_HISTORY_LIMIT);
    expect(mensagens[0]?.message.id).toBe("6");
    expect(mensagens.at(-1)?.message.id).toBe(String(CHAT_HISTORY_LIMIT + 5));
  });

  it("clearHistory apaga a sala", () => {
    const history = createChatHistory();
    appendMessage(history, ROOM, mensagem("a"));

    clearHistory(history, ROOM);

    expect(getHistory(history, ROOM)).toEqual([]);
    expect(clearHistory(history, "/sync/naoexiste1")).toBeUndefined();
  });
});

describe("entrega ao cliente", () => {
  it("marca como own só as mensagens do próprio par", () => {
    expect(toDelivery(mensagem("a"), PEER)).toEqual({ message: mensagem("a").message, own: true });
    expect(toDelivery(mensagem("a"), "par-bruno")).toEqual({ message: mensagem("a").message, own: false });
    expect(toDelivery(mensagem("a"), null)).toEqual({ message: mensagem("a").message, own: false });
  });

  it("entrega o histórico na ordem, com a marca de cada mensagem", () => {
    const history = createChatHistory();
    appendMessage(history, ROOM, mensagem("a"));
    appendMessage(history, ROOM, { message: mensagem("b").message, peerId: "par-bruno" });

    expect(deliverHistory(history, ROOM, PEER)).toEqual([
      { message: mensagem("a").message, own: true },
      { message: mensagem("b").message, own: false },
    ]);
  });

  it("o que vai ao wire não carrega o identificador do remetente", () => {
    const history = createChatHistory();
    appendMessage(history, ROOM, mensagem("a"));

    const wire = JSON.stringify(deliverHistory(history, ROOM, "par-bruno"));

    expect(wire).toContain('"text":"mensagem a"');
    expect(wire).not.toContain(PEER);
    expect(wire).not.toContain("peerId");
  });
});

describe("rate limit (token bucket)", () => {
  it("nasce cheio, com a rajada e o refill padrão", () => {
    expect(createTokenBucket(T0)).toEqual({
      capacity: CHAT_RATE_CAPACITY,
      refillMs: CHAT_RATE_REFILL_MS,
      tokens: CHAT_RATE_CAPACITY,
      updatedAt: T0,
    });
  });

  it("aceita a rajada e recusa a mensagem seguinte", () => {
    const bucket = createTokenBucket(T0);
    for (let i = 0; i < CHAT_RATE_CAPACITY; i++) {
      expect(takeToken(bucket, T0)).toEqual({ ok: true });
    }
    expect(takeToken(bucket, T0)).toEqual({ ok: false, retryInMs: CHAT_RATE_REFILL_MS });
  });

  it("recolhe 1 token por segundo", () => {
    const bucket = createTokenBucket(T0);
    for (let i = 0; i < CHAT_RATE_CAPACITY; i++) {
      takeToken(bucket, T0);
    }

    expect(takeToken(bucket, T0 + 500)).toEqual({ ok: false, retryInMs: 500 });
    expect(takeToken(bucket, T0 + CHAT_RATE_REFILL_MS)).toEqual({ ok: true });
    expect(takeToken(bucket, T0 + CHAT_RATE_REFILL_MS)).toEqual({ ok: false, retryInMs: CHAT_RATE_REFILL_MS });
  });

  it("acumula tokens fracionários ao longo do tempo", () => {
    const bucket = createTokenBucket(T0);
    for (let i = 0; i < CHAT_RATE_CAPACITY; i++) {
      takeToken(bucket, T0);
    }

    expect(takeToken(bucket, T0 + 2500)).toEqual({ ok: true });
    expect(takeToken(bucket, T0 + 2500)).toEqual({ ok: true });
    expect(takeToken(bucket, T0 + 2500)).toEqual({ ok: false, retryInMs: 500 });
  });

  it("nunca passa da capacidade, mesmo depois de muito tempo", () => {
    const bucket = createTokenBucket(T0);
    for (let i = 0; i < CHAT_RATE_CAPACITY; i++) {
      takeToken(bucket, T0);
    }
    for (let i = 0; i < CHAT_RATE_CAPACITY; i++) {
      expect(takeToken(bucket, T0 + 60_000)).toEqual({ ok: true });
    }
    expect(takeToken(bucket, T0 + 60_000)).toEqual({ ok: false, retryInMs: CHAT_RATE_REFILL_MS });
  });

  it("relógio voltando não cria tokens", () => {
    const bucket = createTokenBucket(T0);
    for (let i = 0; i < CHAT_RATE_CAPACITY; i++) {
      takeToken(bucket, T0);
    }

    expect(takeToken(bucket, T0 - 60_000)).toEqual({ ok: false, retryInMs: CHAT_RATE_REFILL_MS });
    expect(takeToken(bucket, T0 + CHAT_RATE_REFILL_MS)).toEqual({ ok: true });
    expect(takeToken(bucket, T0 + CHAT_RATE_REFILL_MS)).toEqual({ ok: false, retryInMs: CHAT_RATE_REFILL_MS });
  });

  it("aceita capacidade e refill configuráveis", () => {
    const bucket = createTokenBucket(T0, { capacity: 2, refillMs: 10 });

    expect(takeToken(bucket, T0)).toEqual({ ok: true });
    expect(takeToken(bucket, T0)).toEqual({ ok: true });
    expect(takeToken(bucket, T0)).toEqual({ ok: false, retryInMs: 10 });
    expect(takeToken(bucket, T0 + 10)).toEqual({ ok: true });
  });
});

describe("applyInbound", () => {
  function setup(now = T0) {
    const history: ChatHistory = createChatHistory();
    const connection: ChatConnection = createChatConnection(now);
    let sequencia = 0;
    const apply = (raw: unknown, at = now): ChatInbound =>
      applyInbound({
        raw,
        connection,
        history,
        roomName: ROOM,
        roomId: ROOM_ID,
        peerId: PEER,
        now: at,
        newId: () => `id-${++sequencia}`,
      });
    const join = () => apply({ type: "chat.join", author: ANA });
    const send = (text: string, ref?: string, at = now) =>
      apply({ type: "chat.send", text, ref }, at);

    return { history, connection, apply, join, send };
  }

  it("chat.join válido define o autor da conexão", () => {
    const { connection, join } = setup();

    expect(join()).toEqual({ type: "joined" });
    expect(connection.author).toEqual(ANA);
  });

  it("chat.join inválido é rejeitado e não define o autor", () => {
    const { connection, apply } = setup();

    expect(apply({ type: "chat.join", author: { name: "", color: "#f87171" } })).toEqual({
      type: "rejected",
      code: "invalid_join",
    });
    expect(connection.author).toBeNull();
  });

  it("um novo chat.join atualiza o autor", () => {
    const { connection, apply, join } = setup();
    join();

    apply({ type: "chat.join", author: { name: "Ana Paula", color: "#60a5fa" } });

    expect(connection.author).toEqual({ name: "Ana Paula", color: "#60a5fa" });
  });

  it("enviar antes do chat.join é rejeitado", () => {
    const { history, send } = setup();

    expect(send("oi", "ref-1")).toEqual({ type: "rejected", code: "not_joined", ref: "ref-1" });
    expect(getHistory(history, ROOM)).toEqual([]);
  });

  it("mensagem válida é devolvida para broadcast e gravada no histórico", () => {
    const { history, join, send } = setup();
    join();

    const gravada: StoredMessage = {
      message: { id: "id-1", roomId: ROOM_ID, author: ANA, text: "olá", sentAt: T0 + 250 },
      peerId: PEER,
    };

    expect(send("  olá  ", "ref-1", T0 + 250)).toEqual({ type: "message", stored: gravada });
    expect(getHistory(history, ROOM)).toEqual([gravada]);
  });

  it("o broadcast inclui quem enviou (a mensagem já está no histórico)", () => {
    const { history, join, send } = setup();
    join();

    const resultado = send("primeira");
    expect(resultado.type).toBe("message");
    expect(getHistory(history, ROOM).map((stored) => stored.message.text)).toEqual(["primeira"]);
  });

  it("rejeições não gravam no histórico", () => {
    const { history, join, send, apply } = setup();
    join();

    send("");
    send("x".repeat(MAX_CHAT_MESSAGE_CHARS + 1), "ref-grande");
    apply({ type: "chat.naoexiste" });
    apply(null);

    expect(getHistory(history, ROOM)).toEqual([]);
  });

  it("repassa o ref e o código nas rejeições de texto", () => {
    const { join, send } = setup();
    join();

    expect(send("   ", "ref-vazia")).toEqual({ type: "rejected", code: "invalid_message", ref: "ref-vazia" });
    expect(send("x".repeat(MAX_CHAT_MESSAGE_CHARS + 1), "ref-grande")).toEqual({
      type: "rejected",
      code: "message_too_long",
      ref: "ref-grande",
    });
  });

  it("mensagens inválidas não consomem tokens", () => {
    const { join, send } = setup();
    join();

    for (let i = 0; i < CHAT_RATE_CAPACITY; i++) {
      send("");
    }
    for (let i = 0; i < CHAT_RATE_CAPACITY; i++) {
      expect(send(`válida ${i}`).type).toBe("message");
    }
  });

  it("aplica o rate limit depois da rajada e informa quando tentar de novo", () => {
    const { history, join, send } = setup();
    join();

    for (let i = 0; i < CHAT_RATE_CAPACITY; i++) {
      expect(send(`mensagem ${i}`, `ref-${i}`, T0).type).toBe("message");
    }

    expect(send("mensagem 5", "ref-5", T0)).toEqual({
      type: "rejected",
      code: "rate_limited",
      ref: "ref-5",
      retryInMs: CHAT_RATE_REFILL_MS,
    });
    expect(getHistory(history, ROOM)).toHaveLength(CHAT_RATE_CAPACITY);

    expect(send("mensagem 5", "ref-5", T0 + CHAT_RATE_REFILL_MS).type).toBe("message");
  });

  it("rejeita JSON fora do formato", () => {
    const { apply } = setup();

    expect(apply(null)).toEqual({ type: "rejected", code: "bad_request" });
    expect(apply({})).toEqual({ type: "rejected", code: "bad_request" });
    expect(apply({ type: "chat.delete" })).toEqual({ type: "rejected", code: "bad_request" });
  });

  it("o rate limit é por conexão", () => {
    const primeira = setup();
    const segunda = setup();
    primeira.join();
    segunda.join();

    for (let i = 0; i < CHAT_RATE_CAPACITY; i++) {
      primeira.send("mensagem");
    }

    expect(segunda.send("outra conexão").type).toBe("message");
  });
});
