/**
 * Endereço do servidor WebSocket (`apps/server`). Aceita `NEXT_PUBLIC_SERVER_URL`
 * com `ws://`, `wss://`, `http://` ou `https://`.
 */
export function getServerWsUrl(): string {
  const configured = (process.env.NEXT_PUBLIC_SERVER_URL ?? "ws://localhost:4000").trim();
  return configured.replace(/\/+$/, "").replace(/^http/i, "ws");
}
