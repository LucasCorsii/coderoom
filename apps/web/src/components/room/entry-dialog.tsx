"use client";

import { ArrowRight } from "lucide-react";
import { type FormEvent, useState } from "react";
import { MAX_AUTHOR_NAME_CHARS } from "@coderoom/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { colorForName, initials, nextColor, sanitizeName, type Profile } from "@/lib/presence";
import type { StoredProfile } from "@/lib/profile-storage";

interface EntryDialogProps {
  open: boolean;
  roomId: string;
  /** Nome e cor manual da última vez, se houver. */
  initialProfile: StoredProfile | null;
  onEnter: (profile: Profile, manualColor: string | null) => void;
}

/**
 * Modal de entrada: a pessoa escolhe o nome e recebe uma cor automática
 * (derivada do nome). Pode trocar a cor; a escolha manual é lembrada, a
 * automática acompanha o nome. Não dá para fechar sem entrar.
 */
export function EntryDialog({ open, roomId, initialProfile, onEnter }: EntryDialogProps) {
  const [name, setName] = useState(initialProfile?.name ?? "");
  // Null = cor automática. Só uma troca manual é guardada.
  const [manualColor, setManualColor] = useState<string | null>(initialProfile?.manualColor ?? null);
  const color = manualColor ?? colorForName(name);
  const cleanName = sanitizeName(name);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (cleanName === "") return;
    onEnter({ name: cleanName, color }, manualColor);
  }

  return (
    <Dialog open={open}>
      <DialogContent
        showCloseButton={false}
        onEscapeKeyDown={(event) => event.preventDefault()}
        onPointerDownOutside={(event) => event.preventDefault()}
        className="sm:max-w-md"
      >
        <DialogTitle>Entrar na sala</DialogTitle>
        <DialogDescription>
          Escolha como você vai aparecer para os outros participantes. A cor vem do seu nome, mas você pode trocar.
        </DialogDescription>

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <div className="flex items-center gap-3">
            <span
              aria-hidden="true"
              style={{ backgroundColor: color }}
              className="flex size-12 shrink-0 items-center justify-center rounded-full text-base font-semibold text-black/80"
            >
              {initials(cleanName === "" ? "?" : cleanName)}
            </span>
            <div className="min-w-0 flex-1">
              <label htmlFor="participant-name" className="mb-1.5 block text-sm font-medium">
                Seu nome
              </label>
              <Input
                id="participant-name"
                autoComplete="nickname"
                autoFocus
                maxLength={MAX_AUTHOR_NAME_CHARS}
                placeholder="Como te chamam?"
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setManualColor(nextColor(color))}
              title={`Cor atual: ${color}`}
            >
              Trocar cor
            </Button>
            <Button type="submit" disabled={cleanName === ""}>
              Entrar na sala
              <ArrowRight data-icon="inline-end" />
            </Button>
          </div>
        </form>

        <p className="text-xs leading-relaxed text-muted-foreground">
          Sala <code className="font-mono">{roomId}</code>. Sala efêmera: o conteúdo some depois que todos saírem, e não
          há login — qualquer pessoa com o link entra.
        </p>
      </DialogContent>
    </Dialog>
  );
}
