"use client";

import { useEffect, useState } from "react";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import { SYNC_PATH, WS_CLOSE_CODE } from "@coderoom/shared";
import { seedIfEmpty } from "@/lib/doc";
import { getServerWsUrl } from "@/lib/server-url";
import type { Profile } from "@/lib/presence";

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

export interface SyncOptions {
  /**
   * Escreve um pequeno exemplo quando a sala está vazia. Só quem criou a sala
   * faz isso — duas pessoas semeando ao mesmo tempo duplicariam o texto.
   */
  seed: boolean;
}

/**
 * Documento Yjs da sala conectado ao servidor pelo `WebsocketProvider` padrão.
 * O provider cuida de sync, awareness (presença/cursor) e reconexão automática.
 *
 * `peerId` identifica este navegador para o servidor e **é o mesmo** usado no
 * chat: é assim que editor + chat contam como um participante só.
 */
export function useSync(roomId: string, profile: Profile, peerId: string, options: SyncOptions): SyncHandle {
  const [session, setSession] = useState<SyncSession | null>(null);
  const [status, setStatus] = useState<SyncStatus>("connecting");
  const [synced, setSynced] = useState(false);
  const { name, color } = profile;
  const { seed } = options;

  useEffect(() => {
    const doc = new Y.Doc();
    const provider = new WebsocketProvider(getServerWsUrl(), `${SYNC_PATH}/${roomId}`, doc, {
      params: { peer: peerId },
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
      if (isSynced && seed) {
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
  }, [roomId, name, color, peerId, seed]);

  return { session, status, synced };
}
