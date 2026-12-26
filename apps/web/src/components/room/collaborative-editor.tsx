"use client";

import { defaultKeymap, indentWithTab } from "@codemirror/commands";
import { java } from "@codemirror/lang-java";
import { javascript } from "@codemirror/lang-javascript";
import { python } from "@codemirror/lang-python";
import { sql } from "@codemirror/lang-sql";
import {
  bracketMatching,
  defaultHighlightStyle,
  foldGutter,
  foldKeymap,
  indentOnInput,
  syntaxHighlighting,
} from "@codemirror/language";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import {
  crosshairCursor,
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection,
} from "@codemirror/view";
import { oneDark } from "@codemirror/theme-one-dark";
import { useEffect, useRef } from "react";
import { yCollab, yUndoManagerKeymap } from "y-codemirror.next";
import * as Y from "yjs";
import type { Awareness } from "@/hooks/use-sync";
import { DOC_META, DOC_TEXT, readLanguage } from "@/lib/doc";
import type { Language } from "@/lib/languages";

function languageExtension(language: Language): Extension {
  switch (language) {
    case "typescript":
      return javascript({ typescript: true, jsx: true });
    case "javascript":
      return javascript({ jsx: true });
    case "python":
      return python();
    case "java":
      return java();
    case "sql":
      return sql();
  }
}

const editorTheme = EditorView.theme({
  "&": { height: "100%", fontSize: "0.875rem", backgroundColor: "#1c2128" },
  ".cm-scroller": { fontFamily: "var(--font-mono)", lineHeight: "1.65" },
  ".cm-gutters": { backgroundColor: "transparent", borderRight: "1px solid oklch(1 0 0 / 8%)", color: "#7d8590" },
  ".cm-activeLine": { backgroundColor: "oklch(1 0 0 / 4%)" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "#b5bcc6" },
  "&.cm-focused": { outline: "none" },
  // Indicador de foco visível (teclado e mouse).
  "&:focus-within": { boxShadow: "inset 0 0 0 1px oklch(0.8 0.13 182 / 0.55)" },
  // Cursor remoto: o padrão do y-codemirror só mostra o nome no hover; aqui ele fica sempre visível.
  ".cm-ySelectionInfo": {
    opacity: "1",
    top: "-1.45em",
    fontFamily: "var(--font-sans)",
    fontSize: "0.7rem",
    fontWeight: "600",
    lineHeight: "1.4",
    borderRadius: "0.25rem",
    padding: "0 0.4rem",
    transitionDelay: "0s",
    boxShadow: "0 2px 6px oklch(0 0 0 / 0.4)",
  },
  ".cm-ySelectionCaretDot": { display: "none" },
});

/**
 * O `basicSetup` do CodeMirror traz o `history()` e o `historyKeymap`, que
 * conflitam com o undo colaborativo (Y.UndoManager) do `yCollab`. Montamos o
 * nosso conjunto sem eles — o `keymap.of(yUndoManagerKeymap)` entra no componente.
 */
const editorSetup: Extension[] = [
  lineNumbers(),
  highlightActiveLineGutter(),
  highlightSpecialChars(),
  foldGutter(),
  drawSelection(),
  dropCursor(),
  EditorState.allowMultipleSelections.of(true),
  indentOnInput(),
  syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
  bracketMatching(),
  rectangularSelection(),
  crosshairCursor(),
  highlightActiveLine(),
  keymap.of([...defaultKeymap, indentWithTab, ...foldKeymap]),
  oneDark,
  editorTheme,
];

interface CollaborativeEditorProps {
  doc: Y.Doc;
  awareness: Awareness;
}

/**
 * Editor da sala. O texto vive em um Y.Text compartilhado; o `yCollab` aplica
 * as edições locais no CRDT e as remotas no editor, e desenha os cursores dos
 * outros participantes a partir do awareness.
 */
export function CollaborativeEditor({ doc, awareness }: CollaborativeEditorProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const parent = containerRef.current;
    if (parent === null) {
      return undefined;
    }

    const ytext = doc.getText(DOC_TEXT);
    const meta = doc.getMap<unknown>(DOC_META);
    const undoManager = new Y.UndoManager(ytext);
    const language = new Compartment();

    const view = new EditorView({
      parent,
      state: EditorState.create({
        doc: ytext.toString(),
        extensions: [
          language.of(languageExtension(readLanguage(doc))),
          keymap.of(yUndoManagerKeymap),
          ...editorSetup,
          yCollab(ytext, awareness, { undoManager }),
        ],
      }),
    });

    // A linguagem é da sala: quando alguém troca, o realce de todo mundo acompanha.
    const syncLanguage = () => {
      view.dispatch({ effects: language.reconfigure(languageExtension(readLanguage(doc))) });
    };
    meta.observe(syncLanguage);

    view.focus();

    return () => {
      meta.unobserve(syncLanguage);
      view.destroy();
      undoManager.destroy();
    };
  }, [doc, awareness]);

  // `absolute inset-0`: o editor ocupa toda a área flexível acima, sem depender
  // de porcentagem de altura do pai.
  return (
    <div
      ref={containerRef}
      className="absolute inset-0 overflow-hidden"
      role="group"
      aria-label="Editor de código compartilhado"
    />
  );
}
