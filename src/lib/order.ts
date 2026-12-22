/** Черновик заказа: договор панели и сервера и состояния карточки. */

/** Сколько штук одного товара можно заказать через консультанта. */
export const MAX_ORDER_QUANTITY = 20;

export interface OrderItem {
  name: string;
  quantity: number;
}

export interface OrderTotals {
  lines: { name: string; price: number; quantity: number; line_total: number }[];
  goods_total: number;
  delivery: number;
  total: number;
}

export interface OrderDraft extends OrderTotals {
  id: string;
}

export interface AcceptedOrder extends OrderTotals {
  status: "accepted";
  message: string;
  order_number: string;
}

/** Что отправляется на подтверждение: только товары и количество, без цен. */
export function confirmationBody(draft: OrderDraft): { draft_id: string; items: OrderItem[] } {
  return { draft_id: draft.id, items: draft.lines.map(({ name, quantity }) => ({ name, quantity })) };
}

export type DraftState =
  | { status: "draft" }
  | { status: "sending" }
  /** retryable — сервер не отклонил заказ, а не ответил: можно нажать ещё раз. */
  | { status: "failed"; error: string; retryable: boolean }
  | { status: "accepted"; order: AcceptedOrder }
  | { status: "cancelled" };

export type DraftEvent =
  | { type: "confirm" }
  | { type: "cancel" }
  | { type: "accepted"; order: AcceptedOrder }
  | { type: "failed"; error: string; retryable: boolean };

export const canConfirm = (s: DraftState) => s.status === "draft" || (s.status === "failed" && s.retryable);
export const canCancel = (s: DraftState) => s.status === "draft" || s.status === "failed";

/** «Принят» достижимо только из «отправляется» — то есть после ответа сервера. */
export function draftReducer(state: DraftState, event: DraftEvent): DraftState {
  switch (event.type) {
    case "confirm":
      return canConfirm(state) ? { status: "sending" } : state;
    case "cancel":
      return canCancel(state) ? { status: "cancelled" } : state;
    case "accepted":
      return state.status === "sending" ? { status: "accepted", order: event.order } : state;
    case "failed":
      return state.status === "sending" ? { status: "failed", error: event.error, retryable: event.retryable } : state;
  }
}
