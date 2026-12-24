"use client";

import type { Participant } from "@/hooks/use-participants";
import { cn } from "@/lib/utils";

interface PresenceBarProps {
  participants: Participant[];
  /** clientId do awareness local, para destacar a própria persona. */
  localClientId: number | null;
}

/** Avatares com iniciais, um por participante online na sala. */
export function PresenceBar({ participants, localClientId }: PresenceBarProps) {
  return (
    <ul
      aria-label={`Participantes na sala: ${participants.length}`}
      className="flex min-w-0 items-center -space-x-2"
    >
      {participants.map((participant) => {
        const isLocal = participant.clientId === localClientId;
        const accessibleName = isLocal ? `${participant.name} (você)` : participant.name;
        return (
          <li key={participant.clientId} className="shrink-0">
            <span
              title={accessibleName}
              style={{ backgroundColor: participant.color }}
              className={cn(
                "flex size-8 items-center justify-center rounded-full border-2 border-background text-xs font-semibold text-black/80",
                isLocal && "ring-2 ring-primary/70 ring-offset-2 ring-offset-background",
              )}
              aria-hidden="true"
            >
              {participant.initials}
            </span>
            <span className="sr-only">{accessibleName}</span>
          </li>
        );
      })}
    </ul>
  );
}
