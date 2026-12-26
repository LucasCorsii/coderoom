/**
 * Links e papéis. Não há autenticação: "host" é quem tem o link de host
 * (`/room/<id>?host=TOKEN`) e o servidor NÃO valida esse token nesta fase.
 */

const HOST_TOKEN_PREFIX = "coderoom:host:";

export function guestPath(roomId: string): string {
  return `/room/${roomId}`;
}

export function hostPath(roomId: string, token: string): string {
  return `/room/${roomId}?host=${encodeURIComponent(token)}`;
}

/** URL absoluta (para copiar): `NEXT_PUBLIC_APP_URL` se definida, senão a origem atual. */
export function absoluteUrl(path: string): string {
  const configured = (process.env.NEXT_PUBLIC_APP_URL ?? "").trim().replace(/\/+$/, "");
  return configured.length > 0 ? `${configured}${path}` : `${window.location.origin}${path}`;
}

/** Só guarda token de verdade; `?host=` vazio não faz de ninguém host. */
export function saveHostToken(roomId: string, token: string): boolean {
  if (token.trim() === "") {
    return false;
  }
  try {
    window.localStorage.setItem(HOST_TOKEN_PREFIX + roomId, token);
    return true;
  } catch {
    // Storage indisponível (modo privado, quota): a pessoa segue como convidado.
    return false;
  }
}

export function readHostToken(roomId: string): string | null {
  try {
    const token = window.localStorage.getItem(HOST_TOKEN_PREFIX + roomId);
    return token !== null && token.trim() !== "" ? token : null;
  } catch {
    return null;
  }
}
