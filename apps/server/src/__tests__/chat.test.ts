import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { WebSocket, type RawData } from "ws";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { MAX_AUTHOR_NAME_CHARS, MAX_CHAT_MESSAGE_CHARS, WS_CLOSE_CODE } from "@coderoom/shared";
import { createCodeRoomServer, type CodeRoomServer } from "../app.js";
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

/* ═══════════════════════ QA adversarial (a partir daqui) ═══════════════════════ */

describe("QA · validateText nas fronteiras", () => {
  it("espaços nas pontas não salvam um texto acima do limite: a contagem é no que chega", () => {
    // 2000 + 1 espaço = 2001 unidades: recusado antes do trim (comportamento conservador).
    expect(validateText(`${"x".repeat(MAX_CHAT_MESSAGE_CHARS)} `)).toEqual({ ok: false, error: "message_too_long" });
    expect(validateText(` ${"x".repeat(MAX_CHAT_MESSAGE_CHARS)}`)).toEqual({ ok: false, error: "message_too_long" });
    // 1999 espaços + 1 letra = 2000: aceito e vira "x".
    expect(validateText(`${" ".repeat(MAX_CHAT_MESSAGE_CHARS - 1)}x`)).toEqual({ ok: true, value: "x" });
  });

  it("surrogate isolado conta como uma unidade UTF-16 e passa inteiro (sem quebrar o JSON)", () => {
    const text = "\ud83d".repeat(MAX_CHAT_MESSAGE_CHARS);
    expect(validateText(text)).toEqual({ ok: true, value: text });
    expect(validateText(`${text}\ud83d`)).toEqual({ ok: false, error: "message_too_long" });
  });

  it.each([
    ["NUL", "a\u0000b"],
    ["quebra de linha no meio", "linha 1\nlinha 2"],
    ["tag HTML", "<script>alert(1)</script>"],
    ["bidi override", "\u202egnp.js\u202c"],
    ["zero-width", "a\u200bb\u200bc"],
  ])("caractere de controle ou invisível (%s) não é filtrado: vai ao histórico como veio", (_label, text) => {
    // Documenta: o servidor não sanitiza texto; renderizar é papel do cliente.
    expect(validateText(text)).toEqual({ ok: true, value: text });
  });

  it("string com 2000 unidades em que o trim encurta continua válido", () => {
    const text = `\n\t${"y".repeat(MAX_CHAT_MESSAGE_CHARS - 3)} `;
    expect(validateText(text)).toEqual({ ok: true, value: text.trim() });
  });
});

describe("QA · validateAuthor nas fronteiras", () => {
  it("conta unidades UTF-16: 20 emoji (40 unidades) passam, 21 não", () => {
    expect(validateAuthor({ name: "😀".repeat(20), color: "#f87171" }).ok).toBe(true);
    expect(validateAuthor({ name: "😀".repeat(21), color: "#f87171" })).toEqual({ ok: false, error: "invalid_join" });
    // 39 letras + 1 emoji = 41 unidades.
    expect(validateAuthor({ name: `${"a".repeat(39)}😀`, color: "#f87171" })).toEqual({ ok: false, error: "invalid_join" });
  });

  it("espaços nas pontas são removidos antes de contar", () => {
    const name = "a".repeat(MAX_AUTHOR_NAME_CHARS);
    expect(validateAuthor({ name: `  ${name}  `, color: "#f87171" })).toEqual({ ok: true, value: { name, color: "#f87171" } });
  });

  // QA: bug — `trim()` não remove zero-width space nem soft hyphen; nome sem nenhum caractere visível é aceito.
  it.fails.each([
    ["zero-width space", "\u200b"],
    ["soft hyphen", "\u00ad"],
    ["zero-width joiner", "\u200d\u200d"],
    ["word joiner", "\u2060"],
  ])("rejeita nome feito só de caracteres invisíveis (%s)", (_label, name) => {
    expect(validateAuthor({ name, color: "#f87171" })).toEqual({ ok: false, error: "invalid_join" });
  });

  it.each(["\u200b", "\u00ad", "\u2060"])("caractere invisível (%j) no meio do nome é aceito", (char) => {
    expect(validateAuthor({ name: `A${char}na`, color: "#f87171" })).toEqual({ ok: true, value: { name: `A${char}na`, color: "#f87171" } });
  });

  it("quebra de linha no FIM da cor é recusada (JS `$` só casa no fim da string)", () => {
    for (const suffix of ["\n", "\r", "\r\n", "\u2028", "\u2029"]) {
      expect(validateAuthor({ name: "Ana", color: `#f87171${suffix}` })).toEqual({ ok: false, error: "invalid_join" });
    }
  });

  it("cor em maiúsculas é normalizada para minúsculas", () => {
    expect(validateAuthor({ name: "Ana", color: "#ABCDEF" })).toEqual({ ok: true, value: { name: "Ana", color: "#abcdef" } });
  });

  it("campos extras no autor são ignorados (só name e color saem)", () => {
    const result = validateAuthor({ name: "Ana", color: "#f87171", admin: true, peerId: "x", toString: 1 });
    expect(result).toEqual({ ok: true, value: { name: "Ana", color: "#f87171" } });
  });

  it("`__proto__` no autor não polui Object.prototype", () => {
    const payload = JSON.parse('{"type":"chat.join","author":{"name":"Ana","color":"#f87171","__proto__":{"polluted":"sim"}}}');
    expect(validateAuthor(payload.author).ok).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe("QA · parseInbound além do contrato", () => {
  it("type que não é string exata (número, objeto, com espaço, em maiúsculas) é desconhecido", () => {
    for (const raw of [{ type: 1 }, { type: null }, { type: ["chat.send"] }, { type: " chat.send" }, { type: "Chat.Send" }, { type: "CHAT_SEND" }]) {
      expect(parseInbound(raw)).toBeNull();
    }
  });

  it("objeto profundamente aninhado não estoura a pilha", () => {
    const deep = JSON.parse(`{"type":"chat.send","text":${"[".repeat(50_000)}${"]".repeat(50_000)}}`);
    expect(parseInbound(deep)).toMatchObject({ kind: "send" });
  });

  it("chaves `__proto__` e `constructor` no topo são inofensivas", () => {
    const raw = JSON.parse('{"type":"chat.send","text":"oi","__proto__":{"polluted":"sim"},"constructor":{"prototype":{}}}');
    expect(parseInbound(raw)).toEqual({ kind: "send", text: "oi", ref: undefined });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("ref vazio é uma string válida (vai e volta como \"\")", () => {
    expect(parseInbound({ type: "chat.send", text: "oi", ref: "" })).toEqual({ kind: "send", text: "oi", ref: "" });
  });

  it("ref de 64 unidades com emoji conta por unidade", () => {
    const exact = parseInbound({ type: "chat.send", text: "oi", ref: "😀".repeat(32) });
    expect(exact?.kind === "send" ? exact.ref?.length : "não é send").toBe(64);
    const tooLong = parseInbound({ type: "chat.send", text: "oi", ref: `${"😀".repeat(32)}x` });
    expect(tooLong?.kind === "send" ? tooLong.ref : "send").toBeUndefined();
  });
});

describe("QA · token bucket em situações extremas", () => {
  it("recarga fracionária + relógio voltando não rouba nem perde tokens", () => {
    const bucket = createTokenBucket(T0);
    for (let i = 0; i < CHAT_RATE_CAPACITY; i++) takeToken(bucket, T0);
    // 0,5 token em T0+500.
    expect(takeToken(bucket, T0 + 500)).toEqual({ ok: false, retryInMs: 500 });
    expect(bucket.tokens).toBeCloseTo(0.5);
    // Relógio volta para T0+200: nada muda.
    expect(takeToken(bucket, T0 + 200)).toEqual({ ok: false, retryInMs: 500 });
    expect(bucket.tokens).toBeCloseTo(0.5);
    expect(bucket.updatedAt).toBe(T0 + 500);
    // Em T0+1000 completa 1.
    expect(takeToken(bucket, T0 + 1000)).toEqual({ ok: true });
    expect(takeToken(bucket, T0 + 1000)).toEqual({ ok: false, retryInMs: CHAT_RATE_REFILL_MS });
  });

  it("retryInMs arredonda para cima (nunca promete menos que o necessário)", () => {
    const bucket = createTokenBucket(T0);
    for (let i = 0; i < CHAT_RATE_CAPACITY; i++) takeToken(bucket, T0);
    takeToken(bucket, T0 + 333); // 0,333 token → faltam 0,667 → 667 ms
    expect(takeToken(bucket, T0 + 333)).toEqual({ ok: false, retryInMs: 667 });
  });

  it("relógio -Infinity é tratado como 'voltou no tempo': não lança e não muda nada", () => {
    const bucket = createTokenBucket(T0);
    for (let i = 0; i < CHAT_RATE_CAPACITY; i++) takeToken(bucket, T0);
    expect(takeToken(bucket, Number.NEGATIVE_INFINITY)).toEqual({ ok: false, retryInMs: CHAT_RATE_REFILL_MS });
    expect(bucket.updatedAt).toBe(T0);
    expect(takeToken(bucket, T0 + 10 * CHAT_RATE_REFILL_MS).ok).toBe(true);
  });

  it("relógio +Infinity enche o balde de uma vez (e o balde segue usable depois)", () => {
    const bucket = createTokenBucket(T0);
    for (let i = 0; i < CHAT_RATE_CAPACITY; i++) takeToken(bucket, T0);
    expect(takeToken(bucket, Number.POSITIVE_INFINITY)).toEqual({ ok: true });
    expect(bucket.tokens).toBe(CHAT_RATE_CAPACITY - 1);
    expect(takeToken(bucket, T0 + 10 * CHAT_RATE_REFILL_MS).ok).toBe(true);
  });

  // QA: fragilidade latente — um relógio que devolve NaN deixa o balde sem recarga para sempre
  // (`updatedAt` vira NaN e `elapsed` nunca é > 0). Inalcançável com `Date.now`; só com relógio injetado.
  it("relógio NaN não lança, mas envenena o balde: nunca mais recarrega", () => {
    const bucket = createTokenBucket(T0);
    for (let i = 0; i < CHAT_RATE_CAPACITY; i++) takeToken(bucket, T0);
    expect(takeToken(bucket, Number.NaN)).toEqual({ ok: false, retryInMs: CHAT_RATE_REFILL_MS });
    expect(Number.isNaN(bucket.updatedAt)).toBe(true);
    expect(takeToken(bucket, T0 + 3_600_000).ok).toBe(false);
  });

  it("capacidade fracionária é tolerada", () => {
    const meio = createTokenBucket(T0, { capacity: 1.5, refillMs: 1000 });
    expect(takeToken(meio, T0)).toEqual({ ok: true });
    expect(takeToken(meio, T0)).toEqual({ ok: false, retryInMs: 500 });
  });

  it("refill zero: no mesmo instante não recarrega (e promete 0 ms); no instante seguinte enche", () => {
    const instantâneo = createTokenBucket(T0, { capacity: 2, refillMs: 0 });
    expect(takeToken(instantâneo, T0)).toEqual({ ok: true });
    expect(takeToken(instantâneo, T0)).toEqual({ ok: true });
    // `elapsed > 0` é falso no mesmo instante: sem recarga; e o cliente receberia "tente em 0 ms".
    expect(takeToken(instantâneo, T0)).toEqual({ ok: false, retryInMs: 0 });
    expect(takeToken(instantâneo, T0 + 1)).toEqual({ ok: true });
  });
});

describe("QA · applyInbound em sequências", () => {
  function setup(now = T0) {
    const history: ChatHistory = createChatHistory();
    const connection: ChatConnection = createChatConnection(now);
    let sequencia = 0;
    const apply = (raw: unknown, at = now): ChatInbound =>
      applyInbound({ raw, connection, history, roomName: ROOM, roomId: ROOM_ID, peerId: PEER, now: at, newId: () => `id-${++sequencia}` });
    const join = (author: unknown = ANA) => apply({ type: "chat.join", author });
    const send = (text: unknown, ref?: string, at = now) => apply({ type: "chat.send", text, ref }, at);
    return { history, connection, apply, join, send };
  }

  it("join inválido depois de um join válido mantém o autor anterior (não desloga)", () => {
    const { connection, join, send } = setup();
    join();
    expect(join({ name: "", color: "#f87171" }).type).toBe("rejected");
    expect(connection.author).toEqual(ANA);
    expect(send("ainda sou Ana").type).toBe("message");
  });

  it("ordem: parse → join → texto → rate limit; erros de validação nunca são rate_limited", () => {
    const { join, send, apply } = setup();
    join();
    for (let i = 0; i < CHAT_RATE_CAPACITY; i++) send(`cheia ${i}`);
    // Balde vazio: as próximas 20 mensagens inválidas recebem o código de validação, não rate_limited.
    const codes = [
      send("", "v"),
      send("   ", "v"),
      send("x".repeat(MAX_CHAT_MESSAGE_CHARS + 1), "v"),
      send(42, "v"),
      send(null, "v"),
      apply({ type: "chat.nope" }),
      apply(null),
      apply([]),
    ].map((r) => (r.type === "rejected" ? r.code : r.type));
    expect(codes).toEqual(["invalid_message", "invalid_message", "message_too_long", "invalid_message", "invalid_message", "bad_request", "bad_request", "bad_request"]);
    // E a próxima válida esbarra no rate limit (os erros acima não consumiram nem reporam nada).
    expect(send("válida", "r")).toMatchObject({ type: "rejected", code: "rate_limited", ref: "r", retryInMs: CHAT_RATE_REFILL_MS });
  });

  it("mudar o autor no meio troca a assinatura das próximas mensagens (sem auth: documentado)", () => {
    const { history, join, send } = setup();
    join(ANA);
    send("sou Ana");
    join({ name: "Bruno", color: "#60a5fa" });
    send("agora sou Bruno");
    expect(getHistory(history, ROOM).map((s) => s.message.author.name)).toEqual(["Ana", "Bruno"]);
  });

  it("o eco vai para o histórico com o peer da conexão, não com o autor declarado", () => {
    const { history, join, send } = setup();
    join({ name: "Impostor", color: "#000000" });
    send("oi");
    expect(getHistory(history, ROOM)[0]?.peerId).toBe(PEER);
    expect(getHistory(history, ROOM)[0]?.message.author.name).toBe("Impostor");
  });
});

/* ─────────────────── Integração do relay com relógio controlado ─────────────────── */

const QA_AUTHOR = { name: "Ana", color: "#f87171" };

interface QaClient {
  readonly opened: Promise<void>;
  readonly closed: Promise<number>;
  nextJson(): Promise<Record<string, unknown>>;
  /** `ws.send(Buffer)` manda um frame BINÁRIO — isso aqui força opcode de texto com bytes exatos. */
  sendRawText(data: Buffer): void;
  sendBinary(data: Buffer): void;
  sendText(text: string): void;
  send(message: unknown): void;
  close(): void;
  terminate(): void;
}

function qaConnect(path: string, target: string): QaClient {
  const ws = new WebSocket(`${target}${path}`);
  const frames: string[] = [];
  const waiters: Array<(text: string) => void> = [];
  ws.on("message", (data: RawData) => {
    const buffer = Array.isArray(data) ? Buffer.concat(data) : Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
    const text = buffer.toString("utf8");
    const waiter = waiters.shift();
    if (waiter) waiter(text);
    else frames.push(text);
  });
  const nextText = () =>
    new Promise<string>((resolve) => {
      const frame = frames.shift();
      if (frame !== undefined) resolve(frame);
      else waiters.push(resolve);
    });
  return {
    opened: new Promise<void>((resolve, reject) => {
      ws.once("open", () => resolve());
      ws.once("error", reject);
    }),
    closed: new Promise<number>((resolve) => {
      ws.once("close", (code) => resolve(code));
      ws.on("error", () => undefined);
    }),
    nextJson: async () => JSON.parse(await nextText()) as Record<string, unknown>,
    sendRawText: (data) => ws.send(data, { binary: false }),
    sendBinary: (data) => ws.send(data),
    sendText: (text) => ws.send(text),
    send: (message) => ws.send(JSON.stringify(message)),
    close: () => ws.close(),
    terminate: () => ws.terminate(),
  };
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor<T>(probe: () => T | null | undefined | false, label: string, timeoutMs = 2_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = probe();
    if (value !== null && value !== undefined && value !== false) return value;
    if (Date.now() > deadline) throw new Error(`waitFor: "${label}" não aconteceu`);
    await sleep(10);
  }
}

/** Código de sala único por chamada (evita histórico residual entre testes). */
let qaRoomSequence = 0;
const qaRoom = (): string => {
  qaRoomSequence += 1;
  const digits = "23456789";
  const octal = qaRoomSequence.toString(8).padStart(10, "0").slice(-10);
  return [...octal].map((char) => digits[Number(char)] ?? "2").join("");
};

describe("QA · relay de chat: o que o wiring faz com bytes que nenhum cliente manda", () => {
  let now = 1_000_000;
  let srv: CodeRoomServer;
  let base: string;
  const opened: QaClient[] = [];

  beforeAll(async () => {
    srv = createCodeRoomServer({ port: 0, roomTtlMinutes: 1 }, { now: () => now, sweepIntervalMs: 3_600_000 });
    srv.http.listen(0, "127.0.0.1");
    await once(srv.http, "listening");
    base = `ws://127.0.0.1:${(srv.http.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    for (const client of opened) client.terminate();
    await srv.close();
  });

  afterEach(() => {
    while (opened.length > 0) opened.pop()?.terminate();
  });

  const chat = (room: string, peer?: string) => {
    const client = qaConnect(`/chat?room=${room}${peer === undefined ? "" : `&peer=${peer}`}`, base);
    opened.push(client);
    return client;
  };

  const joined = async (room: string, peer?: string, author: unknown = QA_AUTHOR) => {
    const client = chat(room, peer);
    await client.opened;
    expect((await client.nextJson()).type).toBe("chat.history");
    client.send({ type: "chat.join", author });
    return client;
  };

  it.each([
    ["null", "null"],
    ["true", "true"],
    ["número", "42"],
    ["string", '"texto"'],
    ["array", "[]"],
    ["objeto vazio", "{}"],
    ["type null", '{"type":null}'],
    ["type número", '{"type":1}'],
    ["type objeto", '{"type":{"chat.send":1}}'],
    ["type em maiúsculas", '{"type":"CHAT.SEND","text":"oi"}'],
    ["type com espaço", '{"type":" chat.send","text":"oi"}'],
    ["type com underline", '{"type":"chat_send","text":"oi"}'],
    ["JSON truncado", '{"type":"chat.send","text":"oi"'],
    ["JSON com vírgula sobrando", '{"type":"chat.send","text":"oi",}'],
    ["BOM antes do JSON", '\ufeff{"type":"chat.send","text":"oi"}'],
    ["dois JSON no mesmo frame", '{"type":"chat.join","author":{"name":"A","color":"#f87171"}}{"type":"chat.send","text":"oi"}'],
    ["comentário", '{"type":"chat.send" /* c */,"text":"oi"}'],
    ["aspas simples", `{'type':'chat.send','text':'oi'}`],
    ["número com underscore", '{"type":1_000}'],
    ["NaN literal", '{"type":NaN}'],
  ])("%s vira bad_request e a conexão segue viva", async (_label, text) => {
    const client = await joined(qaRoom());
    client.sendText(text);
    expect(await client.nextJson()).toMatchObject({ type: "chat.error", code: "bad_request" });
    // A conexão não foi fechada: um comando válido ainda funciona.
    client.send({ type: "chat.send", text: "ainda aqui", ref: "ok" });
    expect(await client.nextJson()).toMatchObject({ type: "chat.message", delivery: { own: true, message: { text: "ainda aqui" } } });
  });

  it("JSON com 20 mil níveis de aninhamento (40 KB) é parseado sem estourar a pilha e recusado como texto não-string", async () => {
    const client = await joined(qaRoom());
    client.sendText(`{"type":"chat.send","text":${"[".repeat(20_000)}${"]".repeat(20_000)}}`);
    expect(await client.nextJson()).toMatchObject({ type: "chat.error", code: "invalid_message" });
    client.send({ type: "chat.send", text: "ainda vivo" });
    expect((await client.nextJson()).type).toBe("chat.message");
  });

  it("frame de texto com UTF-8 inválido é fechado pelo `ws` com 1007 antes de chegar ao relay; servidor de pé", async () => {
    const client = await joined(qaRoom());
    client.sendRawText(Buffer.concat([Buffer.from('{"type":"chat.send","text":"ol'), Buffer.from([0xff]), Buffer.from('"}')]));
    expect(await client.closed).toBe(1007);
    const other = await joined(qaRoom(), "depois");
    other.send({ type: "chat.send", text: "servidor vivo" });
    expect((await other.nextJson()).type).toBe("chat.message");
  });

  it("surrogate isolado (escape JSON \\ud83d) faz o ida-e-volta inteiro sem quebrar o JSON do servidor", async () => {
    const client = await joined(qaRoom());
    client.sendText('{"type":"chat.send","text":"\\ud83d ok"}');
    const reply = await client.nextJson();
    const delivery = reply.delivery as { message: { text: string } };
    expect(reply.type).toBe("chat.message");
    expect(delivery.message.text.length).toBe(4);
    expect(delivery.message.text.startsWith("\ud83d")).toBe(true);
  });

  it.each([
    ["vazio", Buffer.alloc(0)],
    ["um byte", Buffer.from([0x7b])],
    ["binário que parece JSON", Buffer.from('{"type":"chat.send","text":"oi"}', "utf8")],
    ["1 KB de zeros", Buffer.alloc(1024)],
  ])("frame binário (%s) vira bad_request", async (_label, data) => {
    const client = await joined(qaRoom());
    client.sendBinary(data);
    expect(await client.nextJson()).toMatchObject({ type: "chat.error", code: "bad_request" });
  });

  it("payload de texto de exatamente 64 KiB passa pelo transporte (e é recusado pela validação de tamanho)", async () => {
    const client = await joined(qaRoom());
    const prefix = '{"type":"chat.send","text":"';
    const frame = `${prefix}${"x".repeat(65_536 - prefix.length - 2)}"}`;
    expect(Buffer.byteLength(frame, "utf8")).toBe(65_536);
    client.sendText(frame);
    expect(await client.nextJson()).toMatchObject({ type: "chat.error", code: "message_too_long" });
  });

  it("payload de 64 KiB + 1 byte fecha a conexão com 1009 e o servidor segue de pé", async () => {
    const client = await joined(qaRoom());
    client.sendBinary(Buffer.alloc(65_537, 0x20));
    expect(await client.closed).toBe(1009);
    const other = await joined(qaRoom(), "depois");
    other.send({ type: "chat.send", text: "servidor vivo" });
    expect((await other.nextJson()).type).toBe("chat.message");
  });

  it("campos extras no envelope e no autor são ignorados", async () => {
    const client = await joined(qaRoom(), "extra", { name: "Ana", color: "#f87171", admin: true, peer: "outro" });
    client.send({ type: "chat.send", text: "oi", ref: "r", token: "x", author: { name: "Falso", color: "#000000" } });
    const reply = await client.nextJson();
    expect(reply.type).toBe("chat.message");
    expect(reply.delivery).toMatchObject({ own: true, message: { author: QA_AUTHOR, text: "oi" } });
  });

  it("`__proto__` no envelope e no autor não poluem o servidor", async () => {
    const client = await joined(qaRoom(), "proto", JSON.parse('{"name":"Ana","color":"#f87171","__proto__":{"polluted":"sim"}}'));
    client.sendText('{"type":"chat.send","text":"oi","__proto__":{"polluted":"sim"},"constructor":{"prototype":{"polluted":"sim"}}}');
    expect((await client.nextJson()).type).toBe("chat.message");
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).toString).toBe(Object.prototype.toString);
  });

  it("nome com NUL e com quebra de linha no meio são aceitos e retransmitidos como vieram", async () => {
    const room = qaRoom();
    const listener = await joined(room, "ouve");
    const name = `A\u0000na\nSilva`;
    const talker = await joined(room, "fala", { name, color: "#f87171" });
    talker.send({ type: "chat.send", text: "olá" });
    const reply = await listener.nextJson();
    expect(reply.delivery).toMatchObject({ own: false, message: { author: { name } } });
  });

  it("cor com quebra de linha no fim é recusada no chat.join", async () => {
    const client = chat(qaRoom(), "cor");
    await client.opened;
    await client.nextJson();
    client.sendText('{"type":"chat.join","author":{"name":"Ana","color":"#f87171\\n"}}');
    expect(await client.nextJson()).toMatchObject({ type: "chat.error", code: "invalid_join" });
  });

  it("erro sem ref não carrega a propriedade `ref`; ref vazio volta como \"\"", async () => {
    const client = chat(qaRoom(), "ref");
    await client.opened;
    await client.nextJson();
    client.send({ type: "chat.send", text: "antes do join" });
    expect(Object.hasOwn(await client.nextJson(), "ref")).toBe(false);
    client.send({ type: "chat.send", text: "antes do join", ref: "" });
    expect(await client.nextJson()).toMatchObject({ type: "chat.error", code: "not_joined", ref: "" });
  });

  it("ordem validação × rate limit no wiring: esgotado o balde, inválidos continuam com seu código e a válida leva rate_limited", async () => {
    const client = await joined(qaRoom(), "balde");
    for (let i = 0; i < CHAT_RATE_CAPACITY; i++) {
      client.send({ type: "chat.send", text: `cheia ${i}` });
      expect((await client.nextJson()).type).toBe("chat.message");
    }
    client.send({ type: "chat.send", text: "" });
    expect(await client.nextJson()).toMatchObject({ type: "chat.error", code: "invalid_message" });
    client.send({ type: "chat.send", text: "x".repeat(MAX_CHAT_MESSAGE_CHARS + 1) });
    expect(await client.nextJson()).toMatchObject({ type: "chat.error", code: "message_too_long" });
    client.sendText("isto não é json");
    expect(await client.nextJson()).toMatchObject({ type: "chat.error", code: "bad_request" });

    client.send({ type: "chat.send", text: "agora vale", ref: "r" });
    const limited = await client.nextJson();
    expect(limited).toMatchObject({ type: "chat.error", code: "rate_limited", ref: "r" });
    expect(limited.retryInMs).toBeGreaterThan(0);
    expect(limited.retryInMs).toBeLessThanOrEqual(CHAT_RATE_REFILL_MS);

    // Relógio controlado: 1 s depois a mensagem passa.
    now += CHAT_RATE_REFILL_MS + 1;
    client.send({ type: "chat.send", text: "agora vale", ref: "r2" });
    expect(await client.nextJson()).toMatchObject({ type: "chat.message", delivery: { own: true, message: { text: "agora vale" } } });
  });

  it("broadcast com um socket morrendo na lista não impede os outros de receber", async () => {
    const room = qaRoom();
    const ana = await joined(room, "ana");
    const bruno = await joined(room, "bruno");
    const carla = await joined(room, "carla");
    bruno.close(); // entra em CLOSING: fica na lista até o close chegar
    ana.send({ type: "chat.send", text: "com um caindo" });
    expect((await carla.nextJson()).type).toBe("chat.message");
    expect((await ana.nextJson()).type).toBe("chat.message");

    bruno.terminate();
    await bruno.closed;
    await waitFor(() => (srv.chat.clients.size === 2 ? true : null), "servidor registrou a saída");
    ana.send({ type: "chat.send", text: "com um fora" });
    expect((await carla.nextJson()).type).toBe("chat.message");
  });

  it("dois sockets do mesmo par: o irmão recebe own:false ao vivo, mas uma reconexão vê own:true no histórico", async () => {
    const room = qaRoom();
    const um = await joined(room, "gemeos");
    const dois = await joined(room, "gemeos");
    um.send({ type: "chat.send", text: "do socket 1" });
    const [aoVivo1, aoVivo2] = await Promise.all([um.nextJson(), dois.nextJson()]);
    expect((aoVivo1.delivery as { own: boolean }).own).toBe(true);
    // Inconsistência conhecida: ao vivo só o socket remetente é "own"; o histórico marca o par inteiro.
    expect((aoVivo2.delivery as { own: boolean }).own).toBe(false);
    const tres = chat(room, "gemeos");
    await tres.opened;
    const history = await tres.nextJson();
    const mine = (history.messages as Array<{ own: boolean; message: { text: string } }>).find((m) => m.message.text === "do socket 1");
    expect(mine?.own).toBe(true);
  });

  it("quem adivinha o peer de outro entra em sala cheia e vê as mensagens dele como own (sem auth: risco aceito)", async () => {
    const room = qaRoom();
    for (const peer of ["p1", "p2", "p3", "p4"]) await joined(room, peer);
    const quinto = chat(room, "p5");
    expect(await quinto.closed).toBe(WS_CLOSE_CODE.ROOM_FULL);

    // Mesmo peer de um participante: não é um participante novo, então passa.
    const intruso = chat(room, "p1");
    await intruso.opened;
    expect((await intruso.nextJson()).type).toBe("chat.history");
  });

  it("reconectar dá um balde novo (rate limit por conexão: 5 por reconexão)", async () => {
    for (let round = 0; round < 3; round++) {
      const client = await joined(qaRoom(), "reconecta");
      for (let i = 0; i < CHAT_RATE_CAPACITY; i++) client.send({ type: "chat.send", text: `r${round}-${i}` });
      client.send({ type: "chat.send", text: "a sexta", ref: "sexta" });
      const replies = await Promise.all(Array.from({ length: CHAT_RATE_CAPACITY }, () => client.nextJson()));
      expect(replies.every((r) => r.type === "chat.message")).toBe(true);
      expect(await client.nextJson()).toMatchObject({ type: "chat.error", code: "rate_limited" });
      client.terminate();
      await client.closed;
      await waitFor(() => (srv.chat.clients.size === 0 ? true : null), "sem clientes");
    }
  });

  it("join repetido troca o autor da conexão e as próximas mensagens saem com o novo nome", async () => {
    const room = qaRoom();
    const listener = await joined(room, "ouve2");
    const shape = await joined(room, "camaleao", { name: "Ana", color: "#f87171" });
    shape.send({ type: "chat.join", author: { name: "Bruno", color: "#60a5fa" } });
    shape.send({ type: "chat.send", text: "sou eu" });
    expect(await listener.nextJson()).toMatchObject({ type: "chat.message", delivery: { message: { author: { name: "Bruno" } } } });
  });
});
