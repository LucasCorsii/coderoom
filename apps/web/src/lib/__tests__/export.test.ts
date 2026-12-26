import { describe, expect, it } from "vitest";
import { DEFAULT_LANGUAGE, isLanguage, LANGUAGES } from "../languages";
import { exportFileName, fileExtensionFor } from "../export";

describe("linguagens", () => {
  it("são as cinco da sala, na ordem exibida", () => {
    expect(LANGUAGES.map((language) => language.value)).toEqual([
      "javascript",
      "typescript",
      "python",
      "java",
      "sql",
    ]);
  });

  it("isLanguage só aceita valores da lista", () => {
    expect(isLanguage("typescript")).toBe(true);
    expect(isLanguage(DEFAULT_LANGUAGE)).toBe(true);
    expect(isLanguage("ruby")).toBe(false);
    expect(isLanguage(undefined)).toBe(false);
  });
});

describe("exportação", () => {
  it("a extensão do arquivo acompanha a linguagem", () => {
    expect(fileExtensionFor("javascript")).toBe("js");
    expect(fileExtensionFor("typescript")).toBe("ts");
    expect(fileExtensionFor("python")).toBe("py");
    expect(fileExtensionFor("java")).toBe("java");
    expect(fileExtensionFor("sql")).toBe("sql");
  });

  it("o nome do arquivo identifica a sala", () => {
    expect(exportFileName("abcdefghj2", "typescript")).toBe("coderoom-abcdefghj2.ts");
    expect(exportFileName("abcdefghj2", "python")).toBe("coderoom-abcdefghj2.py");
  });
});
