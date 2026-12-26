import { describe, expect, it } from "vitest";
import { MAX_AUTHOR_NAME_CHARS } from "@coderoom/shared";
import { colorForName, initials, isPresenceColor, nextColor, PRESENCE_COLORS, sanitizeName } from "../presence";

describe("cor automática", () => {
  it("vem do nome e é sempre a mesma para o mesmo nome", () => {
    expect(colorForName("Ana")).toBe(colorForName("Ana"));
    expect(colorForName("  ana ")).toBe(colorForName("Ana"));
    expect(colorForName("Ana")).not.toBe(colorForName("Bruno"));
  });

  it("toda cor está na paleta, no formato que o servidor aceita", () => {
    const nomes = ["Ana", "Bruno", "Carla", "Davi", "Elias", "Fernanda", "Gabriel", "Helena", "Ivo"];
    for (const nome of nomes) {
      expect(colorForName(nome)).toMatch(/^#[0-9a-f]{6}$/);
      expect(isPresenceColor(colorForName(nome))).toBe(true);
    }
  });

  it("nomes diferentes se espalham pela paleta", () => {
    const cores = new Set(Array.from({ length: 40 }, (_, i) => colorForName(`pessoa ${i}`)));

    expect(cores.size).toBeGreaterThanOrEqual(4);
  });

  it("pode coincidir entre duas pessoas — por isso existe 'Trocar cor'", () => {
    // Com 9 cores na paleta, colisão num grupo pequeno é normal: estes quatro
    // nomes caem em três cores. A saída manual sempre muda a cor.
    const grupo = ["Ana", "Bruno", "Carla", "Davi"].map(colorForName);

    expect(new Set(grupo).size).toBe(3);
    for (const cor of grupo) {
      expect(nextColor(cor)).not.toBe(cor);
    }
  });
});

describe("trocar cor", () => {
  it("percorre a paleta inteira e volta ao início", () => {
    let cor: string = PRESENCE_COLORS[0];
    const visitadas = [cor];
    for (let i = 1; i < PRESENCE_COLORS.length; i++) {
      cor = nextColor(cor);
      visitadas.push(cor);
    }

    expect(new Set(visitadas).size).toBe(PRESENCE_COLORS.length);
    expect(nextColor(cor)).toBe(PRESENCE_COLORS[0]);
  });

  it("cor fora da paleta volta para a primeira", () => {
    expect(nextColor("#000000")).toBe(PRESENCE_COLORS[0]);
  });
});

describe("iniciais", () => {
  it("primeira letra das duas primeiras palavras", () => {
    expect(initials("ana")).toBe("A");
    expect(initials("Ana Paula")).toBe("AP");
    expect(initials("Ana Paula Souza")).toBe("AP");
  });

  it("ignora partículas de nomes brasileiros", () => {
    expect(initials("  ana   de souza ")).toBe("AS");
    expect(initials("João dos Santos")).toBe("JS");
    expect(initials("Maria das Dores")).toBe("MD");
  });

  it("nome vazio ou só partícula mostra interrogação", () => {
    expect(initials("")).toBe("?");
    expect(initials("   ")).toBe("?");
    expect(initials("de")).toBe("?");
  });
});

describe("sanitizeName", () => {
  it("colapsa espaços e tira os das pontas", () => {
    expect(sanitizeName("  Ana   Paula  ")).toBe("Ana Paula");
  });

  it("respeita o limite de caracteres do servidor", () => {
    expect(sanitizeName("a".repeat(MAX_AUTHOR_NAME_CHARS + 10))).toHaveLength(MAX_AUTHOR_NAME_CHARS);
  });

  it("devolve vazio para só espaços (o modal exige um nome)", () => {
    expect(sanitizeName("   ")).toBe("");
  });
});
