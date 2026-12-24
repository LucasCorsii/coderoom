import { customAlphabet, nanoid } from "nanoid";
import { ROOM_ID_ALPHABET, ROOM_ID_LENGTH } from "@coderoom/shared";

/** Código da sala: 10 caracteres, sem 0/o/1/l/i para não confundir quando é ditado. */
export function createRoomId(): string {
  return customAlphabet(ROOM_ID_ALPHABET, ROOM_ID_LENGTH)();
}

/** Segredo aleatório que marca a pessoa como host da sala (persistido em localStorage). */
export function createHostToken(): string {
  return nanoid(32);
}

/** Identifica este navegador nos sockets de sync e chat (conta como um participante). */
export function createPeerId(): string {
  return nanoid();
}

/** Id de correlação de uma mensagem de chat, para saber qual envio foi recusado. */
export function createMessageRef(): string {
  return nanoid(10);
}
