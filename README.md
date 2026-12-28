<div align="center">

<img src="apps/web/src/app/icon.svg" alt="Logotipo do CodeRoom" width="88" height="88" />

# CodeRoom

**Sala privada com link para entrevista técnica ao vivo:** editor de código colaborativo sincronizado caractere a caractere, presença com cursores remotos e chat lateral.

[![Next.js](https://img.shields.io/badge/Next.js-15-000000?logo=next.js&logoColor=white)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![shadcn/ui](https://img.shields.io/badge/shadcn%2Fui-000000?logo=shadcnui&logoColor=white)](https://ui.shadcn.com/)
[![CodeMirror](https://img.shields.io/badge/CodeMirror-6-D0775F?logo=codemirror&logoColor=white)](https://codemirror.net/)
[![Yjs](https://img.shields.io/badge/Yjs-13-17A398)](https://yjs.dev/)
[![Node.js](https://img.shields.io/badge/Node.js-WebSocket-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Vitest](https://img.shields.io/badge/Vitest-5-6E9F18?logo=vitest&logoColor=white)](https://vitest.dev/)

**Demo:** _a publicar — servidor no Railway e web na Vercel, instruções na seção [Deploy](#deploy)_

<!-- 📸 TODO: rode o roteiro de teste manual, grave um GIF curto (10–15 s, duas janelas lado a lado digitando
juntas) e salve em docs/assets/demo.gif. Depois descomente abaixo.

![Demo do CodeRoom: duas janelas editando o mesmo documento em tempo real](docs/assets/demo.gif)

-->

</div>

## O que é

O CodeRoom é uma sala privada criada a partir de um link, feita para entrevista técnica: quem entrevista cria a sala, envia o link ao candidato e os dois editam o mesmo documento em tempo real, cada um vendo o cursor do outro, com um chat lateral. É um MVP **sem banco de dados, sem autenticação e sem execução de código** — as salas são efêmeras e vivem na memória do servidor; para guardar o código, cada um exporta do próprio navegador (baixar ou copiar). O que ele não faz está listado em [Limitações](#limitações-o-que-o-coderoom-não-faz).

```mermaid
flowchart LR
  subgraph Navegadores
    A["Entrevistador<br/>CodeMirror 6 + Yjs"]
    B["Candidato<br/>CodeMirror 6 + Yjs"]
  end
  subgraph Servidor["Servidor Node — um processo, uma porta"]
    Y["/sync/&lt;sala&gt;<br/>sync Yjs (CRDT + awareness)"]
    C["/chat?room=&lt;sala&gt;<br/>relay de chat (JSON)"]
    R["Registro de salas em memória<br/>máx. 4 participantes · TTL de 30 min"]
  end
  A <-->|"sync do documento + cursores"| Y
  B <-->|"sync do documento + cursores"| Y
  A <-->|"chat.join · chat.send · broadcast"| C
  B <-->|"chat.join · chat.send · broadcast"| C
  Y --- R
  C --- R
```

## Como rodar localmente

Requisitos: Node.js 22.12+ e npm.

```bash
npm install
npm run dev
```

- Web: <http://localhost:3000>
- Servidor: <http://localhost:4000/health>

O `npm run dev` da raiz compila o `packages/shared` e o servidor, e sobe três processos com `concurrently`: o `tsc --watch` e o servidor (com restart automático) e o Next.js. Configuração opcional (já vem com padrões):

```bash
cp apps/server/.env.example apps/server/.env       # PORT, ROOM_TTL_MINUTES
cp apps/web/.env.example apps/web/.env.local       # NEXT_PUBLIC_SERVER_URL, NEXT_PUBLIC_APP_URL
```

Outros scripts na raiz:

| Script | O que faz |
|---|---|
| `npm run build` | Build dos três workspaces, na ordem de dependência |
| `npm test` | Testes com Vitest: lógica do servidor e lógica pura do web |
| `npm run lint` | ESLint em todo o monorepo |
| `npm run typecheck` | `tsc --noEmit` em todo o monorepo, incluindo os testes |

### Estrutura

```
apps/web         Next.js 15 (App Router) + Tailwind v4 + shadcn/ui + CodeMirror 6 + Yjs
apps/server      Node + TypeScript + ws + y-websocket (sync) + relay de chat
packages/shared  Tipos das mensagens de chat, constantes e validadores — zero dependências
```

## Teste manual

1. `npm run dev` e abra <http://localhost:3000> em **dois navegadores** (ou uma janela normal e uma anônima).
2. No primeiro: **Criar sala**, escolha um nome e entre. Clique em **Copiar link de convidado**.
3. No segundo: abra o link, escolha outro nome e entre.
4. Digite em um dos editores: o texto aparece no outro **caractere a caractere**; o **cursor remoto** aparece com o nome de quem digita; a barra superior mostra os dois **avatares**.
5. Recolha o chat em uma das janelas e envie uma mensagem pela outra: o botão do chat ganha o **badge de não lidas**; ao abrir, a mensagem está lá.
6. Na barra do editor, troque a linguagem e clique em **Baixar código**: o arquivo vem com a extensão certa (ex.: `.ts` para TypeScript) e o conteúdo da sala. **Copiar tudo** leva o mesmo conteúdo para a área de transferência.
7. Abra mais abas na mesma sala: a quinta pessoa é recusada com "Sala cheia".
8. Feche todas as janelas: depois de `ROOM_TTL_MINUTES` (padrão 30) sem ninguém, a sala sai da memória do servidor.

> **Status da verificação:** este roteiro ainda não foi executado em navegador real. A colaboração foi verificada de outra forma — com o client real do `y-websocket` rodando em Node contra o servidor compilado (sync de texto e linguagem, presença, cursor, chat, limite de 4, TTL). Rode o roteiro acima antes de publicar o demo.

## Decisões técnicas

**CodeMirror 6 em vez de Monaco.** O ecossistema Yjs tem binding oficial para o CodeMirror (`y-codemirror.next`), em que cursor e seleção remotos são cidadãos de primeira classe — é o que faz a presença funcionar sem código extra. Monaco só tem binding comunitário e um bundle bem maior. A rota da sala carrega ~270 kB só nela; a landing não paga por isso.

**Protocolo y-websocket em vez de sync artesanal.** O cliente usa o `WebsocketProvider` padrão e o servidor usa os utilitários oficiais (`setupWSConnection`). Com isso ganhamos de graça o relay do CRDT, o relay de awareness, a reconexão com backoff e o ping/pong. Um protocolo próprio reimplantaria tudo isso sem ganho. O `y-websocket` está fixado em `^2.1.0` nos dois lados: a versão 3 não exporta mais os utilitários de servidor (em `npm view y-websocket@3 exports` só aparece o entry principal; a 2.1 também exporta `./bin/utils`).

**Sem banco de dados no MVP.** Salas, documentos e histórico de chat vivem em memória. O que precisa de persistência (histórico, replay) só entra na Fase 3, junto com o Postgres.

**Exportação client-side em vez de persistência no servidor.** Se a sala é efêmera, o código precisa ter para onde ir. "Baixar código" e "Copiar tudo" leem o `Y.Text` do documento no navegador, no momento do clique, e geram o arquivo com a extensão da linguagem selecionada (`.js`, `.ts`, `.py`, `.java`, `.sql`). Nada passa pelo servidor: sem storage, sem upload, sem mais uma superfície de ataque — e o conteúdo exportado é sempre o que está sincronizado naquele instante.

**Papéis por token, sem validação.** Quem cria a sala gera um token aleatório e guarda no `localStorage`; o link de host é `/room/<id>?host=TOKEN`. O servidor **não valida** esse token — o papel de host hoje é só visual. Está em [Limitações](#limitações-o-que-o-coderoom-não-faz).

**Lógica pura, wiring fino.** Limite de participantes, TTL, validação e rate limit são funções puras (`apps/server/src/rooms.ts`, `chat.ts`) que recebem o estado e o relógio por parâmetro. O código do `ws` só as chama. É isso que torna a regra de negócio testável sem sockets.

**Um nome por sala, um par por navegador.** O path do WebSocket de sync (`/sync/<código>`) é o nome da sala nos dois canais, e cada navegador usa o mesmo identificador de par no socket de sync e no de chat. Por isso o limite de 4 participantes e o TTL valem para a sala inteira: quatro navegadores, e não dois. O servidor também limita a quatro os sockets de um mesmo par e nunca devolve o identificador de ninguém — no chat, quem enviou cada mensagem chega só como a marca `own`.

**Sem `history()` do CodeMirror.** Em modo colaborativo o undo é do `Y.UndoManager` (via `yCollab`). O `basicSetup` traz o `history()` do editor, que conflitaria — por isso o conjunto de extensões é montado à mão.

## Limitações: o que o CodeRoom não faz

- **Salas efêmeras.** Tudo vive na memória de um único processo. Reiniciou o servidor, sumiu. Não há como recuperar uma sala, e a sala some `ROOM_TTL_MINUTES` depois que a última pessoa sai. A única cópia possível é a que cada pessoa exporta ("Baixar código" / "Copiar tudo") — e não há lembrete automático de exportar.
- **Não escala na horizontal.** Com mais de uma réplica, cada réplica teria as próprias salas. Rode com **1 réplica**.
- **Sem autenticação real.** Qualquer pessoa com o link entra. O token de host não é validado pelo servidor, e nome e cor são enviados pelo próprio cliente — dá para se passar por outro nome.
- **Cores podem coincidir.** A cor automática deriva do nome; num grupo pequeno, duas pessoas podem cair na mesma cor. Cada uma pode trocar no modal de entrada.
- **Sem histórico de sessão.** Não há gravação, replay nem notas. O chat guarda só as últimas 200 mensagens de cada sala, e só enquanto a sala existir.
- **Sem execução de código.**
- **Sem vídeo ou áudio.** A chamada acontece por fora; o CodeRoom é a sala compartilhada.
- **Máximo de 4 participantes por sala** (quatro navegadores; abas extras do mesmo navegador contam como participantes também).
- **Rate limit só no chat** (rajada de 5 mensagens, depois 1 por segundo por conexão). Os frames de sync do Yjs não têm rate limit nesta fase, e mensagens inválidas (rejeitadas na validação) não consomem cota.
- **O servidor aceita WebSocket de qualquer origem** (não há verificação de `Origin`).
- **Uma linguagem por sala.** A escolha do realce é compartilhada por todo mundo.

## Deploy

Web na **Vercel**, servidor no **Railway**. Suba o servidor primeiro para ter a URL dele. **Estas instruções ainda não foram executadas em um deploy real** — foram validadas só até o equivalente local (build limpo, `npm ci` e os scripts que o deploy chama).

### Servidor (Railway)

1. Novo serviço a partir do repositório, com **Root Directory = `apps/server`**.
2. O `apps/server/railway.json` já define o build (Nixpacks) e o start (`npm run start`), com healthcheck em `/health`. O `prebuild` do servidor compila o `packages/shared` sozinho.
3. Variáveis: `ROOM_TTL_MINUTES` (opcional, padrão 30). O `PORT` é injetado pelo Railway.
4. Mantenha **1 réplica** (ver limitações). Copie a URL pública do serviço.

Se o Nixpacks não resolver o workspace a partir de `apps/server`, a alternativa é usar a raiz do repositório como Root Directory e definir os comandos na interface: Build Command `npm run build -w @coderoom/server` e Start Command `npm run start -w @coderoom/server` (nesse caso o `railway.json` da pasta não é lido; configure o healthcheck em `/health` pela interface).

### Web (Vercel)

1. Importe o repositório. O Vercel detecta o workspace `apps/web`; confira se o **Root Directory** é `apps/web` e que "Include source files outside of the Root Directory" está ativado (o `packages/shared` fica fora dela). O `prebuild` da web compila o `packages/shared` antes do `next build`.
2. Variável de ambiente: `NEXT_PUBLIC_SERVER_URL` = URL do servidor no formato `wss://...up.railway.app`.
3. Opcional: `NEXT_PUBLIC_APP_URL` = URL pública da web, usada nos links de convite absolutos. Sem ela, usa a origem atual do navegador.

## Dependências

Só o que a stack pede. Cada dependência declarada corresponde a um item da stack:

| Item da stack | Pacotes |
|---|---|
| Next.js 15 + TypeScript | `next`, `react`, `react-dom`, `typescript`, `@types/*` |
| Tailwind CSS v4 | `tailwindcss`, `@tailwindcss/postcss`, `postcss` |
| shadcn/ui | `radix-ui`, `class-variance-authority`, `cn`, `lucide-react`, `shadcn` (CSS base), `tw-animate-css` |
| CodeMirror 6 | `@codemirror/state`, `@codemirror/view`, `@codemirror/language`, `@codemirror/commands`, `@codemirror/lang-javascript`, `@codemirror/lang-python`, `@codemirror/lang-java`, `@codemirror/lang-sql`, `@codemirror/theme-one-dark`, `y-codemirror.next` |
| Yjs | `yjs` (web), `y-protocols` (servidor), `y-websocket` |
| `nanoid` (web e servidor) | `nanoid` |
| Servidor Node | `ws` |
| Ferramentas | `vitest` (runner em `apps/server`; o web declara porque seus testes o importam), `eslint`, `eslint-config-next`, `@eslint/eslintrc`, `concurrently` (script `dev` da raiz) |

Nada de banco de dados, autenticação, execução de código, animação, WebRTC, vídeo ou áudio.

## Testes e CI

`npm test` roda 503 testes com Vitest: 493 de verificação e 10 que **documentam bugs conhecidos** via `it.fails` (veja [Bugs conhecidos](#bugs-conhecidos-documentados-por-teste)). O runner fica em `apps/server` e é o único do monorepo; ele também roda os testes da lógica pura do web, que moram ao lado do código em `apps/web/src/lib/__tests__`.

No servidor (`apps/server/src/__tests__`):

- `rooms.test.ts` — registro de salas, limite de participantes, teto de sockets por par, TTL.
- `chat.test.ts` — validação de autor e mensagem, histórico, token bucket do rate limit, fluxo de uma conexão, entrega com `own` sem expor o remetente.
- `config.test.ts` — leitura de `PORT` e `ROOM_TTL_MINUTES`.
- `shared.test.ts` — geração de id e o contrato compartilhado (código da sala, nomes de sala).
- `server.test.ts` — integração: sobe o servidor de verdade e fala com ele por WebSocket (broadcast, limite de 4, recusa por peer, requisição malformada, TTL liberando documento e histórico).

No web (`apps/web/src/lib/__tests__`):

- `chat-reducer.test.ts` — não lidas, dedupe, histórico que substitui a lista, bloqueio por rate limit.
- `doc.test.ts` — linguagem da sala e a semente inicial (idempotente, replicada pelo CRDT).
- `presence.test.ts`, `export.test.ts`, `client.test.ts` — cor automática, iniciais, extensão do arquivo exportado, ids e endereço do servidor.

O workflow `.github/workflows/ci.yml` roda lint, typecheck, testes e build em todo push e pull request.

### Bugs conhecidos, documentados por teste

O QA adversarial encontrou 10 falhas menores, todas documentadas com o padrão `it.fails` do Vitest: o teste declara o comportamento **correto** esperado e passa enquanto o bug existir — quando alguém consertar, o teste passa a falhar, lembrando de promover a verificação de documentação a teste de regressão. São elas:

- `sanitizeName` e a validação do servidor aceitam nomes feitos só de caracteres invisíveis (zero-width space, soft hyphen, word joiner).
- `initials` pode produzir um surrogate isolado para nome que começa com emoji; `sanitizeName` pode cortar um par surrogate ao meio ao respeitar o limite de caracteres.
- `NEXT_PUBLIC_SERVER_URL` vazia ou só de espaços não cai no padrão local.
- O badge de não lidas não zera em reconexão com histórico vazio; mensagens que chegaram durante a queda não contam como não lidas com o painel fechado.

Todas são cosméticas ou de robustez — nenhuma corrompe o documento sincronizado nem expõe dados. Conserto agendado para a Fase 1.1 do [Roadmap](#roadmap).

## Roadmap

- **Fase 1.1** — consertar os [bugs conhecidos](#bugs-conhecidos-documentados-por-teste) e virar os testes `it.fails` em verificações de regressão.
- **Fase 2** — execução de código via API pública do Piston, com saída em tempo real.
- **Fase 3** — notas privadas por papel + histórico/replay da sessão. É aqui que entra Postgres/Prisma.
- **Fase 4** — banco de questões por trilha (frontend, backend, dados).

## Licença

[MIT](LICENSE) © Lucas Sanchez Corsi
