"use client";

import { useCallback, useSyncExternalStore } from "react";
import { initials } from "@/lib/presence";
import type { Awareness } from "./use-sync";

export interface Participant {
  clientId: number;
  name: string;
  color: string;
  initials: string;
}

const EMPTY: Participant[] = [];

// `useSyncExternalStore` exige a mesma referência enquanto nada muda.
const cache = new WeakMap<Awareness, { key: string; value: Participant[] }>();

function selectParticipants(awareness: Awareness): Participant[] {
  const found: Array<{ participant: Participant; sortKey: string }> = [];
  for (const [clientId, state] of awareness.getStates()) {
    const user = state.user;
    if (typeof user !== "object" || user === null) {
      continue;
    }
    const { name, color } = user as { name?: unknown; color?: unknown };
    if (typeof name !== "string" || name === "" || typeof color !== "string") {
      continue;
    }
    const participant: Participant = { clientId, name, color, initials: initials(name) };
    found.push({ participant, sortKey: `${name.toLowerCase()}\u0000${clientId}` });
  }
  found.sort((a, b) => a.sortKey.localeCompare(b.sortKey));

  const key = found.map((entry) => `${entry.participant.clientId}:${entry.participant.name}:${entry.participant.color}`).join("|");
  const cached = cache.get(awareness);
  if (cached !== undefined && cached.key === key) {
    return cached.value;
  }
  const value = found.map((entry) => entry.participant);
  cache.set(awareness, { key, value });
  return value;
}

/**
 * Quem está na sala agora (nome + cor), via awareness. Não re-renderiza quando
 * só o cursor de alguém muda — apenas quando alguém entra, sai ou troca de nome.
 */
export function useParticipants(awareness: Awareness): Participant[] {
  const subscribe = useCallback(
    (onChange: () => void) => {
      awareness.on("change", onChange);
      return () => {
        awareness.off("change", onChange);
      };
    },
    [awareness],
  );
  const getSnapshot = useCallback(() => selectParticipants(awareness), [awareness]);
  const getServerSnapshot = useCallback(() => EMPTY, []);

  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
