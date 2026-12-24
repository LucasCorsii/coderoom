import { DEFAULT_ROOM_TTL_MINUTES } from "@coderoom/shared";

export const DEFAULT_PORT = 4000;

const MAX_PORT = 65535;

export interface Config {
  /** Porta do servidor (HTTP e WebSocket no mesmo processo). */
  port: number;
  /** Minutos que uma sala vazia leva para ser removida da memória. */
  roomTtlMinutes: number;
}

export interface LoadedConfig {
  config: Config;
  /** Variáveis com valor inválido, que caíram no padrão. */
  warnings: string[];
}

/**
 * Lê `PORT` e `ROOM_TTL_MINUTES` do ambiente. Valor ausente ou vazio usa o
 * padrão; valor inválido usa o padrão e gera um aviso.
 */
export function loadConfig(env: Record<string, string | undefined> = process.env): LoadedConfig {
  const warnings: string[] = [];

  const read = (name: string, fallback: number, max = Number.MAX_SAFE_INTEGER): number => {
    const raw = env[name];
    if (raw === undefined || raw.trim() === "") {
      return fallback;
    }
    const value = Number(raw);
    if (!Number.isInteger(value) || value <= 0 || value > max) {
      warnings.push(`${name}="${raw}" não é um inteiro entre 1 e ${max}; usando o padrão ${fallback}.`);
      return fallback;
    }
    return value;
  };

  return {
    config: {
      port: read("PORT", DEFAULT_PORT, MAX_PORT),
      roomTtlMinutes: read("ROOM_TTL_MINUTES", DEFAULT_ROOM_TTL_MINUTES),
    },
    warnings,
  };
}
