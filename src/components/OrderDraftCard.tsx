import { useReducer, useRef } from "react";
import { formatPrice } from "../lib/format";
import {
  canCancel,
  canConfirm,
  confirmationBody,
  draftReducer,
  type AcceptedOrder,
  type DraftEvent,
  type OrderDraft,
  type OrderTotals,
} from "../lib/order";
import { CheckIcon } from "./Icons";

const REQUEST_TIMEOUT = 20_000;

/** Отдельный запрос к серверу: только товары и количество, цены сервер берёт сам. */
async function confirmOrder(draft: OrderDraft): Promise<DraftEvent> {
  try {
    const res = await fetch("/api/orders/confirm", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(confirmationBody(draft)),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT),
    });
    const data = (await res.json()) as AcceptedOrder | { error: string };
    if (res.ok && "order_number" in data) return { type: "accepted", order: data };
    const error = "error" in data ? data.error : "Сервер не подтвердил заказ";
    return { type: "failed", error, retryable: res.status === 429 || res.status >= 500 };
  } catch {
    // Повтор безопасен: у того же черновика будет тот же номер заказа.
    return { type: "failed", error: "Сервер не ответил. Нажмите «Подтвердить» ещё раз: второй заказ не создастся", retryable: true };
  }
}

export function OrderLines({ order }: { order: OrderTotals }) {
  return (
    <dl className="order-lines tabular">
      {order.lines.map((l) => (
        <div key={l.name}>
          <dt>
            {l.name}
            <span className="muted">
              {formatPrice(l.price)} × {l.quantity}
            </span>
          </dt>
          <dd>{formatPrice(l.line_total)}</dd>
        </div>
      ))}
      <div className="order-subtotal">
        <dt>Товары</dt>
        <dd>{formatPrice(order.goods_total)}</dd>
      </div>
      <div>
        <dt>Доставка</dt>
        <dd>{order.delivery === 0 ? "Бесплатно" : formatPrice(order.delivery)}</dd>
      </div>
      <div className="order-total">
        <dt>Итого</dt>
        <dd>{formatPrice(order.total)}</dd>
      </div>
    </dl>
  );
}

interface OrderDraftCardProps {
  draft: OrderDraft;
  /** Консультант уже подготовил следующий черновик: этот подтверждать нельзя. */
  replaced: boolean;
  onBackToChat: () => void;
}

export function OrderDraftCard({ draft, replaced, onBackToChat }: OrderDraftCardProps) {
  const [state, dispatch] = useReducer(draftReducer, { status: "draft" });
  // Второй клик может прийти раньше перерисовки, поэтому блокируем его сразу.
  const busy = useRef(false);

  const confirm = async () => {
    if (busy.current || !canConfirm(state)) return;
    busy.current = true;
    dispatch({ type: "confirm" });
    dispatch(await confirmOrder(draft));
    busy.current = false;
  };

  if (state.status === "accepted") {
    return (
      <section className="order-card is-accepted" role="status">
        <h3>
          <CheckIcon /> {state.order.message}
        </h3>
        <p>
          Номер заказа: <strong className="tabular">{state.order.order_number}</strong>
        </p>
        <OrderLines order={state.order} />
      </section>
    );
  }
  if (state.status === "cancelled") {
    return (
      <p className="order-note" role="status">
        Черновик отменён, заказ не отправлен.
      </p>
    );
  }
  if (replaced && state.status !== "sending") {
    return <p className="order-note">Черновик заменён новым.</p>;
  }

  const sending = state.status === "sending";
  return (
    <section className="order-card" aria-label="Черновик заказа" aria-busy={sending}>
      <h3>Черновик заказа</h3>
      <OrderLines order={draft} />
      {state.status === "failed" ? (
        <div role="alert">
          <p className="order-error">{state.error}</p>
          <button type="button" className="btn btn-text btn-sm" onClick={onBackToChat}>
            Вернуться к консультанту
          </button>
        </div>
      ) : (
        <p className="muted small">Заказ будет принят только после подтверждения.</p>
      )}
      <div className="order-actions">
        {(sending || canConfirm(state)) && (
          <button type="button" className="btn btn-primary" disabled={sending} onClick={() => void confirm()}>
            {sending ? "Проверяем…" : "Подтвердить"}
          </button>
        )}
        <button type="button" className="btn btn-secondary" disabled={!canCancel(state)} onClick={() => dispatch({ type: "cancel" })}>
          Отменить
        </button>
      </div>
    </section>
  );
}
