import { describe, expect, it } from "vitest";
import { isRoomId } from "@coderoom/shared";
import { createHostToken, createMessageRef, createPeerId, createRoomId } from "../ids";
import { getServerWsUrl } from "../server-url";

describe("ids gerados no navegador", () => {
  it("o código da sala é único e válido para a validação compartilhada", () => {
    const codigos = Array.from({ length: 500 }, createRoomId);

    expect(new Set(codigos).size).toBe(500);
    for (const codigo of codigos) {
      expect(isRoomId(codigo)).toBe(true);
    }
  });

  it("o token de host é longo e url-safe", () => {
    const token = createHostToken();

    expect(token).toHaveLength(32);
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it("peer id é único por navegador e a ref de mensagem é curta", () => {
    expect(createPeerId()).not.toBe(createPeerId());
    expect(createMessageRef()).toHaveLength(10);
    expect(createMessageRef()).not.toBe(createMessageRef());
  });
});

describe("endereço do servidor", () => {
  const ORIGINAL = process.env.NEXT_PUBLIC_SERVER_URL;

  const withUrl = (value: string | undefined, assertion: () => void) => {
    if (value === undefined) {
      delete process.env.NEXT_PUBLIC_SERVER_URL;
    } else {
      process.env.NEXT_PUBLIC_SERVER_URL = value;
    }
    try {
      assertion();
    } finally {
      if (ORIGINAL === undefined) {
        delete process.env.NEXT_PUBLIC_SERVER_URL;
      } else {
        process.env.NEXT_PUBLIC_SERVER_URL = ORIGINAL;
      }
    }
  };

  it("usa o padrão local", () => {
    withUrl(undefined, () => expect(getServerWsUrl()).toBe("ws://localhost:4000"));
  });

  it("aceita ws:// e wss://, sem barra final", () => {
    withUrl("ws://api.exemplo.com/", () => expect(getServerWsUrl()).toBe("ws://api.exemplo.com"));
    withUrl("wss://api.exemplo.com", () => expect(getServerWsUrl()).toBe("wss://api.exemplo.com"));
  });

  it("converte http(s):// em ws(s)://", () => {
    withUrl("http://localhost:4000", () => expect(getServerWsUrl()).toBe("ws://localhost:4000"));
    withUrl("https://coderoom.up.railway.app/", () =>
      expect(getServerWsUrl()).toBe("wss://coderoom.up.railway.app"),
    );
  });
});
