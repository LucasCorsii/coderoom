"use client";

import { MessageSquare, Send, X } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { MAX_CHAT_MESSAGE_CHARS } from "@coderoom/shared";
import { Button } from "@/components/ui/button";
import type { ChatError, ChatHandle } from "@/hooks/use-chat";
import { initials } from "@/lib/presence";
import { cn } from "@/lib/utils";

/** Acima disto do fim da lista o autoscroll para (a pessoa está lendo algo anterior). */
const STICK_DISTANCE_PX = 80;
const TEXTAREA_MAX_HEIGHT_PX = 144;
/** A partir daqui o contador de caracteres aparece. */
const COUNTER_THRESHOLD = Math.floor(MAX_CHAT_MESSAGE_CHARS * 0.9);

const timeFormatter = new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit" });

interface ChatPanelProps {
  chat: ChatHandle;
  /** Par local, para reconhecer as próprias mensagens. */
  peerId: string;
  participantCount: number;
  open: boolean;
  onClose: () => void;
}

/**
 * Chat lateral. No desktop é uma coluna fixa que pode ser recolhida; no celular
 * vira uma tela cheia por cima do editor. Fica sempre montado (só escondido)
 * para preservar o rascunho e a posição da leitura.
 */
export function ChatPanel({ chat, peerId, participantCount, open, onClose }: ChatPanelProps) {
  const [draft, setDraft] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const stickToBottom = useRef(true);
  const lastSeenError = useRef<ChatError | null>(null);

  const canSend = chat.status === "online" && !chat.blocked && draft.trim() !== "";
  const lastMessageFromOthers = chat.messages.findLast((message) => message.peerId !== peerId) ?? null;

  // Mensagem recusada (vazia, longa demais, rate limit): devolve o texto ao campo.
  useEffect(() => {
    if (chat.error !== null && chat.error !== lastSeenError.current) {
      lastSeenError.current = chat.error;
      if (chat.error.draft !== null && draft === "") {
        setDraft(chat.error.draft);
      }
    }
  }, [chat.error, draft]);

  // O campo cresce com o texto, até um limite. Recalcula ao abrir o painel:
  // escondido (`display: none`) o `scrollHeight` é 0.
  useEffect(() => {
    const textarea = textareaRef.current;
    if (textarea === null) return;
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, TEXTAREA_MAX_HEIGHT_PX)}px`;
  }, [draft, open]);

  // Autoscroll: só desce se a pessoa já estava no fim da conversa.
  useEffect(() => {
    const container = scrollRef.current;
    if (open && container !== null && stickToBottom.current) {
      container.scrollTop = container.scrollHeight;
    }
  }, [chat.messages, open]);

  function handleScroll() {
    const container = scrollRef.current;
    if (container === null) return;
    const distanceToBottom = container.scrollHeight - container.scrollTop - container.clientHeight;
    stickToBottom.current = distanceToBottom < STICK_DISTANCE_PX;
  }

  function submit() {
    const text = draft.trim();
    if (text === "" || !chat.send(text)) return;
    setDraft("");
    stickToBottom.current = true;
    textareaRef.current?.focus();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  }

  return (
    <aside
      id="chat-panel"
      aria-label="Chat da sala"
      className={cn(
        "flex-col bg-card",
        open ? "fixed inset-0 z-40 flex md:static md:z-auto md:w-80 md:shrink-0 md:border-l" : "hidden",
      )}
    >
      <header className="flex h-12 shrink-0 items-center gap-2 border-b px-3">
        <MessageSquare className="size-4 text-muted-foreground" aria-hidden="true" />
        <h2 className="text-sm font-semibold">Chat</h2>
        <span className="text-xs text-muted-foreground">
          {participantCount} {participantCount === 1 ? "participante" : "participantes"}
        </span>
        <Button variant="ghost" size="icon-sm" className="ml-auto" onClick={onClose} aria-label="Recolher chat">
          <X />
        </Button>
      </header>

      {chat.status === "offline" && (
        <p role="status" className="shrink-0 border-b bg-destructive/10 px-3 py-1.5 text-xs text-destructive">
          Chat desconectado. Não é possível enviar mensagens agora.
        </p>
      )}

      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3"
        aria-label="Mensagens"
      >
        {chat.messages.length === 0 ? (
          <p className="px-1 py-8 text-center text-sm text-muted-foreground">
            Nenhuma mensagem ainda. Comece com um &ldquo;olá&rdquo;.
          </p>
        ) : (
          <ol className="flex flex-col gap-2">
            {chat.messages.map((message) => {
              const own = message.peerId === peerId;
              return (
                <li key={message.id} className={cn("flex gap-2", own && "justify-end")}>
                  {!own && (
                    <span
                      aria-hidden="true"
                      style={{ backgroundColor: message.author.color }}
                      className="mt-1 flex size-6 shrink-0 items-center justify-center rounded-full text-[0.65rem] font-semibold text-black/80"
                    >
                      {initials(message.author.name)}
                    </span>
                  )}
                  <div
                    className={cn(
                      "max-w-[85%] rounded-lg px-3 py-2 text-sm",
                      own ? "bg-primary text-primary-foreground" : "bg-muted",
                    )}
                  >
                    {!own && (
                      <span className="mb-0.5 block text-xs font-medium" style={{ color: message.author.color }}>
                        {message.author.name}
                      </span>
                    )}
                    <p className="break-words whitespace-pre-wrap">{message.text}</p>
                    <time
                      dateTime={new Date(message.sentAt).toISOString()}
                      className={cn(
                        "mt-0.5 block text-[0.7rem] tabular-nums",
                        own ? "text-primary-foreground/70" : "text-muted-foreground",
                      )}
                    >
                      {timeFormatter.format(message.sentAt)}
                    </time>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </div>

      {/* Avisa leitores de tela sobre a última mensagem recebida sem reler a lista inteira. */}
      <p role="status" aria-live="polite" className="sr-only">
        {lastMessageFromOthers !== null &&
          `Mensagem de ${lastMessageFromOthers.author.name}: ${lastMessageFromOthers.text}`}
      </p>

      {chat.error !== null && (
        <p role="alert" className="shrink-0 border-t bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {chat.error.message}
        </p>
      )}

      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
        className="flex shrink-0 items-end gap-2 border-t p-2"
      >
        <div className="min-w-0 flex-1">
          <label htmlFor="chat-message" className="sr-only">
            Mensagem
          </label>
          <textarea
            ref={textareaRef}
            id="chat-message"
            value={draft}
            rows={1}
            maxLength={MAX_CHAT_MESSAGE_CHARS}
            placeholder={
              chat.status === "online" ? "Mensagem (Enter envia, Shift+Enter quebra linha)" : "Sem conexão…"
            }
            disabled={chat.status !== "online"}
            onChange={(event) => {
              setDraft(event.target.value);
              chat.dismissError();
            }}
            onKeyDown={handleKeyDown}
            className="block max-h-36 w-full resize-none rounded-lg border border-input bg-input/30 px-2.5 py-1.5 text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
          />
          {draft.length >= COUNTER_THRESHOLD && (
            <p
              className={cn(
                "mt-1 text-right text-[0.7rem] tabular-nums",
                draft.length >= MAX_CHAT_MESSAGE_CHARS ? "text-destructive" : "text-muted-foreground",
              )}
            >
              {draft.length}/{MAX_CHAT_MESSAGE_CHARS}
            </p>
          )}
        </div>
        <Button
          type="submit"
          size="icon"
          disabled={!canSend}
          aria-label="Enviar mensagem"
          title={chat.blocked ? "Muitas mensagens em sequência — aguarde um instante" : "Enviar (Enter)"}
        >
          <Send />
        </Button>
      </form>
    </aside>
  );
}
