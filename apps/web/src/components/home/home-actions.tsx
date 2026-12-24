"use client";

import { ArrowRight, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useState, useTransition } from "react";
import { DEFAULT_ROOM_TTL_MINUTES, isRoomId, normalizeRoomId } from "@coderoom/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { createHostToken, createRoomId } from "@/lib/ids";
import { guestPath, hostPath, saveHostToken } from "@/lib/rooms";

/** "Criar sala" e "Entrar com código" — tudo no navegador, sem chamada ao servidor. */
export function HomeActions() {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);

  function createRoom() {
    setError(null);
    const roomId = createRoomId();
    const token = createHostToken();
    saveHostToken(roomId, token);
    startTransition(() => {
      router.push(hostPath(roomId, token));
    });
  }

  function joinRoom(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const roomId = normalizeRoomId(code);
    if (!isRoomId(roomId)) {
      setError("Código inválido. São 10 letras e números, como abcdefghj2.");
      return;
    }
    setError(null);
    startTransition(() => {
      router.push(guestPath(roomId));
    });
  }

  return (
    <section
      aria-label="Criar ou entrar em uma sala"
      className="flex flex-col gap-4 rounded-xl border bg-card p-5 text-card-foreground shadow-lg shadow-black/20"
    >
      <Button size="lg" className="w-full" onClick={createRoom} disabled={isPending}>
        <Plus data-icon="inline-start" />
        Criar sala
        <ArrowRight data-icon="inline-end" />
      </Button>

      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        <span className="h-px flex-1 bg-border" />
        ou entre com o código da sala
        <span className="h-px flex-1 bg-border" />
      </div>

      <form onSubmit={joinRoom} className="flex gap-2" noValidate aria-label="Entrar com código da sala">
        <Input
          id="room-code"
          aria-label="Código da sala"
          aria-invalid={error !== null}
          aria-describedby={error === null ? undefined : "room-code-error"}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="abcdefghj2"
          maxLength={10}
          value={code}
          onChange={(event) => {
            setCode(event.target.value);
            if (error !== null) setError(null);
          }}
          className="font-mono tracking-widest"
        />
        <Button type="submit" variant="outline" disabled={isPending || code.trim() === ""}>
          Entrar
        </Button>
      </form>
      {error !== null && (
        <p id="room-code-error" role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      <p className="text-xs leading-relaxed text-muted-foreground">
        Sem cadastro. A sala é efêmera: o conteúdo some cerca de {DEFAULT_ROOM_TTL_MINUTES} minutos depois que a última
        pessoa sai. <Link href="/#limites" className="text-foreground underline underline-offset-4">Ver limitações</Link>
      </p>
    </section>
  );
}
