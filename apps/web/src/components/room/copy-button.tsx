"use client";

import { Check, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { copyText } from "@/lib/copy";

interface CopyButtonProps {
  /** Texto do botão e do `aria-label`. */
  label: string;
  /** Texto a copiar. Lido no clique, para refletir o estado mais recente. */
  getText: () => string;
  disabled?: boolean;
  /** Explicação extra ao passar o mouse (ex.: por que o botão está desabilitado). */
  title?: string;
  iconOnly?: boolean;
}

const FEEDBACK_MS = 2000;

type Feedback = "idle" | "copied" | "failed";

export function CopyButton({ label, getText, disabled = false, title, iconOnly = false }: CopyButtonProps) {
  const [feedback, setFeedback] = useState<Feedback>("idle");
  const feedbackTimer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(feedbackTimer.current), []);

  async function handleCopy() {
    const next: Feedback = (await copyText(getText())) ? "copied" : "failed";
    setFeedback(next);
    window.clearTimeout(feedbackTimer.current);
    feedbackTimer.current = window.setTimeout(() => setFeedback("idle"), FEEDBACK_MS);
  }

  const shownLabel = feedback === "copied" ? "Copiado" : feedback === "failed" ? "Não copiou" : label;

  return (
    <Button
      type="button"
      variant="outline"
      size={iconOnly ? "icon-sm" : "sm"}
      onClick={handleCopy}
      disabled={disabled}
      title={title ?? shownLabel}
      aria-label={label}
    >
      {feedback === "copied" ? <Check className="text-primary" /> : <Copy />}
      {!iconOnly && (
        <span aria-live="polite" className={feedback === "failed" ? "text-destructive" : undefined}>
          {shownLabel}
        </span>
      )}
    </Button>
  );
}
