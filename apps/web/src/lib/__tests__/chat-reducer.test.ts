import { describe, expect, it } from "vitest";
import type { ChatDelivery } from "@coderoom/shared";
import { chatReducer, INITIAL_CHAT_STATE, type ChatAction, type ChatState } from "../chat-reducer";

const delivery = (id: string, own = false): ChatDelivery => ({
  own,
  message: {
    id,
    roomId: "abcdefghj2",
    author: { name: "Ana", color: "#f87171" },
    text: `texto ${id}`,
    sentAt: 1_000,
  },
});

const run = (state: ChatState, ...actions: ChatAction[]): ChatState =>
  actions.reduce(chatReducer, state);

const withPanel = (open: boolean): ChatState => chatReducer(INITIAL_CHAT_STATE, { type: "open", open });

describe("chatReducer", () => {
  it("começa conectando, sem mensagens e com o painel fechado", () => {
    expect(INITIAL_CHAT_STATE).toEqual({
      status: "connecting",
      messages: [],
      unread: 0,
      ttlMinutes: null,
      error: null,
      blocked: false,
      open: false,
    });
  });

  it("mensagem com o painel fechado vira não lida", () => {
    const state = run(withPanel(false), { type: "message", delivery: delivery("a") });

    expect(state.unread).toBe(1);
    expect(state.messages).toHaveLength(1);
  });

  it("mensagem com o painel aberto não conta como não lida", () => {
    const state = run(withPanel(true), { type: "message", delivery: delivery("a") });

    expect(state.unread).toBe(0);
    expect(state.messages).toHaveLength(1);
  });

  it("o eco de uma mensagem própria não conta como não lida, mesmo com o painel fechado", () => {
    const state = run(withPanel(false), { type: "message", delivery: delivery("a", true) });

    expect(state.messages).toHaveLength(1);
    expect(state.unread).toBe(0);
  });

  it("acumula não lidas e zera ao abrir o painel", () => {
    const state = run(
      withPanel(false),
      { type: "message", delivery: delivery("a") },
      { type: "message", delivery: delivery("b") },
      { type: "message", delivery: delivery("c") },
      { type: "open", open: true },
    );

    expect(state.unread).toBe(0);
    expect(state.messages).toHaveLength(3);
  });

  it("fechar o painel não apaga o que já foi visto nem as não lidas", () => {
    const state = run(
      withPanel(false),
      { type: "message", delivery: delivery("a") },
      { type: "open", open: false },
    );

    expect(state.unread).toBe(1);
  });

  it("mensagem com id repetido não entra duas vezes", () => {
    const state = run(
      withPanel(true),
      { type: "message", delivery: delivery("a") },
      { type: "message", delivery: delivery("a") },
    );

    expect(state.messages).toHaveLength(1);
    expect(state.unread).toBe(0);
  });

  it("guarda as mensagens na ordem de chegada", () => {
    const state = run(
      withPanel(true),
      { type: "message", delivery: delivery("a") },
      { type: "message", delivery: delivery("b") },
      { type: "message", delivery: delivery("c") },
    );

    expect(state.messages.map((item) => item.message.id)).toEqual(["a", "b", "c"]);
  });

  it("histórico substitui a lista local e traz o TTL", () => {
    const state = run(
      withPanel(true),
      { type: "message", delivery: delivery("local") },
      { type: "history", messages: [delivery("servidor-1"), delivery("servidor-2")], ttlMinutes: 5 },
    );

    expect(state.messages.map((item) => item.message.id)).toEqual(["servidor-1", "servidor-2"]);
    expect(state.ttlMinutes).toBe(5);
  });

  it("status repetido devolve o mesmo estado (evita render sem mudança)", () => {
    const state = run(withPanel(true), { type: "status", status: "online" });

    expect(chatReducer(state, { type: "status", status: "online" })).toBe(state);
    expect(chatReducer(state, { type: "status", status: "offline" })).not.toBe(state);
  });

  it("erro de rate limit bloqueia o envio até destravar", () => {
    const error = { code: "rate_limited" as const, message: "Calma", draft: null };
    const bloqueado = run(withPanel(true), { type: "error", error, blocked: true });

    expect(bloqueado.blocked).toBe(true);
    expect(bloqueado.error).toEqual(error);

    const destravado = run(bloqueado, { type: "unblock" });
    expect(destravado.blocked).toBe(false);
    // A mensagem de erro continua até ser dispensada.
    expect(destravado.error).toEqual(error);
  });

  it("outros erros não bloqueiam o envio", () => {
    const state = run(
      withPanel(true),
      { type: "error", error: { code: "message_too_long", message: "Grande demais", draft: "texto" }, blocked: false },
    );

    expect(state.blocked).toBe(false);
    expect(state.error?.draft).toBe("texto");
  });

  it("dispensar erro sem erro anterior não gera novo estado", () => {
    const state = withPanel(true);

    expect(chatReducer(state, { type: "dismiss-error" })).toBe(state);
  });
});

/* ═══════════════════════ QA adversarial (a partir daqui) ═══════════════════════ */

describe("QA · sequências que o hook real produz", () => {
  const closed = () => withPanel(false);
  const rateLimited = { type: "error", error: { code: "rate_limited", message: "Calma", draft: null }, blocked: true } as const;

  // QA: bug — `history` substitui as mensagens mas não recalcula `unread`: com histórico vazio
  // (sala expirou durante a queda) o badge fica com N não lidas e nenhuma mensagem, até o painel abrir.
  it.fails("reconexão com histórico vazio zera as não lidas (senão o badge fica preso sem mensagem)", () => {
    const state = run(closed(), { type: "message", delivery: delivery("a") }, { type: "message", delivery: delivery("b") }, {
      type: "history",
      messages: [],
      ttlMinutes: 30,
    });
    expect(state.unread).toBe(0);
    expect(state.messages).toEqual([]);
  });

  // QA: bug — mensagens que chegaram enquanto o painel estava recolhido e o socket caído só chegam pelo
  // `history`; o reducer não as conta como não lidas (badge não acusa o que veio durante a queda).
  it.fails("mensagens que chegaram durante a queda (só via histórico) contam como não lidas com o painel fechado", () => {
    const state = run(closed(), { type: "message", delivery: delivery("a") }, {
      type: "history",
      messages: [delivery("a"), delivery("b"), delivery("c")],
      ttlMinutes: 30,
    });
    expect(state.unread).toBe(2);
  });

  it("reconexão com o mesmo histórico mantém as não lidas (ainda não foram vistas)", () => {
    const state = run(closed(), { type: "message", delivery: delivery("a") }, {
      type: "history",
      messages: [delivery("a")],
      ttlMinutes: 30,
    });
    expect(state.unread).toBe(1);
    expect(state.messages).toHaveLength(1);
  });

  it("reconexão com o painel aberto não inventa não lidas", () => {
    const state = run(withPanel(true), { type: "message", delivery: delivery("a") }, {
      type: "history",
      messages: [delivery("a"), delivery("b")],
      ttlMinutes: 30,
    });
    expect(state.unread).toBe(0);
  });

  it("o TTL do histórico sobrescreve o anterior a cada reconexão", () => {
    const state = run(withPanel(true), { type: "history", messages: [], ttlMinutes: 30 }, { type: "history", messages: [], ttlMinutes: 5 });
    expect(state.ttlMinutes).toBe(5);
  });

  it("ciclo de rate limit: bloqueia → destrava → bloqueia de novo → destrava", () => {
    const first = run(withPanel(true), rateLimited);
    expect(first.blocked).toBe(true);
    const unbanned = run(first, { type: "unblock" });
    expect(unbanned.blocked).toBe(false);
    // Dispensar o erro não destrava: são coisas diferentes.
    const dismissed = run(first, { type: "dismiss-error" });
    expect(dismissed.blocked).toBe(true);
    expect(dismissed.error).toBeNull();
    const second = run(unbanned, rateLimited);
    expect(second.blocked).toBe(true);
    expect(run(second, { type: "unblock" }).blocked).toBe(false);
  });

  it("erro não-bloqueante após um bloqueio desbloqueia o envio (caracteriza; na prática o hook não envia enquanto bloqueado)", () => {
    const blocked = run(withPanel(true), rateLimited);
    const afterOtherError = run(blocked, { type: "error", error: { code: "message_too_long", message: "Grande", draft: "x" }, blocked: false });
    expect(afterOtherError.blocked).toBe(false);
  });

  it("status indo e voltando não mexe em mensagens, não lidas, erro nem bloqueio", () => {
    const base = run(closed(), { type: "message", delivery: delivery("a") }, rateLimited);
    const state = run(base, { type: "status", status: "offline" }, { type: "status", status: "connecting" }, { type: "status", status: "online" }, { type: "status", status: "full" });
    expect(state.messages).toEqual(base.messages);
    expect(state.unread).toBe(1);
    expect(state.blocked).toBe(true);
    expect(state.error).toEqual(base.error);
    expect(state.status).toBe("full");
  });

  it("abrir e fechar alternando: só abrir zera; fechar preserva", () => {
    const state = run(
      closed(),
      { type: "message", delivery: delivery("a") },
      { type: "open", open: true },
      { type: "open", open: false },
      { type: "message", delivery: delivery("b") },
      { type: "message", delivery: delivery("c") },
      { type: "open", open: true },
      { type: "open", open: false },
    );
    expect(state.messages.map((m) => m.message.id)).toEqual(["a", "b", "c"]);
    expect(state.unread).toBe(0);
  });

  it("dedupe por id ignora a marca own e o conteúdo: um id repetido com outro own não entra", () => {
    const state = run(withPanel(true), { type: "message", delivery: delivery("x", false) }, { type: "message", delivery: delivery("x", true) });
    expect(state.messages).toHaveLength(1);
    expect(state.messages[0]?.own).toBe(false);
  });

  it("após `history` com lista nova, um eco atrasado de mensagem antiga (id que não está mais) entra como novo", () => {
    // Caracteriza: o dedupe é por id presente na lista atual; um frame `message` de antes da reconexão
    // que chegue depois do `history` é aceito (pode duplicar na tela o que já saiu do histórico).
    const state = run(withPanel(true), { type: "message", delivery: delivery("antiga") }, { type: "history", messages: [], ttlMinutes: 30 }, { type: "message", delivery: delivery("antiga") });
    expect(state.messages.map((m) => m.message.id)).toEqual(["antiga"]);
  });

  it("payload fora do contrato lança dentro do reducer (caracteriza: o hook não valida o que chega do servidor)", () => {
    // Com a lista vazia o `some` nem avalia o callback: o payload nulo entra na lista sem erro…
    const poisoned = chatReducer(withPanel(true), { type: "message", delivery: null as unknown as ChatDelivery });
    expect(poisoned.messages).toEqual([null]);
    // …e a próxima mensagem legítima explode ao deduplicar. No React, isso derruba a tela.
    expect(() => chatReducer(poisoned, { type: "message", delivery: delivery("a") })).toThrow(TypeError);
    // Com uma mensagem já na lista, um `delivery` sem `message` lança na hora.
    const withOne = run(withPanel(true), { type: "message", delivery: delivery("a") });
    expect(() => chatReducer(withOne, { type: "message", delivery: { message: null } as unknown as ChatDelivery })).toThrow(TypeError);
  });
});
