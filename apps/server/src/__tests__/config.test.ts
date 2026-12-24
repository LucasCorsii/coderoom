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
