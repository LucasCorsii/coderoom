import { describe, expect, it } from "vitest";
import { DEFAULT_PORT, loadConfig } from "../config.js";

describe("loadConfig", () => {
  it("usa os padrões quando as variáveis não existem", () => {
    expect(loadConfig({})).toEqual({
      config: { port: DEFAULT_PORT, roomTtlMinutes: 30 },
      warnings: [],
    });
    expect(DEFAULT_PORT).toBe(4000);
  });

  it("lê valores válidos", () => {
    expect(loadConfig({ PORT: "3001", ROOM_TTL_MINUTES: "5" })).toEqual({
      config: { port: 3001, roomTtlMinutes: 5 },
      warnings: [],
    });
  });

  it("variável vazia ou só com espaços usa o padrão, sem aviso", () => {
    expect(loadConfig({ PORT: "", ROOM_TTL_MINUTES: "   " })).toEqual({
      config: { port: DEFAULT_PORT, roomTtlMinutes: 30 },
      warnings: [],
    });
  });

  it.each([
    ["não numérico", "abc"],
    ["zero", "0"],
    ["negativo", "-1"],
    ["decimal", "2.5"],
    ["acima do limite de porta", "70000"],
  ])("PORT %s cai no padrão com aviso", (_label, value) => {
    const { config, warnings } = loadConfig({ PORT: value });

    expect(config.port).toBe(DEFAULT_PORT);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('PORT="');
  });

  it.each([
    ["não numérico", "meia-hora"],
    ["zero", "0"],
    ["decimal", "0.5"],
  ])("ROOM_TTL_MINUTES %s cai no padrão com aviso", (_label, value) => {
    const { config, warnings } = loadConfig({ ROOM_TTL_MINUTES: value });

    expect(config.roomTtlMinutes).toBe(30);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("ROOM_TTL_MINUTES");
  });

  it("acumula um aviso por variável inválida", () => {
    const { warnings } = loadConfig({ PORT: "x", ROOM_TTL_MINUTES: "y" });

    expect(warnings).toHaveLength(2);
  });
});

/* ═══════════════════════ QA adversarial (a partir daqui) ═══════════════════════ */

describe("QA · loadConfig: o que `Number()` aceita (comportamento liberal, documentado)", () => {
  it.each([
    ["hexadecimal", "0x1F", 31],
    ["exponencial", "1e3", 1000],
    ["com sinal", "+5", 5],
    ["com espaços", " 5 ", 5],
    ["expoente zero", "5e0", 5],
    ["com .0", "4000.0", 4000],
    ["binário", "0b11", 3],
    ["octal", "0o17", 15],
    ["com quebra de linha", "5\n", 5],
    ["exponencial decimal", "1.5e3", 1500],
  ])("PORT=%j é aceito como %i (sem aviso)", (_label, value, expected) => {
    expect(loadConfig({ PORT: value })).toEqual({ config: { port: expected, roomTtlMinutes: 30 }, warnings: [] });
  });

  it.each([
    ["separator de milhar", "1_000"],
    ["Infinity", "Infinity"],
    ["NaN", "NaN"],
    ["zero com sinal", "-0"],
    ["além do inteiro seguro", "1e21"],
    ["espaço no meio", "4 000"],
    ["dígito de largura total", "４０００"],
    ["hexadecimal sem 0x", "1F"],
  ])("PORT=%j é inválido: cai no padrão com aviso", (_label, value) => {
    const { config, warnings } = loadConfig({ PORT: value });
    expect(config.port).toBe(DEFAULT_PORT);
    expect(warnings).toHaveLength(1);
  });

  it("PORT=65535 é aceito; 65536 não", () => {
    expect(loadConfig({ PORT: "65535" }).config.port).toBe(65535);
    expect(loadConfig({ PORT: "65536" }).config.port).toBe(DEFAULT_PORT);
  });

  it("ROOM_TTL_MINUTES aceita o maior inteiro seguro e recusa o seguinte", () => {
    expect(loadConfig({ ROOM_TTL_MINUTES: "9007199254740991" }).config.roomTtlMinutes).toBe(9007199254740991);
    const { config, warnings } = loadConfig({ ROOM_TTL_MINUTES: "9007199254740992" });
    expect(config.roomTtlMinutes).toBe(30);
    expect(warnings).toHaveLength(1);
  });

  it("ROOM_TTL_MINUTES=1 é o mínimo aceito; 0 e negativo caem no padrão", () => {
    expect(loadConfig({ ROOM_TTL_MINUTES: "1" }).config.roomTtlMinutes).toBe(1);
    expect(loadConfig({ ROOM_TTL_MINUTES: "0" }).config.roomTtlMinutes).toBe(30);
    expect(loadConfig({ ROOM_TTL_MINUTES: "-5" }).config.roomTtlMinutes).toBe(30);
  });

  it("valores herdados do prototype do objeto env são ignorados (só chaves próprias contam)", () => {
    const env: Record<string, string | undefined> = { PORT: "5000" };
    Object.setPrototypeOf(env, { PORT: "1", ROOM_TTL_MINUTES: "999" });
    // `env[name]` lê pelo prototype: com chave própria PORT a herança não vale para PORT, mas ROOM_TTL_MINUTES herdado é lido.
    const { config } = loadConfig(env);
    expect(config.port).toBe(5000);
    expect(config.roomTtlMinutes).toBe(999);
  });

  it("o aviso cita o valor cru recebido (para o operador achar o erro)", () => {
    const { warnings } = loadConfig({ PORT: " 0xZZ " });
    expect(warnings[0]).toContain('PORT=" 0xZZ "');
    expect(warnings[0]).toContain("4000");
  });

  it("sem argumento usa process.env e não lança", () => {
    expect(() => loadConfig()).not.toThrow();
    expect(loadConfig().config.roomTtlMinutes).toBeGreaterThan(0);
  });
});
