"use client";

import { useCallback, useSyncExternalStore } from "react";
import * as Y from "yjs";
import { DOC_META, readLanguage, writeLanguage } from "@/lib/doc";
import { DEFAULT_LANGUAGE, type Language } from "@/lib/languages";

const getServerSnapshot = (): Language => DEFAULT_LANGUAGE;

/** Linguagem da sala, lida direto do documento Yjs (mesma fonte que o editor usa). */
export function useLanguage(doc: Y.Doc): [Language, (next: Language) => void] {
  const meta = doc.getMap<unknown>(DOC_META);

  const subscribe = useCallback(
    (onChange: () => void) => {
      meta.observe(onChange);
      return () => {
        meta.unobserve(onChange);
      };
    },
    [meta],
  );
  const getSnapshot = useCallback(() => readLanguage(doc), [doc]);
  const language = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const setLanguage = useCallback((next: Language) => writeLanguage(doc, next), [doc]);
  return [language, setLanguage];
}
