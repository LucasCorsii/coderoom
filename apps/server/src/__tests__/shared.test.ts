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
