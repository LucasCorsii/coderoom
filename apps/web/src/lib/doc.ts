import * as Y from "yjs";
import { DEFAULT_LANGUAGE, isLanguage, type Language } from "./languages";

/** Nome do texto compartilhado dentro do documento Yjs. */
export const DOC_TEXT = "code";
/** Nome do mapa de metadados da sala (linguagem, semente inicial). */
export const DOC_META = "meta";

const SEED_SNIPPET = `// Boas-vindas à sala! Este editor é compartilhado em tempo real.
// Envie o link de convidado (botão no topo) e comece a digitar.

function cumprimentar(nome) {
  return \`Olá, \${nome}!\`;
}

console.log(cumprimentar("mundo"));
`;

/** Linguagem escolhida pela sala; mora no documento, então vale para todo mundo. */
export function readLanguage(doc: Y.Doc): Language {
  const value = doc.getMap<unknown>(DOC_META).get("language");
  return isLanguage(value) ? value : DEFAULT_LANGUAGE;
}

export function writeLanguage(doc: Y.Doc, language: Language): void {
  doc.getMap<unknown>(DOC_META).set("language", language);
}

/**
 * Quem abre uma sala nova encontra um pequeno exemplo em vez de uma tela
 * vazia. Roda depois do primeiro sync para nunca sobrescrever conteúdo.
 */
export function seedIfEmpty(doc: Y.Doc): void {
  const ytext = doc.getText(DOC_TEXT);
  const meta = doc.getMap<unknown>(DOC_META);
  if (ytext.length > 0 || meta.get("seeded") === true) {
    return;
  }
  doc.transact(() => {
    ytext.insert(0, SEED_SNIPPET);
    meta.set("seeded", true);
  });
}
