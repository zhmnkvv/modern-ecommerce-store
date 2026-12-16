import { useEffect, useState } from "react";
import { formatPrice, pluralize } from "../lib/format";
import { useCart } from "../state/CartContext";
import { ArrowRightIcon } from "./Icons";

/**
 * Нижняя панель корзины на телефоне: появляется после первого добавления
 * и всегда показывает итог. На компьютере скрыта (там работает toast).
 */
export function MiniCartBar({ onOpenCart, hidden }: { onOpenCart: () => void; hidden: boolean }) {
  const { count, total } = useCart();
  const [bump, setBump] = useState(false);

  useEffect(() => {
    if (count === 0) return;
    setBump(true);
    const t = setTimeout(() => setBump(false), 300);
    return () => clearTimeout(t);
  }, [count]);

  if (count === 0) return null;

  return (
    <>
      <div className="mini-cart-spacer" aria-hidden="true" />
      {!hidden && (
        <button type="button" className={`mini-cart ${bump ? "is-bump" : ""}`} onClick={onOpenCart}>
          <span className="mini-cart-info">
            <span>
              {count} {pluralize(count, ["товар", "товара", "товаров"])}
            </span>
            <strong>{formatPrice(total)}</strong>
          </span>
          <span className="mini-cart-cta">
            Корзина <ArrowRightIcon width={16} height={16} />
          </span>
        </button>
      )}
    </>
  );
}
