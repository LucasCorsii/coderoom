/**
 * O pacote `y-websocket` não publica tipos para os utilitários de servidor
 * (`y-websocket/bin/utils`). Esta declaração descreve a parte que usamos.
 */
declare module "y-websocket/bin/utils" {
  import type { IncomingMessage } from "node:http";
  import type { Awareness } from "y-protocols/awareness";
  import type { WebSocket } from "ws";

  /** Y.Doc compartilhado entre as conexões de uma sala (a classe `WSSharedDoc` do y-websocket). */
  export interface SharedDoc {
    readonly name: string;
    readonly conns: Map<WebSocket, Set<number>>;
    readonly awareness: Awareness;
    /** Síncrono, como o `Y.Doc.destroy()`. */
    destroy(): void;
  }

  /** Documentos vivos no processo, indexados pelo nome da sala (o path do WebSocket). */
  export const docs: Map<string, SharedDoc>;

  /**
   * Registra a conexão no documento `docName` e cuida do protocolo y-websocket
   * (sync + awareness) e do ping/pong da conexão.
   */
  export function setupWSConnection(
    conn: WebSocket,
    req: IncomingMessage,
    options?: { docName?: string; gc?: boolean },
  ): void;
}
