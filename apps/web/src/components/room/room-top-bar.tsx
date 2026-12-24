"use client";

import { Hourglass, MessageSquare } from "lucide-react";
import { DEFAULT_ROOM_TTL_MINUTES } from "@coderoom/shared";
import { Logo } from "@/components/logo";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ChatStatus } from "@/hooks/use-chat";
import type { Participant } from "@/hooks/use-participants";
import type { SyncStatus } from "@/hooks/use-sync";
import type { Language } from "@/lib/languages";
import { absoluteUrl, guestPath, hostPath } from "@/lib/rooms";
import { cn } from "@/lib/utils";
import { ConnectionStatus } from "./connection-status";
import { CopyButton } from "./copy-button";
import { LanguageSelect } from "./language-select";
import { PresenceBar } from "./presence-bar";

interface RoomTopBarProps {
  roomId: string;
  /** Quem criou a sala guarda o token de host no navegador. */
  isHost: boolean;
  hostToken: string | null;
  participants: Participant[];
  localClientId: number | null;
  language: Language;
  onLanguageChange: (next: Language) => void;
  syncStatus: SyncStatus;
  synced: boolean;
  chatStatus: ChatStatus;
  /** TTL informado pelo servidor ao conectar no chat. */
  ttlMinutes: number | null;
  chatOpen: boolean;
  unread: number;
  onToggleChat: () => void;
}

export function RoomTopBar({
  roomId,
  isHost,
  hostToken,
  participants,
  localClientId,
  language,
  onLanguageChange,
  syncStatus,
  synced,
  chatStatus,
  ttlMinutes,
  chatOpen,
  unread,
  onToggleChat,
}: RoomTopBarProps) {
  const showUnread = unread > 0 && !chatOpen;
  const chatButtonLabel = showUnread
    ? `Abrir chat, ${unread} ${unread === 1 ? "mensagem não lida" : "mensagens não lidas"}`
    : chatOpen
      ? "Recolher chat"
      : "Abrir chat";

  return (
    <header className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b bg-card px-3 py-2 sm:px-4">
      <div className="flex min-w-0 items-center gap-2">
        <Logo className="size-5 shrink-0 text-primary" />
        <h1 className="flex min-w-0 items-center gap-2 text-sm font-medium">
          <span className="text-muted-foreground">Sala</span>
          <code className="truncate rounded bg-muted px-1.5 py-0.5 font-mono text-sm tracking-wider">{roomId}</code>
        </h1>
        <Badge
          variant={isHost ? "default" : "secondary"}
          title={
            isHost
              ? "Você tem o link de host desta sala (guardado neste navegador)."
              : "Você entrou pelo link de convidado."
          }
        >
          {isHost ? "Host" : "Convidado"}
        </Badge>
      </div>

      <div className="flex min-w-0 items-center gap-2">
        <CopyButton
          label="Copiar link de convidado"
          getText={() => absoluteUrl(guestPath(roomId))}
          title="Link para a pessoa entrevistada entrar na sala"
        />
        <CopyButton
          label="Copiar link de host"
          getText={() => absoluteUrl(hostPath(roomId, hostToken ?? ""))}
          disabled={!isHost}
          title={
            isHost
              ? "Link de host: dá acesso à sala com o papel de host"
              : "Só quem criou a sala tem o link de host"
          }
        />
      </div>

      <div className="ml-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-2">
        <PresenceBar participants={participants} localClientId={localClientId} />
        <LanguageSelect value={language} onChange={onLanguageChange} disabled={syncStatus !== "online"} />
        <ConnectionStatus status={syncStatus} synced={synced} />
        <Badge
          variant="outline"
          aria-label={`Sala efêmera: o conteúdo some ${ttlMinutes ?? DEFAULT_ROOM_TTL_MINUTES} minutos depois que todos saírem`}
          title="Sala efêmera: o servidor guarda a sala em memória e a apaga algum tempo depois que a última pessoa sai. Não dá para recuperar."
        >
          <Hourglass />
          <span className="hidden md:inline">
            Efêmera · some {ttlMinutes ?? DEFAULT_ROOM_TTL_MINUTES} min após todos saírem
          </span>
          <span className="md:hidden" aria-hidden="true">
            Efêmera · {ttlMinutes ?? DEFAULT_ROOM_TTL_MINUTES} min
          </span>
        </Badge>
        <Button
          variant={chatOpen ? "secondary" : "ghost"}
          size="sm"
          onClick={onToggleChat}
          aria-expanded={chatOpen}
          aria-controls="chat-panel"
          aria-label={chatButtonLabel}
        >
          <MessageSquare />
          <span className={cn(chatStatus === "offline" && "text-destructive")}>Chat</span>
          {showUnread && (
            <Badge aria-hidden="true" className="h-4 min-w-4 px-1 tabular-nums">
              {unread > 99 ? "99+" : unread}
            </Badge>
          )}
        </Button>
      </div>
    </header>
  );
}
