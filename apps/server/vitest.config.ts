import { defineConfig } from "vitest/config";

// Vitest é o único runner do monorepo (spec: "Vitest (server)"). Daqui ele roda
// os testes do servidor e também os da lógica pura do web, que moram ao lado do
// código, em apps/web/src — cada workspace continua typecheckando o seu.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/__tests__/**/*.test.ts", "../web/src/**/__tests__/**/*.test.ts"],
  },
});
