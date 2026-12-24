import { MAX_AUTHOR_NAME_CHARS } from "@coderoom/shared";

/** Como a pessoa aparece para os outros participantes. */
export interface Profile {
  name: string;
  color: string;
}

const PROFILE_KEY = "coderoom:profile";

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
  const index = PRESENCE_COLORS.indexOf(current as (typeof PRESENCE_COLORS)[number]);
  return PRESENCE_COLORS[(index + 1) % PRESENCE_COLORS.length] ?? PRESENCE_COLORS[0];
}

/** Iniciais para o avatar: até as duas primeiras palavras. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words
    .slice(0, 2)
    .map((word) => word[0] ?? "")
    .join("");
  return letters.length > 0 ? letters.toUpperCase() : "?";
}

export function sanitizeName(raw: string): string {
  return raw.replace(/\s+/g, " ").trim().slice(0, MAX_AUTHOR_NAME_CHARS);
}

export function readStoredProfile(): Profile | null {
  try {
    const raw = window.localStorage.getItem(PROFILE_KEY);
    if (raw === null) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      return null;
    }
    const { name, color } = parsed as Record<string, unknown>;
    if (typeof name !== "string" || name.trim() === "") {
      return null;
    }
    const safeName = sanitizeName(name);
    return {
      name: safeName,
      color: typeof color === "string" && PRESENCE_COLORS.includes(color as (typeof PRESENCE_COLORS)[number]) ? color : colorForName(safeName),
    };
  } catch {
    return null;
  }
}

export function saveProfile(profile: Profile): void {
  try {
    window.localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
  } catch {
    // Storage indisponível: apenas não lembraremos do nome na próxima visita.
  }
}
