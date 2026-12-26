import { isPresenceColor, sanitizeName } from "./presence";

/**
 * O que lembramos de visitas anteriores: o nome e a cor escolhida à mão.
 * `manualColor: null` significa "cor automática" (derivada do nome) — assim,
 * se a pessoa muda o nome, a cor acompanha.
 */
export interface StoredProfile {
  name: string;
  manualColor: string | null;
}

const PROFILE_KEY = "coderoom:profile";

export function readStoredProfile(): StoredProfile | null {
  try {
    const raw = window.localStorage.getItem(PROFILE_KEY);
    if (raw === null) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      return null;
    }
    const { name, manualColor } = parsed as Record<string, unknown>;
    if (typeof name !== "string" || sanitizeName(name) === "") {
      return null;
    }
    return {
      name: sanitizeName(name),
      manualColor: isPresenceColor(manualColor) ? manualColor : null,
    };
  } catch {
    return null;
  }
}

export function saveProfile(name: string, manualColor: string | null): void {
  try {
    window.localStorage.setItem(PROFILE_KEY, JSON.stringify({ name, manualColor }));
  } catch {
    // Storage indisponível: apenas não lembraremos do nome na próxima visita.
  }
}
