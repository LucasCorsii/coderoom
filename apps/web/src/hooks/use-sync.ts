"use client";

import { useEffect, useState } from "react";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import { SYNC_PATH, WS_CLOSE_CODE } from "@coderoom/shared";
import { seedIfEmpty } from "@/lib/doc";
import { createPeerId } from "@/lib/ids";
import type { Profile } from "@/lib/presence";
import { getServerWsUrl } from "@/lib/server-url";

export type SyncStatus = "connecting" | "online" | "offline" | "full";

export type Awareness = WebsocketProvider["awareness"];

export interface SyncSession {
  doc: Y.Doc;
  awareness: Awareness;
}

interface SyncHandle {
  session: SyncSession | null;
  status: SyncStatus;
  /** True depois do primeiro handshake: o documento local já reflete o da sala. */
  synced: boolean;
}

/**
 * Documento Yjs da sala conectado ao servidor pelo `WebsocketProvider` padrão.
 * O provider cuida de sync, awareness (presença/cursor) e reconexão automática.
 */
export function useSync(roomId: string, profile: Profile): SyncHandle {
  const [session, setSession] = useState<SyncSession | null>(null);
  const [status, setStatus] = useState<SyncStatus>("connecting");
  const [synced, setSynced] = useState(false);
  const { name, color } = profile;

  useEffect(() => {
    const doc = new Y.Doc();
    const provider = new WebsocketProvider(getServerWsUrl(), `${SYNC_PATH}/${roomId}`, doc, {
      params: { peer: createPeerId() },
    });
    // Estado de presença local: é o que os outros leem para cursor, nome e cor.
    provider.awareness.setLocalStateField("user", { name, color, colorLight: `${color}40` });

    let roomIsFull = false;
    const handleStatus = (event: { status: "connected" | "disconnected" | "connecting" }) => {
      if (roomIsFull) return;
      if (event.status === "connected") {
        setStatus("online");
      } else if (event.status === "connecting") {
        setStatus("connecting");
      } else {
        setStatus("offline");
      }
    };
    const handleSync = (isSynced: boolean) => {
      setSynced(isSynced);
      if (isSynced) {
        seedIfEmpty(doc);
      }
    };
    const handleClose = (event: CloseEvent | null) => {
      // Sala cheia: o servidor fecha com um código próprio; parar de tentar de novo.
      if (event !== null && event.code === WS_CLOSE_CODE.ROOM_FULL) {
        roomIsFull = true;
        setStatus("full");
        provider.disconnect();
      }
    };
    // Erros de conexão não precisam de tratamento: o provider reconecta sozinho.
    const handleError = () => undefined;

    provider.on("status", handleStatus);
    provider.on("sync", handleSync);
    provider.on("connection-close", handleClose);
    provider.on("connection-error", handleError);
    setSession({ doc, awareness: provider.awareness });

    return () => {
      provider.destroy();
      doc.destroy();
    };
  }, [roomId, name, color]);

  return { session, status, synced };
}
