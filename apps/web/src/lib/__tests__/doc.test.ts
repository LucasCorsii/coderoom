import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { DOC_TEXT, readLanguage, seedIfEmpty, writeLanguage } from "../doc";

describe("linguagem da sala", () => {
  it("começa em JavaScript", () => {
    expect(readLanguage(new Y.Doc())).toBe("javascript");
  });

  it("a escolha fica no documento compartilhado", () => {
    const doc = new Y.Doc();

    writeLanguage(doc, "python");

    expect(readLanguage(doc)).toBe("python");
  });

  it("valor fora da lista cai no padrão", () => {
    const doc = new Y.Doc();
    doc.getMap("meta").set("language", "cobol");

    expect(readLanguage(doc)).toBe("javascript");
  });
});

describe("semente da sala", () => {
  it("escreve o exemplo uma única vez", () => {
    const doc = new Y.Doc();

    seedIfEmpty(doc);
    const texto = doc.getText(DOC_TEXT).toString();
    seedIfEmpty(doc);

    expect(texto).toContain("function cumprimentar");
    expect(doc.getText(DOC_TEXT).toString()).toBe(texto);
  });

  it("não mexe em documento que já tem conteúdo", () => {
    const doc = new Y.Doc();
    doc.getText(DOC_TEXT).insert(0, "código da entrevista");

    seedIfEmpty(doc);

    expect(doc.getText(DOC_TEXT).toString()).toBe("código da entrevista");
  });

  it("não semeia de novo uma sala que já foi semeada e depois apagada", () => {
    const doc = new Y.Doc();
    seedIfEmpty(doc);
    doc.getText(DOC_TEXT).delete(0, doc.getText(DOC_TEXT).length);

    seedIfEmpty(doc);

    expect(doc.getText(DOC_TEXT).toString()).toBe("");
  });

  it("quem chega depois, já sincronizado, não semeia", () => {
    const criador = new Y.Doc();
    seedIfEmpty(criador);
    // Apagou o texto de propósito: a sala continua marcada como semeada.
    criador.getText(DOC_TEXT).delete(0, criador.getText(DOC_TEXT).length);

    const convidado = new Y.Doc();
    Y.applyUpdate(convidado, Y.encodeStateAsUpdate(criador));
    seedIfEmpty(convidado);

    expect(convidado.getText(DOC_TEXT).toString()).toBe("");
    expect(convidado.getMap("meta").get("seeded")).toBe(true);
  });
});
