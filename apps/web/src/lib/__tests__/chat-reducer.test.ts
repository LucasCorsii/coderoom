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
