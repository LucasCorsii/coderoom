"use client";

import { Check, Copy, Download } from "lucide-react";
import * as Y from "yjs";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { copyText } from "@/lib/copy";
import { DOC_TEXT, readLanguage } from "@/lib/doc";
import { downloadTextFile } from "@/lib/download";
import { exportFileName } from "@/lib/export";
import type { Language } from "@/lib/languages";
import { cn } from "@/lib/utils";

type Feedback = "idle" | "downloaded" | "copied" | "failed";

const FEEDBACK_MS = 2000;

const FEEDBACK_TEXT: Record<Feedback, string> = {
  idle: "Copiar tudo",
  downloaded: "Copiar tudo",
  copied: "Copiado",
  failed: "Não copiou",
};

const FEEDBACK_ANNOUNCEMENT: Record<Feedback, string | null> = {
  idle: null,
  downloaded: "Download do código iniciado",
  copied: "Código copiado",
  failed: "Não foi possível copiar o código",
};

/** Lê o conteúdo da sala na hora do clique, para exportar sempre o estado mais recente. */
function readCode(doc: Y.Doc): { code: string; language: Language } {
  return { code: doc.getText(DOC_TEXT).toString(), language: readLanguage(doc) };
}

interface ExportActionsProps {
  doc: Y.Doc;
  roomId: string;
  /** Desabilitado até o primeiro sync: antes disso o documento pode ainda estar vazio. */
  disabled: boolean;
}

/**
 * Exportação local: a sala é efêmera e o servidor não persiste nada, então a
 * única forma de guardar o código é saindo pelo próprio navegador.
 */
export function ExportActions({ doc, roomId, disabled }: ExportActionsProps) {
  const [feedback, setFeedback] = useState<Feedback>("idle");
  const feedbackTimer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(feedbackTimer.current), []);

  function announce(next: Feedback) {
    setFeedback(next);
    window.clearTimeout(feedbackTimer.current);
    feedbackTimer.current = window.setTimeout(() => setFeedback("idle"), FEEDBACK_MS);
  }

  function download() {
    const { code, language } = readCode(doc);
    downloadTextFile(exportFileName(roomId, language), code);
    announce("downloaded");
  }

  async function copyAll() {
    announce((await copyText(readCode(doc).code)) ? "copied" : "failed");
  }

  const waitingTitle = "Aguardando a sincronização da sala…";

  return (
    <div role="group" aria-label="Exportar o código da sala" className="flex items-center gap-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={download}
        disabled={disabled}
        title={disabled ? waitingTitle : "Baixa o código da sala em um arquivo, com a extensão da linguagem selecionada"}
      >
        <Download />
        <span aria-hidden="true" className="hidden sm:inline">
          Baixar código
        </span>
        <span className="sr-only">Baixar código</span>
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={copyAll}
        disabled={disabled}
        title={disabled ? waitingTitle : "Copia todo o código da sala para a área de transferência"}
      >
        {feedback === "copied" ? <Check className="text-primary" /> : <Copy />}
        <span aria-hidden="true" className={cn("hidden sm:inline", feedback === "failed" && "text-destructive")}>
          {FEEDBACK_TEXT[feedback]}
        </span>
        <span className="sr-only">{FEEDBACK_TEXT[feedback]}</span>
      </Button>
      <span role="status" aria-live="polite" className="sr-only">
        {FEEDBACK_ANNOUNCEMENT[feedback]}
      </span>
    </div>
  );
}
