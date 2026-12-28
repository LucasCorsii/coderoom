import { describe, expect, it } from "vitest";
import {
  DEFAULT_ROOM_TTL_MINUTES,
  MAX_PARTICIPANTS_PER_ROOM,
  MAX_CHAT_MESSAGE_CHARS,
  ROOM_ID_ALPHABET,
  ROOM_ID_LENGTH,
  WS_CLOSE_CODE,
  isRoomId,
  normalizeRoomId,
  syncRoomName,
} from "@coderoom/shared";
import { createId } from "../ids.js";

const CODIGO = "abcdefghj2";

describe("createId", () => {
  it("tem 21 caracteres do alfabeto url-safe do nanoid", () => {
    const id = createId();

    expect(id).toHaveLength(21);
    expect(id).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it("gera ids únicos", () => {
    const ids = new Set(Array.from({ length: 10_000 }, () => createId()));

    expect(ids.size).toBe(10_000);
  });
});

describe("código da sala", () => {
  it("as constantes do código são coerentes com o exemplo canônico", () => {
    expect(ROOM_ID_LENGTH).toBe(10);
    expect(ROOM_ID_ALPHABET).not.toMatch(/[0oli1]/);
    expect(MAX_PARTICIPANTS_PER_ROOM).toBe(4);
    expect(MAX_CHAT_MESSAGE_CHARS).toBe(2000);
    expect(DEFAULT_ROOM_TTL_MINUTES).toBe(30);
  });

  it("isRoomId aceita o formato canônico", () => {
    expect(isRoomId(CODIGO)).toBe(true);
    expect(isRoomId("2345678923")).toBe(true);
  });

  it.each([
    ["comprimento menor", CODIGO.slice(1)],
    ["comprimento maior", `${CODIGO}a`],
    ["maiúsculas", CODIGO.toUpperCase()],
    ["com zero", `${CODIGO.slice(1)}0`],
    ["com o", `${CODIGO.slice(1)}o`],
    ["com um", `${CODIGO.slice(1)}1`],
    ["com letra L minúscula", `${CODIGO.slice(1)}l`],
    ["com hífen", "abcd-efghj"],
    ["com espaço", ` ${CODIGO}`],
  ])("isRoomId rejeita %s", (_label, value) => {
    expect(isRoomId(value)).toBe(false);
  });

  it("isRoomId rejeita valores que não são string", () => {
    expect(isRoomId(undefined)).toBe(false);
    expect(isRoomId(null)).toBe(false);
    expect(isRoomId(1234567890)).toBe(false);
  });

  it("normalizeRoomId corrige o que as pessoas digitam", () => {
    expect(normalizeRoomId("  ABCDEFGHJ2 ")).toBe(CODIGO);
    expect(isRoomId(normalizeRoomId("  ABCDEFGHJ2 "))).toBe(true);
  });
});

describe("nome da sala no servidor", () => {
  it("é o path do WebSocket de sync", () => {
    expect(syncRoomName(CODIGO)).toBe(`/sync/${CODIGO}`);
  });

  it("os códigos de fechamento estão na faixa reservada à aplicação", () => {
    expect(WS_CLOSE_CODE.ROOM_FULL).toBe(4003);
    expect(WS_CLOSE_CODE.INVALID_ROOM).toBe(4004);
    expect(WS_CLOSE_CODE.TOO_MANY_CONNECTIONS).toBe(4005);
  });
});

/* ═══════════════════════ QA adversarial (a partir daqui) ═══════════════════════ */

describe("QA · código da sala além do contrato", () => {
  it("o alfabeto não tem duplicatas e todos os símbolos são válidos em qualquer posição", () => {
    expect(new Set(ROOM_ID_ALPHABET).size).toBe(ROOM_ID_ALPHABET.length);
    for (const char of ROOM_ID_ALPHABET) {
      expect(isRoomId(char.repeat(ROOM_ID_LENGTH))).toBe(true);
    }
    expect(ROOM_ID_ALPHABET).toMatch(/[23456789]/);
    expect(ROOM_ID_ALPHABET).not.toMatch(/[01olio]/);
  });

  it.each([
    ["surrogate isolado no fim", `${CODIGO.slice(0, 9)}\ud83d`],
    ["combining no meio", `${CODIGO.slice(0, 5)}\u0301${CODIGO.slice(6)}`],
    ["NBSP no fim", `${CODIGO.slice(0, 9)}\u00a0`],
    ["zero-width no fim", `${CODIGO.slice(0, 9)}\u200b`],
    ["quebra de linha no fim", `${CODIGO.slice(0, 9)}\n`],
    ["com acento", `${CODIGO.slice(0, 9)}á`],
    ["alfabeto com acento (é não é e)", `${CODIGO.slice(0, 9)}\u00e9`],
    ["tab no fim", `${CODIGO.slice(0, 9)}\t`],
    ["objeto com toString", { toString: () => CODIGO }],
    ["array de 10 chars", [...CODIGO]],
    ["número", 1234567892],
    ["booleano", true],
  ])("isRoomId rejeita %s", (_label, value) => {
    expect(isRoomId(value)).toBe(false);
  });

  it("normalizeRoomId: maiúsculas e espaços das pontas (inclusive NBSP) somem; o resto fica", () => {
    expect(normalizeRoomId(`\u00a0 ${CODIGO.toUpperCase()}\t\n`)).toBe(CODIGO);
    expect(isRoomId(normalizeRoomId(`  ABCDEFGHJ2 `))).toBe(true);
    // Não remove invisíveis nem corrige as letras confusas (0/o/1/l/i): isso é de quem digitou.
    expect(normalizeRoomId(`\u200b${CODIGO}`)).toBe(`\u200b${CODIGO}`);
    expect(isRoomId(normalizeRoomId("ABCDEFGHIJ"))).toBe(false); // I não está no alfabeto
    expect(isRoomId(normalizeRoomId("abcdefghj0"))).toBe(false); // 0 não está no alfabeto
    expect(normalizeRoomId("ABC DEF GHJ2")).toBe("abc def ghj2"); // espaço no meio não é corrigido
  });

  it("espaço no meio do código não é colapsado por normalizeRoomId (quem cola um código com espaço falha)", () => {
    // Documenta: o modal "Entrar com código" só normaliza pontas; "abcd efghj" continua inválido.
    expect(isRoomId(normalizeRoomId("abcd efghj2"))).toBe(false);
  });

  it("syncRoomName só concatena: ids hostis viram nomes de sala hostis", () => {
    expect(syncRoomName("../chat")).toBe("/sync/../chat");
    expect(syncRoomName("")).toBe("/sync/");
    expect(syncRoomName("a b")).toBe("/sync/a b");
  });

  it("os códigos de fechamento estão fora das faixas que o `ws` recusa (1004/1005/1006/1015 e <1000)", () => {
    for (const code of Object.values(WS_CLOSE_CODE)) {
      expect(code).toBeGreaterThanOrEqual(4000);
      expect(code).toBeLessThan(5000);
    }
  });
});
