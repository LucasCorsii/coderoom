import { createCodeRoomServer } from "./app.js";
import { loadConfig } from "./config.js";

function main(): void {
  const { config, warnings } = loadConfig();
  for (const warning of warnings) {
    console.warn(`[coderoom] ${warning}`);
  }

  const server = createCodeRoomServer(config);

  server.http.on("error", (error) => {
    console.error("[coderoom] erro no servidor HTTP:", error);
    process.exit(1);
  });

  server.http.listen(config.port, () => {
    console.log(
      `[coderoom] servidor ouvindo na porta ${config.port} ` +
        `(sala vazia expira em ${config.roomTtlMinutes} min)`,
    );
  });

  const shutdown = (signal: string) => {
    console.log(`[coderoom] ${signal} recebido; encerrando.`);
    server.close().then(
      () => process.exit(0),
      (error: unknown) => {
        console.error("[coderoom] erro ao encerrar:", error);
        process.exit(1);
      },
    );
  };
  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));
}

main();
