import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { DOC_META, DOC_TEXT, readLanguage, seedIfEmpty, writeLanguage } from "../doc";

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

/* ═══════════════════════ QA adversarial (a partir daqui) ═══════════════════════ */

describe("QA · semente além do contrato", () => {
  const snippetLength = (): number => {
    const probe = new Y.Doc();
    seedIfEmpty(probe);
    return probe.getText(DOC_TEXT).length;
  };

  /** Sincronização completa nos dois sentidos (como o y-websocket faz com Step1/Step2). */
  function sync(a: Y.Doc, b: Y.Doc): void {
    a.on("update", (update: Uint8Array) => Y.applyUpdate(b, update, "sync"));
    b.on("update", (update: Uint8Array) => Y.applyUpdate(a, update, "sync"));
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a), "sync");
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b), "sync");
  }

  // Risco declarado em `use-sync.ts` ("duas pessoas semeando ao mesmo tempo duplicariam o texto"):
  // aqui está a prova de que a marca `seeded` não protege quem semeia ANTES do primeiro sync.
  it("dois documentos que semeiam antes de se sincronizar duplicam o texto (risco declarado)", () => {
    const hostA = new Y.Doc();
    const hostB = new Y.Doc();
    seedIfEmpty(hostA);
    seedIfEmpty(hostB); // localmente ainda vazio: não sabe do outro
    sync(hostA, hostB);
    expect(hostA.getText(DOC_TEXT).length).toBe(2 * snippetLength());
    expect(hostB.getText(DOC_TEXT).length).toBe(2 * snippetLength());
    expect(hostA.getMap(DOC_META).get("seeded")).toBe(true);
  });

  it("só um semeia antes do sync: o outro não semeia depois (o caso que o hook protege)", () => {
    const hostA = new Y.Doc();
    seedIfEmpty(hostA);
    const late = new Y.Doc();
    sync(hostA, late);
    seedIfEmpty(late);
    expect(late.getText(DOC_TEXT).length).toBe(snippetLength());
  });

  it.each([
    ["1", 1],
    ["'true'", "true"],
    ["objeto", {}],
    ["'yes'", "yes"],
  ])("marca `seeded` com valor %s não conta como semeada: semeia de novo num documento vazio", (_label, value) => {
    const doc = new Y.Doc();
    doc.getMap(DOC_META).set("seeded", value);
    seedIfEmpty(doc);
    expect(doc.getText(DOC_TEXT).length).toBe(snippetLength());
    expect(doc.getMap(DOC_META).get("seeded")).toBe(true);
  });

  it("quem apaga o texto E a marca faz o próximo host semear de novo", () => {
    const doc = new Y.Doc();
    seedIfEmpty(doc);
    doc.transact(() => {
      doc.getText(DOC_TEXT).delete(0, doc.getText(DOC_TEXT).length);
      doc.getMap(DOC_META).delete("seeded");
    });
    seedIfEmpty(doc);
    expect(doc.getText(DOC_TEXT).length).toBe(snippetLength());
  });

  it("quem apaga só a marca (e deixa o texto) não faz semear por cima: o texto manda", () => {
    const doc = new Y.Doc();
    seedIfEmpty(doc);
    const before = doc.getText(DOC_TEXT).toString();
    doc.getMap(DOC_META).delete("seeded");
    seedIfEmpty(doc);
    expect(doc.getText(DOC_TEXT).toString()).toBe(before);
    // Com texto presente a função retorna antes: a marca não volta.
    expect(doc.getMap(DOC_META).get("seeded")).toBeUndefined();
  });

  it("a semente é atômica: texto e marca nascem no mesmo update", () => {
    const doc = new Y.Doc();
    const updates: Uint8Array[] = [];
    doc.on("update", (update: Uint8Array) => updates.push(update));
    seedIfEmpty(doc);
    expect(updates).toHaveLength(1);
    const replica = new Y.Doc();
    Y.applyUpdate(replica, updates[0] ?? new Uint8Array());
    expect(replica.getMap(DOC_META).get("seeded")).toBe(true);
    expect(replica.getText(DOC_TEXT).length).toBe(snippetLength());
  });

  it("10 chamadas seguidas no mesmo documento não mudam o texto", () => {
    const doc = new Y.Doc();
    for (let i = 0; i < 10; i++) seedIfEmpty(doc);
    expect(doc.getText(DOC_TEXT).length).toBe(snippetLength());
  });
});

describe("QA · linguagem além do contrato", () => {
  it.each([
    ["número", 42],
    ["array", ["python"]],
    ["null", null],
    ["undefined", undefined],
    ["booleano", true],
    ["com caixa diferente", "JavaScript"],
    ["com espaço", " python"],
    ["vazio", ""],
  ])("valor %s no meta cai no padrão (JavaScript)", (_label, value) => {
    const doc = new Y.Doc();
    doc.getMap(DOC_META).set("language", value);
    expect(readLanguage(doc)).toBe("javascript");
  });

  it("a última escrita vence: trocar de linguagem é idempotente", () => {
    const doc = new Y.Doc();
    writeLanguage(doc, "java");
    writeLanguage(doc, "java");
    writeLanguage(doc, "sql");
    expect(readLanguage(doc)).toBe("sql");
  });

  it("valor inválido gravado por cima de um válido derruba para o padrão (não mantém o anterior)", () => {
    const doc = new Y.Doc();
    writeLanguage(doc, "python");
    doc.getMap(DOC_META).set("language", "cobol");
    expect(readLanguage(doc)).toBe("javascript");
  });
});
