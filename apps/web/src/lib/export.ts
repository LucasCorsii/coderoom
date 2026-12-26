import type { Language } from "./languages";

/** Extensão do arquivo exportado conforme a linguagem selecionada na sala. */
const FILE_EXTENSIONS: Record<Language, string> = {
  javascript: "js",
  typescript: "ts",
  python: "py",
  java: "java",
  sql: "sql",
};

export function fileExtensionFor(language: Language): string {
  return FILE_EXTENSIONS[language];
}

export function exportFileName(roomId: string, language: Language): string {
  return `coderoom-${roomId}.${fileExtensionFor(language)}`;
}
