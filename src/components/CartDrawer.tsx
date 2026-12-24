import { useState } from "react";
import { useDialog } from "../hooks/useDialog";
import { FREE_DELIVERY_FROM } from "../lib/cart";
import { formatPrice, pluralize } from "../lib/format";
import { useCart } from "../state/CartContext";
import { BagIcon, CloseIcon, TrashIcon } from "./Icons";
import { ProductImage } from "./ProductImage";
import { QuantityStepper } from "./QuantityStepper";
import type { CartItem } from "../types";

interface CartDrawerProps {
  open: boolean;
  onClose: () => void;
}

export function CartDrawer({ open, onClose }: CartDrawerProps) {
  const { ref, onBackdropClick } = useDialog(open, onClose);
  const { items, lines, count, subtotal, delivery, total, untilFreeDelivery, dispatch } = useCart();
  const [ordered, setOrdered] = useState(false);
  // Содержимое корзины до очистки — чтобы очистку можно было отменить.
  const [cleared, setCleared] = useState<CartItem[] | null>(null);

  const close = () => {
    setOrdered(false);
    setCleared(null);
    onClose();
  };

  const clearCart = () => {
    setCleared(items);
    dispatch({ type: "clear" });
  };

  const undoClear = () => {
    if (cleared) dispatch({ type: "replace", items: cleared });
    setCleared(null);
  };

  const progress = Math.min(100, Math.round((subtotal / FREE_DELIVERY_FROM) * 100));

  return (
    <dialog ref={ref} className="drawer" onClick={onBackdropClick} aria-labelledby="cart-title">
      <div className="drawer-panel">
        <header className="drawer-head">
          <h2 id="cart-title">
            Корзина {count > 0 && <span className="muted">· {count} {pluralize(count, ["товар", "товара", "товаров"])}</span>}
          </h2>
          <button type="button" className="icon-btn" onClick={close} aria-label="Закрыть корзину">
            <CloseIcon />
          </button>
        </header>

        {ordered ? (
          <div className="empty-state drawer-empty">
            <h3>Спасибо!</h3>
            <p className="muted">
              Это демонстрационный магазин, поэтому заказ не отправлен и оплата не списывается.
            </p>
            <button type="button" className="btn btn-primary" onClick={close}>
              Вернуться в магазин
            </button>
          </div>
        ) : lines.length === 0 ? (
          <div className="empty-state drawer-empty">
            <span className="empty-icon">
              <BagIcon width={32} height={32} />
            </span>
            <h3>Корзина пуста</h3>
            <p className="muted">Добавьте кофе или что-нибудь для заваривания — товары появятся здесь.</p>
            <a href="/#catalog" className="btn btn-primary" onClick={close}>
              Перейти в каталог
            </a>
            {cleared && cleared.length > 0 && (
              <p className="undo-note" role="status">
                <span>Корзина очищена</span>
                <button type="button" className="btn btn-sm btn-secondary" onClick={undoClear}>
                  Вернуть товары
                </button>
              </p>
            )}
          </div>
        ) : (
          <>
            <div className="delivery-progress">
              <p className="small">
                {untilFreeDelivery > 0 ? (
                  <>
                    До бесплатной доставки: <strong>{formatPrice(untilFreeDelivery)}</strong>
                  </>
                ) : (
                  <strong>Доставка бесплатная</strong>
                )}
              </p>
              <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress} aria-label="Прогресс до бесплатной доставки">
                <span style={{ width: `${progress}%` }} />
              </div>
            </div>

            <ul className="cart-list">
              {lines.map(({ product, quantity, total: lineTotal }) => (
                <li key={product.id} className="cart-item">
                  <ProductImage productId={product.id} photoId={product.image} alt={product.imageAlt} sizes="80px" widths={[160, 240]} className="cart-thumb" />
                  <div className="cart-item-body">
                    <div className="cart-item-top">
                      <h3 className="cart-item-name">{product.name}</h3>
                      <button
                        type="button"
                        className="icon-btn icon-btn-sm"
                        onClick={() => dispatch({ type: "remove", productId: product.id })}
                        aria-label={`Удалить из корзины: ${product.name}`}
                      >
                        <TrashIcon width={18} height={18} />
                      </button>
                    </div>
                    <p className="muted small">{formatPrice(product.price)} за шт.</p>
                    <div className="cart-item-bottom">
                      <QuantityStepper
                        size="sm"
                        value={quantity}
                        min={1}
                        onChange={(q) => dispatch({ type: "setQuantity", productId: product.id, quantity: q })}
                        label={`Количество: ${product.name}`}
                      />
                      <strong>{formatPrice(lineTotal)}</strong>
                    </div>
                  </div>
                </li>
              ))}
            </ul>

            <footer className="drawer-foot">
              <dl className="totals">
                <div>
                  <dt>Товары</dt>
                  <dd>{formatPrice(subtotal)}</dd>
                </div>
                <div>
                  <dt>Доставка</dt>
                  <dd>{delivery === 0 ? "Бесплатно" : formatPrice(delivery)}</dd>
                </div>
                <div className="totals-sum">
                  <dt>Итого</dt>
                  <dd>{formatPrice(total)}</dd>
                </div>
              </dl>
              <button
                type="button"
                className="btn btn-primary btn-lg btn-block"
                onClick={() => {
                  dispatch({ type: "clear" });
                  setOrdered(true);
                }}
              >
                Оформить заказ
              </button>
              <button type="button" className="btn btn-text btn-block" onClick={clearCart}>
                Очистить корзину
              </button>
            </footer>
          </>
        )}
      </div>
    </dialog>
  );
}
