import { describe, expect, it } from "vitest";
import { MAX_PARTICIPANTS_PER_ROOM } from "@coderoom/shared";
import {
  MAX_PEER_ID_LENGTH,
  MAX_SOCKETS_PER_PEER,
  admitPeer,
  connectPeer,
  countParticipants,
  createRoomsState,
  disconnectPeer,
  sweepExpiredRooms,
  type RoomsState,
} from "../rooms.js";

const ROOM = "/sync/abcdefghj2";
const T0 = 1_000_000;
const TTL = 30 * 60 * 1000;

/** Preenche a sala com o máximo de participantes (um socket cada). */
function fillRoom(rooms: RoomsState, roomName = ROOM): void {
  for (let i = 1; i <= MAX_PARTICIPANTS_PER_ROOM; i++) {
    expect(connectPeer(rooms, roomName, `peer-${i}`)).toEqual({ ok: true, participants: i });
  }
}

describe("connectPeer / disconnectPeer", () => {
  it("cria a sala no primeiro acesso e conta um participante", () => {
    const rooms = createRoomsState();

    expect(connectPeer(rooms, ROOM, "ana")).toEqual({ ok: true, participants: 1 });

    expect(rooms.has(ROOM)).toBe(true);
    expect(countParticipants(rooms, ROOM)).toBe(1);
    expect(rooms.get(ROOM)?.emptySince).toBeNull();
  });

  it("conta dois sockets do mesmo par (sync + chat) como um participante só", () => {
    const rooms = createRoomsState();

    connectPeer(rooms, ROOM, "ana");
    expect(connectPeer(rooms, ROOM, "ana")).toEqual({ ok: true, participants: 1 });
    expect(countParticipants(rooms, ROOM)).toBe(1);
  });

  it("recusa quando a sala já tem o máximo de participantes", () => {
    const rooms = createRoomsState();
    fillRoom(rooms);

    expect(connectPeer(rooms, ROOM, "quinto")).toEqual({ ok: false, reason: "room_full" });
    expect(countParticipants(rooms, ROOM)).toBe(MAX_PARTICIPANTS_PER_ROOM);
    expect(rooms.get(ROOM)?.peers.has("quinto")).toBe(false);
  });

  it("aceita um segundo socket de quem já está na sala, mesmo com a sala cheia", () => {
    const rooms = createRoomsState();
    fillRoom(rooms);

    expect(connectPeer(rooms, ROOM, "peer-1")).toEqual({ ok: true, participants: MAX_PARTICIPANTS_PER_ROOM });
  });

  it("o limite é por sala", () => {
    const rooms = createRoomsState();
    fillRoom(rooms);

    expect(connectPeer(rooms, "/sync/outrasala1", "quinto")).toEqual({ ok: true, participants: 1 });
  });

  it("libera a vaga quando um participante sai", () => {
    const rooms = createRoomsState();
    fillRoom(rooms);

    disconnectPeer(rooms, ROOM, "peer-2", T0);
    expect(countParticipants(rooms, ROOM)).toBe(MAX_PARTICIPANTS_PER_ROOM - 1);

    expect(connectPeer(rooms, ROOM, "quinto")).toEqual({ ok: true, participants: MAX_PARTICIPANTS_PER_ROOM });
  });

  it("só libera a vaga quando o último socket do par fecha", () => {
    const rooms = createRoomsState();
    connectPeer(rooms, ROOM, "ana");
    connectPeer(rooms, ROOM, "ana");

    disconnectPeer(rooms, ROOM, "ana", T0);
    expect(countParticipants(rooms, ROOM)).toBe(1);

    disconnectPeer(rooms, ROOM, "ana", T0);
    expect(countParticipants(rooms, ROOM)).toBe(0);
  });

  it("disconnect de sala ou par desconhecido não altera nada", () => {
    const rooms = createRoomsState();
    fillRoom(rooms);
    const before = new Map(rooms);

    expect(() => disconnectPeer(rooms, "/sync/naoexiste1", "ana", T0)).not.toThrow();
    expect(() => disconnectPeer(rooms, ROOM, "fantasma", T0)).not.toThrow();
    expect(rooms).toEqual(before);
  });

  it(`limita um mesmo par a ${MAX_SOCKETS_PER_PEER} sockets abertos`, () => {
    const rooms = createRoomsState();
    for (let i = 0; i < MAX_SOCKETS_PER_PEER; i++) {
      expect(connectPeer(rooms, ROOM, "ana").ok).toBe(true);
    }

    expect(connectPeer(rooms, ROOM, "ana")).toEqual({ ok: false, reason: "peer_limit" });
    expect(countParticipants(rooms, ROOM)).toBe(1);

    // Fechar um socket libera a vaga do par.
    disconnectPeer(rooms, ROOM, "ana", T0);
    expect(connectPeer(rooms, ROOM, "ana")).toEqual({ ok: true, participants: 1 });
  });

  it("o teto por par não interfere nas vagas dos outros participantes", () => {
    const rooms = createRoomsState();
    connectPeer(rooms, ROOM, "ana");
    connectPeer(rooms, ROOM, "ana");

    expect(connectPeer(rooms, ROOM, "bruno")).toEqual({ ok: true, participants: 2 });
  });
});

describe("TTL de salas vazias", () => {
  it("marca o instante em que a sala ficou vazia", () => {
    const rooms = createRoomsState();
    connectPeer(rooms, ROOM, "ana");
    connectPeer(rooms, ROOM, "bruno");

    disconnectPeer(rooms, ROOM, "ana", T0 + 1000);
    expect(rooms.get(ROOM)?.emptySince).toBeNull();

    disconnectPeer(rooms, ROOM, "bruno", T0 + 2000);
    expect(rooms.get(ROOM)?.emptySince).toBe(T0 + 2000);
  });

  it("limpa a marca quando alguém volta", () => {
    const rooms = createRoomsState();
    connectPeer(rooms, ROOM, "ana");
    disconnectPeer(rooms, ROOM, "ana", T0);

    connectPeer(rooms, ROOM, "bruno");
    expect(rooms.get(ROOM)?.emptySince).toBeNull();
  });

  it("mantém a sala vazia até completar o TTL", () => {
    const rooms = createRoomsState();
    connectPeer(rooms, ROOM, "ana");
    disconnectPeer(rooms, ROOM, "ana", T0);

    expect(sweepExpiredRooms(rooms, T0, TTL)).toEqual([]);
    expect(sweepExpiredRooms(rooms, T0 + TTL - 1, TTL)).toEqual([]);
    expect(rooms.has(ROOM)).toBe(true);
  });

  it("remove a sala vazia ao completar o TTL e devolve o nome", () => {
    const rooms = createRoomsState();
    connectPeer(rooms, ROOM, "ana");
    disconnectPeer(rooms, ROOM, "ana", T0);

    expect(sweepExpiredRooms(rooms, T0 + TTL, TTL)).toEqual([ROOM]);
    expect(rooms.has(ROOM)).toBe(false);
  });

  it("sala reocupada antes do TTL não é removida", () => {
    const rooms = createRoomsState();
    connectPeer(rooms, ROOM, "ana");
    disconnectPeer(rooms, ROOM, "ana", T0);
    connectPeer(rooms, ROOM, "bruno");

    expect(sweepExpiredRooms(rooms, T0 + 100 * TTL, TTL)).toEqual([]);
    expect(countParticipants(rooms, ROOM)).toBe(1);
  });

  it("devolve só as salas expiradas", () => {
    const rooms = createRoomsState();
    const velha = "/sync/velha11111";
    const recente = "/sync/nova11111";
    const ocupada = "/sync/ocupada11";

    connectPeer(rooms, velha, "ana");
    disconnectPeer(rooms, velha, "ana", T0);

    connectPeer(rooms, recente, "ana");
    disconnectPeer(rooms, recente, "ana", T0 + TTL - 1);

    connectPeer(rooms, ocupada, "ana");

    expect(sweepExpiredRooms(rooms, T0 + TTL, TTL)).toEqual([velha]);
    expect([...rooms.keys()].sort()).toEqual([ocupada, recente].sort());
  });

  it("aceita TTL configurável", () => {
    const rooms = createRoomsState();
    connectPeer(rooms, ROOM, "ana");
    disconnectPeer(rooms, ROOM, "ana", T0);

    expect(sweepExpiredRooms(rooms, T0 + 5 * 60 * 1000, 5 * 60 * 1000)).toEqual([ROOM]);
  });
});

describe("admitPeer", () => {
  it("usa o peer informado", () => {
    const rooms = createRoomsState();

    expect(admitPeer(rooms, ROOM, "ana", () => "gerado")).toEqual({
      ok: true,
      peerId: "ana",
      participants: 1,
    });
  });

  it("gera um id para clientes que não enviam peer", () => {
    const rooms = createRoomsState();

    expect(admitPeer(rooms, ROOM, null, () => "gerado")).toEqual({
      ok: true,
      peerId: "gerado",
      participants: 1,
    });
    // String vazia conta como ausente: cai no id gerado (mesmo par, segundo socket).
    expect(admitPeer(rooms, ROOM, "", () => "gerado")).toEqual({
      ok: true,
      peerId: "gerado",
      participants: 1,
    });
    expect(rooms.get(ROOM)?.peers.get("gerado")).toBe(2);
  });

  it("gera um id próprio quando o peer é maior que o limite", () => {
    const rooms = createRoomsState();
    const gigante = "x".repeat(MAX_PEER_ID_LENGTH + 1);

    expect(admitPeer(rooms, ROOM, gigante, () => "gerado")).toEqual({
      ok: true,
      peerId: "gerado",
      participants: 1,
    });
    expect(rooms.get(ROOM)?.peers.has(gigante)).toBe(false);
  });

  it("aceita peer com exatamente o limite de tamanho", () => {
    const rooms = createRoomsState();
    const noLimite = "x".repeat(MAX_PEER_ID_LENGTH);

    expect(admitPeer(rooms, ROOM, noLimite, () => "gerado")).toEqual({
      ok: true,
      peerId: noLimite,
      participants: 1,
    });
  });

  it("cada socket de um cliente genérico conta como um participante", () => {
    const rooms = createRoomsState();
    let sequencia = 0;
    const proximoId = () => `gerado-${++sequencia}`;

    admitPeer(rooms, ROOM, null, proximoId);
    expect(admitPeer(rooms, ROOM, null, proximoId)).toEqual({
      ok: true,
      peerId: "gerado-2",
      participants: 2,
    });
  });

  it("recusa quando a sala está cheia", () => {
    const rooms = createRoomsState();
    fillRoom(rooms);

    expect(admitPeer(rooms, ROOM, "quinto", () => "gerado")).toEqual({ ok: false, reason: "room_full" });
  });

  it("repassa a recusa por teto de sockets do mesmo par", () => {
    const rooms = createRoomsState();
    for (let i = 0; i < MAX_SOCKETS_PER_PEER; i++) {
      connectPeer(rooms, ROOM, "ana");
    }

    expect(admitPeer(rooms, ROOM, "ana", () => "gerado")).toEqual({ ok: false, reason: "peer_limit" });
  });
});

/* ═══════════════════════ QA adversarial (a partir daqui) ═══════════════════════ */

describe("QA · registro de salas em situações extremas", () => {
  it.each(["", "__proto__", "constructor", "toString", "a\0b", " ", "x".repeat(65_536)])("peer %j não quebra o registro", (peer) => {
    const rooms = createRoomsState();
    expect(connectPeer(rooms, ROOM, peer)).toEqual({ ok: true, participants: 1 });
    expect(connectPeer(rooms, ROOM, peer)).toEqual({ ok: true, participants: 1 });
    expect(countParticipants(rooms, ROOM)).toBe(1);
    disconnectPeer(rooms, ROOM, peer, T0);
    disconnectPeer(rooms, ROOM, peer, T0);
    expect(countParticipants(rooms, ROOM)).toBe(0);
    expect(rooms.get(ROOM)?.peers.has(peer)).toBe(false);
  });

  it("nome de sala hostil (vazio, __proto__, com barra e espaço) é só uma chave", () => {
    const rooms = createRoomsState();
    for (const name of ["", "__proto__", "constructor", "/sync/a b", "//", "/*", "/chat;x", "\n"]) {
      expect(connectPeer(rooms, name, "p").ok).toBe(true);
    }
    expect(rooms.size).toBe(8);
    expect(({} as Record<string, unknown>).peers).toBeUndefined();
  });

  it("disconnect a mais do que conectou nunca deixa contador negativo nem mexe em outro par", () => {
    const rooms = createRoomsState();
    connectPeer(rooms, ROOM, "ana");
    connectPeer(rooms, ROOM, "bruno");
    disconnectPeer(rooms, ROOM, "ana", T0);
    disconnectPeer(rooms, ROOM, "ana", T0);
    disconnectPeer(rooms, ROOM, "ana", T0);
    expect(rooms.get(ROOM)?.peers.get("ana")).toBeUndefined();
    expect(rooms.get(ROOM)?.peers.get("bruno")).toBe(1);
    expect(countParticipants(rooms, ROOM)).toBe(1);
    expect(rooms.get(ROOM)?.emptySince).toBeNull();
  });

  it("sala varrida recomeça do zero quando alguém volta (sem `emptySince` antigo)", () => {
    const rooms = createRoomsState();
    connectPeer(rooms, ROOM, "ana");
    disconnectPeer(rooms, ROOM, "ana", T0);
    expect(sweepExpiredRooms(rooms, T0 + TTL, TTL)).toEqual([ROOM]);
    expect(connectPeer(rooms, ROOM, "bruno")).toEqual({ ok: true, participants: 1 });
    expect(rooms.get(ROOM)?.emptySince).toBeNull();
    expect(rooms.get(ROOM)?.peers.has("ana")).toBe(false);
  });

  it.each([
    ["zero", 0],
    ["NaN", Number.NaN],
    ["Infinity", Number.POSITIVE_INFINITY],
    ["negativo", -1],
  ])("sweepExpiredRooms com ttlMs %s não lança e devolve array", (_label, ttlMs) => {
    const rooms = createRoomsState();
    connectPeer(rooms, ROOM, "ana");
    disconnectPeer(rooms, ROOM, "ana", T0);
    const removed = sweepExpiredRooms(rooms, T0 + 1, ttlMs);
    expect(Array.isArray(removed)).toBe(true);
    // zero e negativo expiram na hora; NaN e Infinity nunca expiram (sala vazia fica para sempre).
    expect(removed.length === 1).toBe(ttlMs === 0 || ttlMs === -1);
  });

  it("sala que nunca ficou vazia não expira nem com TTL zero", () => {
    const rooms = createRoomsState();
    connectPeer(rooms, ROOM, "ana");
    expect(sweepExpiredRooms(rooms, T0 + 100 * TTL, 0)).toEqual([]);
  });

  it("relógio voltando atrás do emptySince não expira (diferença negativa)", () => {
    const rooms = createRoomsState();
    connectPeer(rooms, ROOM, "ana");
    disconnectPeer(rooms, ROOM, "ana", T0 + 1_000_000);
    expect(sweepExpiredRooms(rooms, T0, TTL)).toEqual([]);
    expect(rooms.has(ROOM)).toBe(true);
  });

  it("100 pares disputando uma sala nova: só 4 entram e o registro não cresce com os recusados", () => {
    const rooms = createRoomsState();
    let admitted = 0;
    for (let i = 0; i < 100; i++) {
      const result = connectPeer(rooms, ROOM, `peer-${i}`);
      if (result.ok) admitted++;
      else expect(result).toEqual({ ok: false, reason: "room_full" });
    }
    expect(admitted).toBe(MAX_PARTICIPANTS_PER_ROOM);
    expect(rooms.get(ROOM)?.peers.size).toBe(MAX_PARTICIPANTS_PER_ROOM);
  });

  it("peer de 64 unidades com emoji conta por unidade; 65 é tratado como ausente", () => {
    const rooms = createRoomsState();
    const exact = "😀".repeat(32);
    expect(exact.length).toBe(MAX_PEER_ID_LENGTH);
    expect(admitPeer(rooms, ROOM, exact, () => "gerado")).toEqual({ ok: true, peerId: exact, participants: 1 });
    expect(admitPeer(rooms, ROOM, `${exact}\ud83d`, () => "gerado")).toEqual({ ok: true, peerId: "gerado", participants: 2 });
  });

  it("peer com espaços nas pontas NÃO é normalizado (não há trim em peer)", () => {
    const rooms = createRoomsState();
    expect(admitPeer(rooms, ROOM, "ana", () => "gerado").ok).toBe(true);
    expect(admitPeer(rooms, ROOM, " ana", () => "gerado")).toEqual({ ok: true, peerId: " ana", participants: 2 });
    expect(admitPeer(rooms, ROOM, "ana ", () => "gerado")).toEqual({ ok: true, peerId: "ana ", participants: 3 });
  });

  it("par que enche os 4 sockets e depois recusa: fechar um só libera exatamente um", () => {
    const rooms = createRoomsState();
    for (let i = 0; i < MAX_SOCKETS_PER_PEER; i++) connectPeer(rooms, ROOM, "ana");
    expect(connectPeer(rooms, ROOM, "ana")).toEqual({ ok: false, reason: "peer_limit" });
    disconnectPeer(rooms, ROOM, "ana", T0);
    expect(connectPeer(rooms, ROOM, "ana")).toEqual({ ok: true, participants: 1 });
    expect(connectPeer(rooms, ROOM, "ana")).toEqual({ ok: false, reason: "peer_limit" });
  });

  it("quarto participante entra com a sala 'quase cheia' e o quinto socket de um existente também", () => {
    const rooms = createRoomsState();
    fillRoom(rooms);
    // Sala cheia: pares existentes ainda podem abrir mais sockets (até o teto), novos não.
    expect(connectPeer(rooms, ROOM, "peer-3").ok).toBe(true);
    expect(connectPeer(rooms, ROOM, "peer-3").ok).toBe(true);
    expect(connectPeer(rooms, ROOM, "peer-3").ok).toBe(true);
    expect(connectPeer(rooms, ROOM, "peer-3")).toEqual({ ok: false, reason: "peer_limit" });
    expect(countParticipants(rooms, ROOM)).toBe(MAX_PARTICIPANTS_PER_ROOM);
  });
});
