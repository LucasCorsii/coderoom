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

export function saveHostToken(roomId: string, token: string): void {
  try {
    window.localStorage.setItem(HOST_TOKEN_PREFIX + roomId, token);
  } catch {
    // Storage indisponível (modo privado, quota): a pessoa segue como convidado.
  }
}

export function readHostToken(roomId: string): string | null {
  try {
    return window.localStorage.getItem(HOST_TOKEN_PREFIX + roomId);
  } catch {
    return null;
  }
}
