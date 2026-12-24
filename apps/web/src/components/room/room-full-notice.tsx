"use client";

import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { MAX_PARTICIPANTS_PER_ROOM } from "@coderoom/shared";
import { Button } from "@/components/ui/button";

/** Exibida quando o servidor recusa a entrada porque a sala já está cheia. */
export function RoomFullNotice({ roomId }: { roomId: string }) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
      <h1 className="text-3xl font-semibold tracking-tight">Sala cheia</h1>
      <p className="max-w-md text-muted-foreground">
        A sala <code className="font-mono">{roomId}</code> já tem o máximo de {MAX_PARTICIPANTS_PER_ROOM} participantes.
        Peça para alguém sair e tente de novo, ou crie outra sala.
      </p>
      <Button asChild size="lg">
        <Link href="/">
          Voltar ao início
          <ArrowRight data-icon="inline-end" />
        </Link>
      </Button>
    </main>
  );
}
