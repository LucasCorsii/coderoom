"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { ChatPanel } from "@/components/room/chat-panel";
import { CollaborativeEditor } from "@/components/room/collaborative-editor";
import { EditorToolbar } from "@/components/room/editor-toolbar";
import { EntryDialog } from "@/components/room/entry-dialog";
import { RoomFullNotice } from "@/components/room/room-full-notice";
import { RoomTopBar } from "@/components/room/room-top-bar";
import { useChat } from "@/hooks/use-chat";
import { useLanguage } from "@/hooks/use-language";
import { useParticipants } from "@/hooks/use-participants";
import { useSync, type SyncSession, type SyncStatus } from "@/hooks/use-sync";
import { createPeerId } from "@/lib/ids";
import { readStoredProfile, saveProfile, type StoredProfile } from "@/lib/profile-storage";
import type { Profile } from "@/lib/presence";
import { guestPath, readHostToken, saveHostToken } from "@/lib/rooms";

/**
 * Página da sala em dois estágios: até a pessoa escolher o nome só existe o
 * modal de entrada; depois monta a sala (editor + presença + chat).
 */
export function RoomPage({ roomId }: { roomId: string }) {
  const router = useRouter();
  const hostParam = useSearchParams().get("host");
  const [ready, setReady] = useState(false);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [storedProfile, setStoredProfile] = useState<StoredProfile | null>(null);
  const [hostToken, setHostToken] = useState<string | null>(null);

  useEffect(() => {
    // Quem chega pelo link de host guarda o token e segue com a URL limpa,
    // para não copiar o link de host achando que é o de convidado.
    if (hostParam !== null) {
      saveHostToken(roomId, hostParam);
      router.replace(guestPath(roomId), { scroll: false });
    }
    setHostToken(readHostToken(roomId));
    setStoredProfile(readStoredProfile());
    setReady(true);
  }, [roomId, hostParam, router]);

  return (
    <>
      {profile !== null && (
        <RoomView roomId={roomId} profile={profile} isHost={hostToken !== null} hostToken={hostToken} />
      )}
      {/* Só monta o modal depois de ler o storage, para ele já nascer pré-preenchido. */}
      {ready && (
        <EntryDialog
          open={profile === null}
          roomId={roomId}
          initialProfile={storedProfile}
          onEnter={(next, manualColor) => {
            saveProfile(next.name, manualColor);
            setProfile(next);
          }}
        />
      )}
    </>
  );
}

interface RoomViewProps {
  roomId: string;
  profile: Profile;
  isHost: boolean;
  hostToken: string | null;
}

/** Conecta o documento Yjs ao servidor e só então monta a sala. */
function RoomView({ roomId, profile, isHost, hostToken }: RoomViewProps) {
  // Um par por navegador, compartilhado pelo sync e pelo chat: é assim que o
  // servidor conta este navegador como um participante só.
  const [peerId] = useState(() => createPeerId());
  const { session, status, synced } = useSync(roomId, profile, peerId, { seed: isHost });

  if (status === "full") {
    return <RoomFullNotice roomId={roomId} />;
  }
  if (session === null) {
    return (
      <main aria-busy="true" aria-label="Entrando na sala" className="h-dvh animate-pulse bg-card" aria-live="polite">
        <span className="sr-only">Entrando na sala…</span>
      </main>
    );
  }

  return (
    <Room
      roomId={roomId}
      profile={profile}
      isHost={isHost}
      hostToken={hostToken}
      peerId={peerId}
      session={session}
      syncStatus={status}
      synced={synced}
    />
  );
}

interface RoomProps extends RoomViewProps {
  peerId: string;
  session: SyncSession;
  syncStatus: SyncStatus;
  synced: boolean;
}

function Room({ roomId, profile, isHost, hostToken, peerId, session, syncStatus, synced }: RoomProps) {
  // No desktop o chat começa aberto; no celular começa recolhido para não cobrir o editor.
  const [chatOpen, setChatOpen] = useState(false);
  const chat = useChat(roomId, peerId, profile, chatOpen);
  const participants = useParticipants(session.awareness);
  const [language, setLanguage] = useLanguage(session.doc);

  useEffect(() => {
    setChatOpen(window.matchMedia("(min-width: 768px)").matches);
  }, []);

  if (chat.status === "full") {
    return <RoomFullNotice roomId={roomId} />;
  }

  return (
    <div className="flex h-dvh flex-col">
      <RoomTopBar
        roomId={roomId}
        isHost={isHost}
        hostToken={hostToken}
        participants={participants}
        localClientId={session.awareness.clientID}
        syncStatus={syncStatus}
        synced={synced}
        chatStatus={chat.status}
        chatOpen={chatOpen}
        unread={chat.unread}
        onToggleChat={() => setChatOpen((open) => !open)}
      />
      <main className="relative flex min-h-0 flex-1">
        <section aria-label="Editor colaborativo" className="flex min-w-0 flex-1 flex-col">
          <EditorToolbar
            doc={session.doc}
            roomId={roomId}
            language={language}
            onLanguageChange={setLanguage}
            languageDisabled={syncStatus !== "online"}
            synced={synced}
            ttlMinutes={chat.ttlMinutes}
          />
          <div className="relative min-h-0 flex-1">
            <CollaborativeEditor doc={session.doc} awareness={session.awareness} />
          </div>
        </section>
        <ChatPanel
          chat={chat}
          participantCount={participants.length}
          open={chatOpen}
          onClose={() => setChatOpen(false)}
        />
      </main>
    </div>
  );
}
