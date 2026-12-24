import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "CodeRoom",
  description:
    "Sala privada com link para entrevista técnica: editor de código colaborativo em tempo real, presença e chat.",
};

export const viewport: Viewport = {
  themeColor: "#14161b",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR" className="dark">
      <body className="bg-background font-sans text-foreground">{children}</body>
    </html>
  );
}
