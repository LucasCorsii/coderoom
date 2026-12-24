import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { FlatCompat } from "@eslint/eslintrc";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

// Config única na raiz do monorepo: cobre apps/web, apps/server e packages/shared.
// O `npm run lint` da raiz é a fonte da verdade (o `next build` não roda lint).
const eslintConfig = [
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  {
    rules: {
      // Sem diretório `pages/` (App Router apenas); a regra só emite ruído no console.
      "@next/next/no-html-link-for-pages": "off",
    },
  },
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/.next/**",
      "**/out/**",
      "**/coverage/**",
      "**/next-env.d.ts",
    ],
  },
];

export default eslintConfig;
