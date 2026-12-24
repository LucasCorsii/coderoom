import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { isRoomId } from "@coderoom/shared";
import { Logo } from "@/components/logo";
import { RoomPage } from "@/components/room/room-page";

interface RoomRouteProps {
  params: Promise<{ id: string }>;
}

export async function generateMetadata({ params }: RoomRouteProps): Promise<Metadata> {
  const { id } = await params;
  return {
    title: isRoomId(id) ? `Sala ${id}` : "Sala",
    description: "Sala de entrevista técnica ao vivo no CodeRoom.",
    // Sala privada: não deve aparecer em buscadores.
    robots: { index: false, follow: false },
  };
}

export default async function RoomRoute({ params }: RoomRouteProps) {
  const { id } = await params;
  if (!isRoomId(id)) {
    notFound();
  }

  return (
    <Suspense fallback={<RoomFallback />}>
      <RoomPage roomId={id} />
    </Suspense>
  );
}

function RoomFallback() {
  return (
    <main aria-busy="true" aria-label="Carregando a sala" className="flex h-dvh items-center justify-center">
      <Logo className="size-10 animate-pulse text-muted-foreground" />
      <span className="sr-only">Carregando a sala…</span>
    </main>
  );
}
