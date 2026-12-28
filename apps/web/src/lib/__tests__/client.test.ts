import { afterEach, describe, expect, it, vi } from "vitest";
import { isRoomId, MAX_AUTHOR_NAME_CHARS, ROOM_ID_ALPHABET } from "@coderoom/shared";
import { createHostToken, createMessageRef, createPeerId, createRoomId } from "../ids";
import { exportFileName, fileExtensionFor } from "../export";
import { languageLabel } from "../languages";
import { readStoredProfile, saveProfile } from "../profile-storage";
import { absoluteUrl, guestPath, hostPath, readHostToken, saveHostToken } from "../rooms";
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

/* ═══════════════════════ QA adversarial (a partir daqui) ═══════════════════════ */

describe("QA · getServerWsUrl além do contrato", () => {
  const ORIGINAL = process.env.NEXT_PUBLIC_SERVER_URL;
  const withUrl = (value: string | undefined, assertion: () => void) => {
    if (value === undefined) delete process.env.NEXT_PUBLIC_SERVER_URL;
    else process.env.NEXT_PUBLIC_SERVER_URL = value;
    try {
      assertion();
    } finally {
      if (ORIGINAL === undefined) delete process.env.NEXT_PUBLIC_SERVER_URL;
      else process.env.NEXT_PUBLIC_SERVER_URL = ORIGINAL;
    }
  };

  // QA: bug — variável definida mas vazia (ou só espaços) NÃO cai no padrão: devolve "" e o
  // `new WebSocket("/chat?...")` do hook lança (sem esquema). O `loadConfig` do servidor trata vazio como padrão.
  it.fails("NEXT_PUBLIC_SERVER_URL vazia ou só espaços cai no padrão local", () => {
    withUrl("", () => expect(getServerWsUrl()).toBe("ws://localhost:4000"));
    withUrl("   ", () => expect(getServerWsUrl()).toBe("ws://localhost:4000"));
    withUrl("\t\n", () => expect(getServerWsUrl()).toBe("ws://localhost:4000"));
  });

  it("caracteriza: env vazia devolve string vazia (URL relativa sem esquema) hoje", () => {
    withUrl("", () => expect(getServerWsUrl()).toBe(""));
    withUrl("  ", () => expect(getServerWsUrl()).toBe(""));
  });

  it.each([
    ["HTTP://x/", "ws://x"],
    ["Https://x//", "wss://x"],
    ["ws://x///", "ws://x"],
    [" http://x ", "ws://x"],
    ["http://x/path/", "ws://x/path"],
    ["http://", "ws:"],
    ["httpx://x", "wsx://x"],
    ["localhost:4000", "localhost:4000"],
    ["ws://x?query=1", "ws://x?query=1"],
    ["/", ""],
    ["http://x/\\", "ws://x/\\"],
  ])("%j → %j", (value, expected) => {
    withUrl(value, () => expect(getServerWsUrl()).toBe(expected));
  });

  it("lê o env a cada chamada (mudança em runtime reflete)", () => {
    withUrl("ws://a", () => expect(getServerWsUrl()).toBe("ws://a"));
    withUrl("ws://b", () => expect(getServerWsUrl()).toBe("ws://b"));
  });
});

describe("QA · exportação e ids além do contrato", () => {
  it("exportFileName só concatena: a rota `/room/[id]` valida o id antes (isRoomId)", () => {
    expect(exportFileName("../x", "javascript")).toBe("coderoom-../x.js");
    expect(exportFileName("", "sql")).toBe("coderoom-.sql");
    for (const language of ["javascript", "typescript", "python", "java", "sql"] as const) {
      expect(exportFileName("abcdefghj2", language)).toBe(`coderoom-abcdefghj2.${fileExtensionFor(language)}`);
    }
  });

  it("createRoomId nunca gera fora do alfabeto nem do tamanho em 2000 tentativas", () => {
    for (let i = 0; i < 2_000; i++) {
      const code = createRoomId();
      expect(code).toHaveLength(10);
      expect(code).toMatch(new RegExp(`^[${ROOM_ID_ALPHABET}]+$`));
    }
  });

  it("tokens e ids não têm caracteres reservados de URL", () => {
    for (let i = 0; i < 200; i++) {
      expect(createHostToken()).toMatch(/^[A-Za-z0-9_-]{32}$/);
      expect(createPeerId()).toMatch(/^[A-Za-z0-9_-]{21}$/);
      expect(createMessageRef()).toMatch(/^[A-Za-z0-9_-]{10}$/);
    }
  });

  it("languageLabel devolve o próprio valor para linguagem desconhecida (não quebra)", () => {
    expect(languageLabel("cobol")).toBe("cobol");
    expect(languageLabel("")).toBe("");
  });
});

/* ─────────────────── rooms.ts e profile-storage.ts com `window` simulada ─────────────────── */

const stubWindow = (localStorage: unknown, origin = "https://app.exemplo.com") =>
  vi.stubGlobal("window", { localStorage, location: { origin } });

const memoryStorage = (storage: Map<string, string>) => ({
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => {
    storage.set(key, value);
  },
});

const throwingStorage = () => ({
  getItem: () => {
    throw new Error("Storage indisponível");
  },
  setItem: () => {
    throw new Error("Quota excedida");
  },
});

function withStorage<T>(storage: Map<string, string>, run: () => T): T {
  stubWindow(memoryStorage(storage));
  return run();
}

function withBrokenStorage<T>(run: () => T): T {
  stubWindow(throwingStorage());
  return run();
}

describe("QA · links e tokens de host", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("hostPath codifica o token; guestPath é só o caminho", () => {
    expect(hostPath("abcdefghj2", "a b&c=d/e?f#g")).toBe("/room/abcdefghj2?host=a%20b%26c%3Dd%2Fe%3Ff%23g");
    expect(guestPath("abcdefghj2")).toBe("/room/abcdefghj2");
  });

  it("saveHostToken recusa vazio/espaços (sem gravar) e grava o valor cru quando válido", () => {
    const storage = new Map<string, string>();
    withStorage(storage, () => {
      expect(saveHostToken("abcdefghj2", "")).toBe(false);
      expect(saveHostToken("abcdefghj2", "   ")).toBe(false);
      expect(storage.size).toBe(0);
      expect(saveHostToken("abcdefghj2", " tok com espaços ")).toBe(true);
      expect(readHostToken("abcdefghj2")).toBe(" tok com espaços ");
      // readHostToken devolve o cru (sem trim): quem lê recebe exatamente o que foi gravado.
      expect(hostPath("abcdefghj2", readHostToken("abcdefghj2") ?? "")).toContain("host=%20tok%20com%20espa%C3%A7os%20");
    });
  });

  it("tokens são por sala e não vazam entre salas", () => {
    const storage = new Map<string, string>();
    withStorage(storage, () => {
      saveHostToken("abcdefghj2", "tokenA");
      expect(readHostToken("abcdefghj2")).toBe("tokenA");
      expect(readHostToken("bbbbbbbbbb")).toBeNull();
    });
  });

  it("token gravado com espaços só nas pontas é tratado como ausente", () => {
    const storage = new Map<string, string>();
    storage.set("coderoom:host:abcdefghj2", "   ");
    withStorage(storage, () => {
      expect(readHostToken("abcdefghj2")).toBeNull();
    });
  });

  it("roomId hostil vira chave literal: uma sala não lê o token de outra", () => {
    const storage = new Map<string, string>();
    withStorage(storage, () => {
      saveHostToken("__proto__", "x");
      saveHostToken("a", "y");
      expect(readHostToken("__proto__")).toBe("x");
      expect(readHostToken("a")).toBe("y");
      expect(({} as Record<string, unknown>).x).toBeUndefined();
    });
  });

  it("storage que lança (modo privado, quota): não lança e a pessoa segue como convidado", () => {
    withBrokenStorage(() => {
      expect(saveHostToken("abcdefghj2", "token")).toBe(false);
      expect(readHostToken("abcdefghj2")).toBeNull();
      expect(() => saveProfile("Ana", null)).not.toThrow();
      expect(readStoredProfile()).toBeNull();
    });
  });

  it("absoluteUrl: APP_URL com barras finais; sem APP_URL usa a origem atual", () => {
    const original = process.env.NEXT_PUBLIC_APP_URL;
    try {
      process.env.NEXT_PUBLIC_APP_URL = "https://web.exemplo.com///";
      withStorage(new Map(), () => expect(absoluteUrl("/room/abcdefghj2")).toBe("https://web.exemplo.com/room/abcdefghj2"));
      process.env.NEXT_PUBLIC_APP_URL = "";
      withStorage(new Map(), () => expect(absoluteUrl("/room/abcdefghj2")).toBe("https://app.exemplo.com/room/abcdefghj2"));
      process.env.NEXT_PUBLIC_APP_URL = "   ";
      withStorage(new Map(), () => expect(absoluteUrl("/room/abcdefghj2")).toBe("https://app.exemplo.com/room/abcdefghj2"));
    } finally {
      if (original === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
      else process.env.NEXT_PUBLIC_APP_URL = original;
    }
  });
});

describe("QA · perfil lembrado (profile-storage)", () => {
  afterEach(() => vi.unstubAllGlobals());

  const readWith = (raw: string | null) => {
    const storage = new Map<string, string>();
    if (raw !== null) storage.set("coderoom:profile", raw);
    return withStorage(storage, () => readStoredProfile());
  };

  it.each([
    ["JSON inválido", "{"],
    ["não-objeto", '"Ana"'],
    ["número", "42"],
    ["null", "null"],
    ["array", '["Ana"]'],
    ["sem name", '{"manualColor":"#f87171"}'],
    ["name não-string", '{"name":42}'],
    ["name só espaços", '{"name":"   "}'],
  ])("storage com %s devolve null", (_label, raw) => {
    expect(readWith(raw)).toBeNull();
  });

  it("nome válido com cor inválida (ou ausente) vira cor automática", () => {
    expect(readWith('{"name":"Ana","manualColor":"red"}')).toEqual({ name: "Ana", manualColor: null });
    expect(readWith('{"name":"Ana"}')).toEqual({ name: "Ana", manualColor: null });
    expect(readWith('{"name":"  Ana   Paula ","manualColor":"#60A5FA"}')).toEqual({ name: "Ana Paula", manualColor: null });
  });

  it("nome gigante e com espaços no storage é saneado para o limite do servidor", () => {
    const profile = readWith(JSON.stringify({ name: `${" ".repeat(10)}${"a".repeat(100)}`, manualColor: "#f87171" }));
    expect(profile?.name).toHaveLength(MAX_AUTHOR_NAME_CHARS);
    expect(profile?.manualColor).toBe("#f87171");
  });

  it("saveProfile grava o que recebe (sem sanear); readStoredProfile saneia na leitura", () => {
    const storage = new Map<string, string>();
    withStorage(storage, () => saveProfile("  Ana  ", "#f87171"));
    expect(storage.get("coderoom:profile")).toBe(JSON.stringify({ name: "  Ana  ", manualColor: "#f87171" }));
    expect(readWith(storage.get("coderoom:profile") ?? null)).toEqual({ name: "Ana", manualColor: "#f87171" });
  });

  it("name com zero-width no storage sobrevive ao saneamento (mesmo defeito de presence.ts)", () => {
    expect(readWith('{"name":"\\u200b"}')).toEqual({ name: "\u200b", manualColor: null });
  });
});
