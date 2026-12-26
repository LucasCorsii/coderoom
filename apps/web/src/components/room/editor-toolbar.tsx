"use client";

import { Hourglass } from "lucide-react";
import * as Y from "yjs";
import { DEFAULT_ROOM_TTL_MINUTES } from "@coderoom/shared";
import { Badge } from "@/components/ui/badge";
import type { Language } from "@/lib/languages";
import { ExportActions } from "./export-actions";
import { LanguageSelect } from "./language-select";

interface EditorToolbarProps {
  doc: Y.Doc;
  roomId: string;
  language: Language;
  onLanguageChange: (next: Language) => void;
  languageDisabled: boolean;
  /** True depois do primeiro sync; a exportação só libera daqui em diante. */
  synced: boolean;
  /** TTL informado pelo servidor ao conectar no chat. */
  ttlMinutes: number | null;
}

/**
 * Barra acima do editor: linguagem da sala, exportação do código e o aviso
 * honesto de que a sala é efêmera.
 */
export function EditorToolbar({
  doc,
  roomId,
  language,
  onLanguageChange,
  languageDisabled,
  synced,
  ttlMinutes,
}: EditorToolbarProps) {
  const ttl = ttlMinutes ?? DEFAULT_ROOM_TTL_MINUTES;

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b bg-card px-3 py-2">
      <LanguageSelect value={language} onChange={onLanguageChange} disabled={languageDisabled} />
      <ExportActions doc={doc} roomId={roomId} disabled={!synced} />
      {/* `role="note"` para o rótulo ser exposto: um <span> sem role não aceita aria-label de forma confiável. */}
      <Badge
        variant="outline"
        role="note"
        className="ml-auto"
        aria-label={`Sala efêmera: o conteúdo some ${ttl} minutos depois que todos saírem`}
        title="Sala efêmera: o servidor guarda a sala em memória e a apaga algum tempo depois que a última pessoa sai. Não dá para recuperar — exporte o código antes de sair."
      >
        <Hourglass />
        <span className="hidden md:inline">Efêmera · some {ttl} min após todos saírem</span>
        <span className="md:hidden" aria-hidden="true">
          Efêmera · {ttl} min
        </span>
      </Badge>
    </div>
  );
}
