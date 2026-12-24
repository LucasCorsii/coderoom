import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  applicationName: "CodeRoom",
  title: {
    default: "CodeRoom — sala de entrevista técnica ao vivo",
    template: "%s · CodeRoom",
  },
  description:
    "Sala privada com link para entrevista técnica: editor de código colaborativo em tempo real, presença com cursores e chat lateral. Sem banco, sem login.",
  keywords: [
    "entrevista técnica",
    "editor colaborativo",
    "CRDT",
    "Yjs",
    "CodeMirror",
    "tempo real",
    "WebSocket",
  ],
};

export const viewport: Viewport = {
  themeColor: "#12141a",
  colorScheme: "dark",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR" className="dark">
      <body className="bg-background font-sans text-foreground antialiased">{children}</body>
    </html>
  );
}
