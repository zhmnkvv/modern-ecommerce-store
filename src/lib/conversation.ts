import { MAX_CONTEXT_MESSAGES, type ChatMessage, type ConsultantError, type ConsultantReply } from "./consultant";
import { draftReducer, type AcceptedOrder, type DraftEvent, type DraftState } from "./order";

/*
 * Разговор с консультантом. Живёт только в памяти открытой страницы: на экране
 * видна вся переписка, а модели уходит её конец (см. contextFor).
 */

export type Answer = Partial<ConsultantReply> & Partial<ConsultantError>;

export interface Turn extends Answer {
  id: number;
  question: string;
  /** Состояние карточки черновика под этим ответом. */
  draftState: DraftState;
}

export interface Conversation {
  turns: Turn[];
  /** Заказы, принятые до «Нового разговора»: их номера остаются на виду. */
  accepted: AcceptedOrder[];
}

export type ConversationEvent =
  | { type: "ask"; id: number; question: string }
  | { type: "reply"; id: number; reply: Answer }
  | { type: "draft"; id: number; event: DraftEvent }
  | { type: "reset" };

export const emptyConversation: Conversation = { turns: [], accepted: [] };

const isAnswered = (t: Turn) => Boolean(t.answer || t.error);

export const isAwaitingReply = (c: Conversation) => c.turns.some((t) => !isAnswered(t));

/** Пока сервер отвечает или подтверждает заказ, разговор сбрасывать нельзя. */
export const isBusy = (c: Conversation) =>
  isAwaitingReply(c) || c.turns.some((t) => t.draftState.status === "sending");

/** Подтвердить можно только последний черновик: предыдущие он заменил. */
export const lastDraftTurn = (c: Conversation) => c.turns.filter((t) => t.draft).at(-1);

export function conversationReducer(state: Conversation, event: ConversationEvent): Conversation {
  const update = (id: number, change: (t: Turn) => Turn): Conversation => ({
    ...state,
    turns: state.turns.map((t) => (t.id === id ? change(t) : t)),
  });

  switch (event.type) {
    case "ask":
      if (isAwaitingReply(state)) return state;
      return {
        ...state,
        turns: [...state.turns, { id: event.id, question: event.question, draftState: { status: "draft" } }],
      };
    case "reply":
      return update(event.id, (t) => ({ ...t, ...event.reply }));
    case "draft":
      return update(event.id, (t) => ({ ...t, draftState: draftReducer(t.draftState, event.event) }));
    case "reset": {
      if (isBusy(state)) return state;
      const orders = state.turns.flatMap((t) => (t.draftState.status === "accepted" ? [t.draftState.order] : []));
      return { turns: [], accepted: [...state.accepted, ...orders] };
    }
  }
}

/**
 * История для следующего вопроса. Вместе с самим вопросом модель получает
 * не больше MAX_CONTEXT_MESSAGES сообщений; сама переписка не укорачивается.
 */
export function contextFor(state: Conversation): ChatMessage[] {
  const open = lastDraftTurn(state);
  return state.turns
    .filter((t) => t.answer)
    .flatMap((t): ChatMessage[] => {
      const active = t === open && (t.draftState.status === "draft" || t.draftState.status === "failed");
      return [
        { role: "user", content: t.question },
        {
          role: "assistant",
          content: t.answer!,
          // Только товары и количество неподтверждённого черновика, без цен.
          ...(active ? { draft: t.draft!.lines.map(({ name, quantity }) => ({ name, quantity })) } : {}),
        },
      ];
    })
    .slice(-(MAX_CONTEXT_MESSAGES - 1));
}
