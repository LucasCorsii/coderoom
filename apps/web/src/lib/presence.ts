import { MAX_AUTHOR_NAME_CHARS } from "@coderoom/shared";

/** Como a pessoa aparece para os outros participantes. */
export interface Profile {
  name: string;
  color: string;
}

/**
 * Cores dos participantes (avatar e cursor remoto). Todas em `#rrggbb`,
 * o formato que o servidor aceita no `chat.join`.
 */
export const PRESENCE_COLORS = [
  "#f87171",
  "#fb923c",
  "#facc15",
  "#4ade80",
  "#2dd4bf",
  "#38bdf8",
  "#818cf8",
  "#c084fc",
  "#f472b6",
] as const;

export type PresenceColor = (typeof PRESENCE_COLORS)[number];

export function isPresenceColor(value: unknown): value is PresenceColor {
  return PRESENCE_COLORS.some((color) => color === value);
}

/** Cor automática: derivada do nome, então o mesmo nome sempre recebe a mesma cor. */
export function colorForName(name: string): string {
  const normalized = name.trim().toLowerCase();
  let hash = 2166136261;
  for (let i = 0; i < normalized.length; i++) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const index = Math.abs(hash) % PRESENCE_COLORS.length;
  return PRESENCE_COLORS[index] ?? PRESENCE_COLORS[0];
}

/** Próxima cor da paleta, para quem quiser trocar. */
export function nextColor(current: string): string {
  const index = PRESENCE_COLORS.findIndex((color) => color === current);
  return PRESENCE_COLORS[(index + 1) % PRESENCE_COLORS.length] ?? PRESENCE_COLORS[0];
}

/** Partículas que não contam para as iniciais: "Ana de Souza" → AS, "João dos Santos" → JS. */
const NAME_PARTICLES = new Set(["de", "da", "do", "dos", "das", "e", "del", "la"]);

/** Iniciais para o avatar: a primeira letra de cada uma das duas primeiras palavras que contam. */
export function initials(name: string): string {
  const letters = name
    .trim()
    .split(/\s+/)
    .filter((word) => word !== "" && !NAME_PARTICLES.has(word.toLowerCase()))
    .slice(0, 2)
    .map((word) => word[0] ?? "")
    .join("");
  return letters.length > 0 ? letters.toUpperCase() : "?";
}

/** Colapsa espaços repetidos, tira os das pontas e respeita o limite do servidor. */
export function sanitizeName(raw: string): string {
  return raw.replace(/\s+/g, " ").trim().slice(0, MAX_AUTHOR_NAME_CHARS);
}
