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

/* ═══════════════════════ QA adversarial (a partir daqui) ═══════════════════════ */

describe("QA · presença além do contrato", () => {
  // QA: bug — `\s` não pega zero-width space (U+200B): um nome sem nada visível passa e libera o botão Entrar.
  it.fails("sanitizeName devolve vazio para nome feito só de caracteres invisíveis", () => {
    for (const raw of ["\u200b", "\u200b\u200b\u200b", "\u00ad", "\u2060", "\u200d\u200c"]) {
      expect(sanitizeName(raw)).toBe("");
    }
  });

  it.each(["\u200b", "\u00ad", "\u2060", "\u200d", "\u200c", "\u180e", "\u034f"])("sanitizeName não remove %j (e `trim` também não)", (char) => {
    expect(sanitizeName(char)).toBe(char);
    expect(sanitizeName(`A${char}na`)).toBe(`A${char}na`);
    // No servidor o mesmo nome passa: as duas pontas concordam em aceitar o invisível.
    expect(sanitizeName(char).length).toBeGreaterThan(0);
  });

  // QA: bug — `word[0]` pega só a primeira unidade UTF-16: emoji vira surrogate isolado no avatar.
  it.fails("initials não produz surrogate isolado para nome que começa com emoji", () => {
    expect(initials("\u{1F600} Silva")).toBe("S");
  });

  it("initials com emoji no início devolve o high surrogate cru hoje (caracteriza o defeito)", () => {
    const result = initials("\u{1F600} Silva");
    expect(result.charCodeAt(0)).toBe(0xd83d);
    expect(result).toHaveLength(2);
  });

  // QA: bug — `slice(0, 40)` corta unidades, não code points: pode deixar um surrogate isolado no fim.
  it.fails("sanitizeName não corta um par surrogate no meio ao respeitar o limite", () => {
    const cut = sanitizeName(`${"a".repeat(39)}\u{1F600}`);
    expect(cut.endsWith("\ud83d")).toBe(false);
  });

  it("sanitizeName com 39 letras + emoji: o emoji é cortado pela metade hoje (caracteriza; sem caminho pela UI, que usa maxLength)", () => {
    const cut = sanitizeName(`${"a".repeat(39)}\u{1F600}`);
    expect(cut).toHaveLength(MAX_AUTHOR_NAME_CHARS);
    expect(cut.charCodeAt(MAX_AUTHOR_NAME_CHARS - 1)).toBe(0xd83d);
  });

  it("sanitizeName colapsa NBSP e outros whitespace unicode, mas não zero-width", () => {
    expect(sanitizeName("Ana\u00a0Paula")).toBe("Ana Paula");
    expect(sanitizeName("Ana\u2028Paula")).toBe("Ana Paula");
    expect(sanitizeName("Ana\u3000Paula")).toBe("Ana Paula");
    expect(sanitizeName("Ana\u200bPaula")).toBe(`Ana\u200bPaula`);
    expect(sanitizeName(" \u00a0 Ana \u2003 Paula \ufeff ")).toBe("Ana Paula");
  });

  it("sanitizeName: exatamente 40 caracteres com espaços nas pontas passa inteiro; 41 é cortado", () => {
    const forty = "a".repeat(MAX_AUTHOR_NAME_CHARS);
    expect(sanitizeName(`  ${forty}  `)).toBe(forty);
    expect(sanitizeName(`${forty} b`)).toBe(forty);
    // 41 com o 41º sendo espaço: o trim depois do corte não tem o que remover.
    expect(sanitizeName(`${forty} `)).toBe(forty);
  });

  it("sanitizeName não escapa nem remove HTML: vai como veio (o React escapa ao renderizar)", () => {
    expect(sanitizeName("<b>Ana</b>")).toBe("<b>Ana</b>");
    expect(sanitizeName("Ana\u0000")).toBe("Ana\u0000");
  });

  it("colorForName nunca sai da paleta, com qualquer entrada", () => {
    const names = ["", " ", "\u200b", "a".repeat(40), "\u{1F600}".repeat(20), "ÁÉÍÓÚ", " Ana ", "ana\u00a0", "\ud83d", "0", "-", "undefined", "null"];
    for (const name of names) {
      expect(isPresenceColor(colorForName(name))).toBe(true);
      expect(colorForName(name)).toMatch(/^#[0-9a-f]{6}$/);
    }
    for (let i = 0; i < 1_000; i++) {
      expect(isPresenceColor(colorForName(`nome-${Math.random()}`))).toBe(true);
    }
  });

  it("colorForName ignora espaços das pontas e caixa, mas NBSP no meio já muda a cor", () => {
    expect(colorForName("\u00a0Ana\u00a0")).toBe(colorForName("ana"));
    expect(colorForName("Ana\u00a0Paula")).not.toBe(colorForName("Ana Paula"));
  });

  it("initials: partículas só contam como partícula em qualquer caixa; 'van'/'von' não são partículas", () => {
    expect(initials("De Souza")).toBe("S");
    expect(initials("DOS SANTOS")).toBe("S");
    // A lista é de partículas portuguesas (de/da/do/dos/das/e/del/la): "van der Berg" vira VD, não VB.
    expect(initials("van der Berg")).toBe("VD");
    expect(initials("e e e")).toBe("?");
    expect(initials("Ana e")).toBe("A");
    expect(initials("Ana  \t\n  Paulo")).toBe("AP");
  });

  it("initials com marca combining: a marca vira a 'inicial' (primeira unidade), em maiúscula não muda", () => {
    expect(initials("\u0301abc def")).toBe("\u0301D");
    expect(initials("Érica Silva")).toBe("ÉS");
    expect(initials("é silva")).toBe("ÉS");
    expect(initials("josé dos Santos")).toBe("JS");
  });

  it("initials com nome de 40 caracteres não estoura e usa só as duas primeiras palavras", () => {
    expect(initials(`${"a".repeat(39)} bc def`)).toBe("AB");
  });

  it("nextColor com valor que não está na paleta nem é string válida volta à primeira", () => {
    expect(nextColor("")).toBe(PRESENCE_COLORS[0]);
    expect(nextColor("#f87171 ")).toBe(PRESENCE_COLORS[0]);
  });

  it("a paleta inteira está no formato que o servidor aceita no chat.join", () => {
    for (const color of PRESENCE_COLORS) expect(color).toMatch(/^#[0-9a-f]{6}$/);
  });
});
