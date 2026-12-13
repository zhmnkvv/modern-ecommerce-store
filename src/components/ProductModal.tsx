import { useEffect, useState } from "react";
import { getCategory } from "../data/products";
import { useDialog } from "../hooks/useDialog";
import { formatPrice } from "../lib/format";
import { useCart } from "../state/CartContext";
import type { Product } from "../types";
import { CloseIcon, StarIcon } from "./Icons";
import { ProductImage } from "./ProductImage";
import { QuantityStepper } from "./QuantityStepper";

interface ProductModalProps {
  product: Product | null;
  onClose: () => void;
  onAdded: (product: Product, quantity: number) => void;
}

export function ProductModal({ product, onClose, onAdded }: ProductModalProps) {
  const { ref, onBackdropClick } = useDialog(product !== null, onClose);
  const { dispatch, quantityOf } = useCart();
  const [quantity, setQuantity] = useState(1);

  useEffect(() => setQuantity(1), [product?.id]);

  return (
    <dialog ref={ref} className="modal" onClick={onBackdropClick} aria-labelledby="product-modal-title">
      {product && (
        <div className="modal-content">
          <button type="button" className="icon-btn modal-close" onClick={onClose} aria-label="Закрыть">
            <CloseIcon />
          </button>

          <div className="modal-media">
            <ProductImage
              photoId={product.image}
              alt={product.imageAlt}
              sizes="(min-width: 860px) 420px, 100vw"
              widths={[480, 800, 1000]}
              priority
            />
          </div>

          <div className="modal-body">
            <p className="product-category">{getCategory(product.category)?.name}</p>
            <h2 id="product-modal-title" className="modal-title">
              {product.name}
            </h2>
            <p className="rating">
              <StarIcon width={16} height={16} />
              <span>{product.rating.toFixed(1)}</span>
              <span className="muted">· {product.reviews} отзывов</span>
            </p>

            <p className="price price-lg">
              <span className="price-current">{formatPrice(product.price)}</span>
              {product.oldPrice && <s className="price-old">{formatPrice(product.oldPrice)}</s>}
            </p>

            <p className="modal-desc">{product.description}</p>

            <h3 className="modal-subtitle">Характеристики</h3>
            <ul className="spec-list">
              {product.details.map((d) => {
                const [key, ...rest] = d.split(": ");
                return rest.length ? (
                  <li key={d}>
                    <span className="muted">{key}</span>
                    <span>{rest.join(": ")}</span>
                  </li>
                ) : (
                  <li key={d}>
                    <span>{d}</span>
                  </li>
                );
              })}
            </ul>

            <div className="modal-actions">
              <QuantityStepper value={quantity} onChange={setQuantity} label="Количество" />
              <button
                type="button"
                className="btn btn-primary btn-lg btn-grow"
                onClick={() => {
                  dispatch({ type: "add", productId: product.id, quantity });
                  onAdded(product, quantity);
                  onClose();
                }}
              >
                В корзину · {formatPrice(product.price * quantity)}
              </button>
            </div>
            {quantityOf(product.id) > 0 && (
              <p className="muted small">Уже в корзине: {quantityOf(product.id)} шт.</p>
            )}
          </div>
        </div>
      )}
    </dialog>
  );
}
