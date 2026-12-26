import { MAX_PARTICIPANTS_PER_ROOM } from "@coderoom/shared";

/**
 * Registro de salas em memória. Funções puras: recebem o estado e o relógio
 * (`now`) por parâmetro, sem depender de `ws`, timers ou `Date.now()`.
 *
 * Um "par" (peer) é um navegador. Ele abre dois sockets (sync + chat) e conta
 * como um único participante.
 */
export interface RoomState {
  /** peerId → quantidade de sockets abertos desse par. */
  readonly peers: Map<string, number>;
  /** Epoch ms em que a sala ficou vazia (null enquanto houver participantes). */
  emptySince: number | null;
}

/** Registro de salas: nome da sala → estado. */
export type RoomsState = Map<string, RoomState>;

/** Ids de par maiores que isso são tratados como ausentes. */
export const MAX_PEER_ID_LENGTH = 64;

/**
 * Teto de sockets que o mesmo par pode ter abertos numa sala. Um navegador usa
 * dois (sync + chat); a folga cobre a sobreposição de uma reconexão e impede
 * que um único `?peer=` abra sockets indefinidamente.
 */
export const MAX_SOCKETS_PER_PEER = 4;

export function createRoomsState(): RoomsState {
  return new Map();
}

export type JoinResult =
  | { ok: true; participants: number }
  | { ok: false; reason: "room_full" | "peer_limit" };

/**
 * Registra mais um socket de `peerId` na sala (criando-a se preciso).
 * Recusa quando o par já tem sockets demais abertos ou quando a sala já tem o
 * máximo de participantes e o par é novo.
 */
export function connectPeer(rooms: RoomsState, roomName: string, peerId: string): JoinResult {
  const room = rooms.get(roomName);
  const openSockets = room?.peers.get(peerId) ?? 0;
  if (openSockets >= MAX_SOCKETS_PER_PEER) {
    return { ok: false, reason: "peer_limit" };
  }
  const isNewParticipant = openSockets === 0;
  const participants = room?.peers.size ?? 0;

  if (isNewParticipant && participants >= MAX_PARTICIPANTS_PER_ROOM) {
    return { ok: false, reason: "room_full" };
  }

  const target = room ?? { peers: new Map<string, number>(), emptySince: null };
  if (room === undefined) {
    rooms.set(roomName, target);
  }
  target.peers.set(peerId, openSockets + 1);
  target.emptySince = null;
  return { ok: true, participants: target.peers.size };
}

/** Remove um socket do par. O par sai da sala quando não tem mais sockets; a sala vazia marca `emptySince`. */
export function disconnectPeer(rooms: RoomsState, roomName: string, peerId: string, now: number): void {
  const room = rooms.get(roomName);
  if (room === undefined) {
    return;
  }
  const openSockets = room.peers.get(peerId);
  if (openSockets === undefined) {
    return;
  }
  if (openSockets > 1) {
    room.peers.set(peerId, openSockets - 1);
    return;
  }
  room.peers.delete(peerId);
  if (room.peers.size === 0) {
    room.emptySince = now;
  }
}

export function countParticipants(rooms: RoomsState, roomName: string): number {
  return rooms.get(roomName)?.peers.size ?? 0;
}

/**
 * Remove do registro as salas vazias há pelo menos `ttlMs` e devolve os nomes
 * removidos, para o wiring liberar os recursos correspondentes (doc Yjs, histórico).
 */
export function sweepExpiredRooms(rooms: RoomsState, now: number, ttlMs: number): string[] {
  const expired: string[] = [];
  for (const [roomName, room] of rooms) {
    if (room.emptySince !== null && now - room.emptySince >= ttlMs) {
      rooms.delete(roomName);
      expired.push(roomName);
    }
  }
  return expired;
}

export type Admission =
  | { ok: true; peerId: string; participants: number }
  | { ok: false; reason: "room_full" | "peer_limit" };

/**
 * Admite um socket na sala. Clientes genéricos (sem `?peer=`) recebem um id
 * próprio e contam cada socket como um participante.
 */
export function admitPeer(rooms: RoomsState, roomName: string, peerId: string | null, newPeerId: () => string): Admission {
  const isUsablePeerId = peerId !== null && peerId.length > 0 && peerId.length <= MAX_PEER_ID_LENGTH;
  const peer = isUsablePeerId ? peerId : newPeerId();
  const result = connectPeer(rooms, roomName, peer);
  return result.ok ? { ok: true, peerId: peer, participants: result.participants } : result;
}
