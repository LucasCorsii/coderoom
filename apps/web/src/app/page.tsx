import { CodeXml, Download, MessageSquare, Radio, Users } from "lucide-react";
import type { ReactNode } from "react";
import { Logo } from "@/components/logo";
import { HomeActions } from "@/components/home/home-actions";
import { MAX_PARTICIPANTS_PER_ROOM } from "@coderoom/shared";

const STEPS: Array<{ title: string; text: string }> = [
  {
    title: "Crie a sala",
    text: "Um clique gera o link da sala e o link de host. Nada de cadastro: a sala vive no servidor, em memória.",
  },
  {
    title: "Envie o link",
    text: "O candidato entra pelo link de convidado, escolhe o nome e já aparece na sala, com cor própria.",
  },
  {
    title: "Codem juntos",
    text: "O editor sincroniza cada tecla. Cada pessoa vê o cursor das outras, com nome, e conversa pelo chat lateral.",
  },
];

const FEATURES: Array<{ icon: ReactNode; title: string; text: string }> = [
  {
    icon: <CodeXml className="size-5" />,
    title: "Editor sincronizado caractere a caractere",
    text: "CodeMirror 6 ligado a um documento Yjs (CRDT): não há conflito de escrita nem versão vencedora — as edições se combinam.",
  },
  {
    icon: <Users className="size-5" />,
    title: "Presença real",
    text: "Cursores remotos com nome e cor dentro do editor, e uma barra de avatares mostrando quem está online agora.",
  },
  {
    icon: <MessageSquare className="size-5" />,
    title: "Chat lateral",
    text: "Histórico para quem chega depois, aviso de mensagens não lidas quando recolhido e limite de envio contra spam.",
  },
  {
    icon: <Download className="size-5" />,
    title: "Exportação local",
    text: "A sala é efêmera, então o código sai por você: baixe num arquivo com a extensão da linguagem ou copie tudo. O servidor não guarda nada.",
  },
  {
    icon: <Radio className="size-5" />,
    title: "Cinco linguagens",
    text: "Realce de sintaxe para JavaScript, TypeScript, Python, Java e SQL — a escolha vale para toda a sala.",
  },
];

const LIMITS: string[] = [
  "Salas efêmeras: o conteúdo some cerca de 30 minutos depois que a última pessoa sai. Baixe ou copie o código antes de sair — não há como recuperar.",
  "Sem login e sem autenticação: qualquer pessoa com o link entra na sala. O papel de host é só visual nesta fase.",
  "Sem execução de código, sem gravação e sem histórico da sessão.",
  `Máximo de ${MAX_PARTICIPANTS_PER_ROOM} participantes por sala.`,
];

export default function HomePage() {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between px-6 py-5">
        <span className="flex items-center gap-2 font-semibold tracking-tight">
          <Logo className="size-6 text-primary" />
          CodeRoom
        </span>
        <span className="text-sm text-muted-foreground">MVP open source · MIT</span>
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-16 px-6 pt-8 pb-24">
        <section className="grid gap-10 lg:grid-cols-[1.15fr_1fr] lg:items-center">
          <div className="flex flex-col gap-5">
            <h1 className="text-4xl leading-tight font-semibold tracking-tight text-balance sm:text-5xl">
              Entrevista técnica ao vivo, em um link.
            </h1>
            <p className="max-w-xl text-lg leading-relaxed text-muted-foreground">
              Editor de código compartilhado, presença e chat em uma sala privada. Você cria, envia o link ao candidato
              e codem juntos em tempo real.
            </p>
          </div>
          <HomeActions />
        </section>

        <section aria-labelledby="como-funciona" className="flex flex-col gap-6">
          <h2 id="como-funciona" className="text-2xl font-semibold tracking-tight">
            Como funciona
          </h2>
          <ol className="grid gap-4 sm:grid-cols-3">
            {STEPS.map((step, index) => (
              <li key={step.title} className="flex flex-col gap-2 rounded-xl border bg-card p-5">
                <span className="font-mono text-sm text-primary" aria-hidden="true">
                  {String(index + 1).padStart(2, "0")}
                </span>
                <h3 className="font-medium">{step.title}</h3>
                <p className="text-sm leading-relaxed text-muted-foreground">{step.text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="recursos" className="flex flex-col gap-6">
          <h2 id="recursos" className="text-2xl font-semibold tracking-tight">
            O que tem na sala
          </h2>
          <ul className="grid gap-4 sm:grid-cols-2">
            {FEATURES.map((feature) => (
              <li key={feature.title} className="flex flex-col gap-2 rounded-xl border bg-card p-5">
                <span className="flex items-center gap-2 font-medium">
                  <span className="text-primary" aria-hidden="true">
                    {feature.icon}
                  </span>
                  {feature.title}
                </span>
                <p className="text-sm leading-relaxed text-muted-foreground">{feature.text}</p>
              </li>
            ))}
          </ul>
        </section>

        <section
          id="limites"
          aria-labelledby="limites-titulo"
          className="flex flex-col gap-4 rounded-xl border border-dashed p-5 sm:p-6"
        >
          <h2 id="limites-titulo" className="text-xl font-semibold tracking-tight">
            O que o CodeRoom ainda não é
          </h2>
          <ul className="grid gap-2 text-sm leading-relaxed text-muted-foreground sm:grid-cols-2">
            {LIMITS.map((limit) => (
              <li key={limit} className="flex gap-2">
                <span className="mt-2 size-1.5 shrink-0 rounded-full bg-muted-foreground" aria-hidden="true" />
                {limit}
              </li>
            ))}
          </ul>
          <p className="text-sm text-muted-foreground">
            Estes limites são deliberados: este MVP prova a parte difícil (estado compartilhado entre pessoas ao vivo).
            Execução de código e histórico estão no roteiro.
          </p>
        </section>
      </main>

      <footer className="border-t">
        <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-2 px-6 py-5 text-sm text-muted-foreground">
          <span>CodeRoom · MIT License · Lucas Sanchez Corsi</span>
          <span>Next.js 15 · CodeMirror 6 · Yjs · Node + WebSocket</span>
        </div>
      </footer>
    </div>
  );
}
