import { nanoid } from "nanoid";

/**
 * Id aleatório de 21 caracteres (url-safe) para mensagens de chat e para o
 * parâmetro `peer` de clientes que não o enviam.
 */
export function createId(): string {
  return nanoid();
}
