import { useEffect, useRef, useState } from "react";
import { getCategory, products } from "../data/products";
import { useDialog } from "../hooks/useDialog";
import { FREE_DELIVERY_FROM } from "../lib/cart";
import { getRelated } from "../lib/catalog";
import { formatPrice } from "../lib/format";
import { useCart } from "../state/CartContext";
import type { Product } from "../types";
import { CheckIcon, CloseIcon, PlusIcon, StarIcon, TruckIcon } from "./Icons";
import { ProductImage } from "./ProductImage";
import { QuantityStepper } from "./QuantityStepper";

interface ProductModalProps {
  product: Product | null;
  onClose: () => void;
  onAdded: (product: Product, quantity: number) => void;
  onOpenProduct: (product: Product) => void;
}

export function ProductModal({ product, onClose, onAdded, onOpenProduct }: ProductModalProps) {
  const { ref, onBackdropClick } = useDialog(product !== null, onClose);
  const { dispatch, quantityOf } = useCart();
  const [quantity, setQuantity] = useState(1);
  const contentRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  // При переходе к другому товару («С этим берут») — сброс количества и прокрутки.
  useEffect(() => {
    setQuantity(1);
    contentRef.current?.scrollTo({ top: 0 });
    bodyRef.current?.scrollTo({ top: 0 });
  }, [product?.id]);

  const related = product ? getRelated(product, products) : [];

  return (
    <dialog ref={ref} className="modal" onClick={onBackdropClick} aria-labelledby="product-modal-title">
      {product && (
        <div className="modal-content" ref={contentRef}>
          <button type="button" className="icon-btn modal-close" onClick={onClose} aria-label="Закрыть">
            <CloseIcon />
          </button>

          <div className="modal-media">
            <ProductImage
              key={product.id}
              productId={product.id}
              photoId={product.image}
              alt={product.imageAlt}
              sizes="(min-width: 960px) 480px, 100vw"
              widths={[480, 800, 1000]}
              priority
            />
          </div>

          <div className="modal-body" ref={bodyRef}>
            <p className="caption">{getCategory(product.category)?.name}</p>
            <h2 id="product-modal-title" className="modal-title">
              {product.name}
            </h2>
            <p className="rating">
              <StarIcon width={15} height={15} />
              <span>
                {product.rating.toFixed(1)} · {product.reviews} отзывов
              </span>
            </p>

            <p className={`price price-lg ${product.oldPrice ? "is-sale" : ""}`}>
              <span className="price-current">{formatPrice(product.price)}</span>
              {product.oldPrice && <s className="price-old">{formatPrice(product.oldPrice)}</s>}
            </p>

            <p className="modal-note">
              <TruckIcon width={18} height={18} />
              <span>
                Отправим за 1–2 дня · бесплатная доставка от {formatPrice(FREE_DELIVERY_FROM)}
              </span>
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

            {related.length > 0 && (
              <>
                <h3 className="modal-subtitle">С этим берут</h3>
                <ul className="related-list">
                  {related.map((r) => {
                    const inCart = quantityOf(r.id) > 0;
                    return (
                      <li key={r.id} className="related-item">
                        <ProductImage productId={r.id} photoId={r.image} alt="" sizes="56px" widths={[120, 180]} />
                        <span>
                          <button type="button" className="related-name" onClick={() => onOpenProduct(r)}>
                            {r.name}
                          </button>
                          <span className="related-price muted small tabular">
                            {formatPrice(r.price)}
                          </span>
                        </span>
                        <button
                          type="button"
                          className="fab"
                          onClick={() => {
                            dispatch({ type: "add", productId: r.id });
                            onAdded(r, 1);
                          }}
                          aria-label={inCart ? `Добавить ещё: ${r.name}` : `Добавить в корзину: ${r.name}`}
                        >
                          {inCart ? <CheckIcon width={18} height={18} /> : <PlusIcon width={18} height={18} />}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}

            <div className="modal-actions">
              <QuantityStepper value={quantity} onChange={setQuantity} label="Количество" />
              <button
                type="button"
                className="btn btn-primary btn-grow"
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
