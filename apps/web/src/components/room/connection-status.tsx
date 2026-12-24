"use client";

import { cn } from "@/lib/utils";
import type { SyncStatus } from "@/hooks/use-sync";

interface ConnectionStatusProps {
  status: SyncStatus;
  synced: boolean;
}

function describe(status: SyncStatus, synced: boolean): { label: string; dotClassName: string } {
  switch (status) {
    case "connecting":
      return { label: "Conectando…", dotClassName: "bg-yellow-400 animate-pulse" };
    case "online":
      return synced
        ? { label: "Ao vivo", dotClassName: "bg-emerald-400" }
        : { label: "Sincronizando…", dotClassName: "bg-yellow-400 animate-pulse" };
    case "offline":
      return { label: "Reconectando…", dotClassName: "bg-red-400 animate-pulse" };
    case "full":
      return { label: "Sala cheia", dotClassName: "bg-red-400" };
  }
}

/** Estado da conexão com o servidor, anunciado para leitores de tela. */
export function ConnectionStatus({ status, synced }: ConnectionStatusProps) {
  const { label, dotClassName } = describe(status, synced);

  return (
    <span role="status" className="flex shrink-0 items-center gap-2 text-sm text-muted-foreground">
      <span className={cn("size-2 rounded-full", dotClassName)} aria-hidden="true" />
      {label}
    </span>
  );
}
