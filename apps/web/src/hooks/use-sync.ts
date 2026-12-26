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

/** Espera antes de reconectar depois que o servidor recusa por teto de sockets do par. */
const PEER_LIMIT_RETRY_BASE_MS = 2_000;
const PEER_LIMIT_RETRY_MAX_MS = 30_000;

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
    let peerRetries = 0;
    let peerRetryTimer: number | undefined;
    const handleStatus = (event: { status: "connected" | "disconnected" | "connecting" }) => {
      if (roomIsFull) return;
      if (event.status === "connected") {
        peerRetries = 0;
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
      if (event === null) return;
      if (event.code === WS_CLOSE_CODE.ROOM_FULL) {
        // Sala cheia: o servidor fecha com um código próprio; parar de tentar de novo.
        roomIsFull = true;
        setStatus("full");
        provider.disconnect();
        return;
      }
      if (event.code === WS_CLOSE_CODE.TOO_MANY_CONNECTIONS) {
        // Há sockets antigos deste navegador que o servidor ainda não expulsou.
        // O provider reconectaria em 100 ms; esperamos com backoff em vez de
        // ficar batendo na porta até a vaga do par liberar.
        provider.disconnect();
        const delay = Math.min(PEER_LIMIT_RETRY_BASE_MS * 2 ** peerRetries, PEER_LIMIT_RETRY_MAX_MS);
        peerRetries += 1;
        setStatus("offline");
        peerRetryTimer = window.setTimeout(() => provider.connect(), delay);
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
      window.clearTimeout(peerRetryTimer);
      provider.destroy();
      doc.destroy();
    };
  }, [roomId, name, color, peerId, seed]);

  return { session, status, synced };
}
