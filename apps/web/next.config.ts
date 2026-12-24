import type { NextConfig } from "next";
import path from "node:path";

const nextConfig: NextConfig = {
  // Monorepo: as dependências ficam na raiz (node_modules hoisted), então o
  // tracing precisa enxergar além de apps/web.
  outputFileTracingRoot: path.join(__dirname, "../../"),
  // O lint roda uma única vez, na raiz do monorepo (`npm run lint`), cobrindo todos os workspaces.
  eslint: {
    ignoreDuringBuilds: true,
  },
};

export default nextConfig;
