import { getCategory } from "../data/products";
import { formatPrice } from "../lib/format";
import { useCart } from "../state/CartContext";
import type { Product } from "../types";
import { PlusIcon, StarIcon } from "./Icons";
import { ProductImage } from "./ProductImage";
import { QuantityStepper } from "./QuantityStepper";

interface ProductCardProps {
  product: Product;
  onOpen: (product: Product) => void;
  onAdded: (product: Product) => void;
}

/**
 * Компактная карточка: фото, подпись категории, название, одна строка
 * описания, цена и рейтинг. Добавление в корзину — круглая кнопка «+» на фото,
 * после добавления она превращается в мини-степпер (до 0 — удаление).
 */
export function ProductCard({ product, onOpen, onAdded }: ProductCardProps) {
  const { dispatch, quantityOf } = useCart();
  const inCart = quantityOf(product.id);

  return (
    <article className="product-card">
      <div className="product-media">
        <button type="button" className="product-media-link" onClick={() => onOpen(product)} aria-label={`Подробнее: ${product.name}`}>
          <ProductImage
            productId={product.id}
            photoId={product.image}
            alt={product.imageAlt}
            sizes="(min-width: 1240px) 280px, (min-width: 960px) 24vw, (min-width: 600px) 31vw, 50vw"
          />
        </button>
        {product.badge && <span className={`badge badge-${product.badge === "Скидка" ? "sale" : "accent"}`}>{product.badge}</span>}

        <div className="quick-add">
          {inCart > 0 ? (
            <QuantityStepper
              size="sm"
              min={0}
              value={inCart}
              onChange={(q) => dispatch({ type: "setQuantity", productId: product.id, quantity: q })}
              label={`Количество в корзине: ${product.name}`}
            />
          ) : (
            <button
              type="button"
              className="fab"
              onClick={() => {
                dispatch({ type: "add", productId: product.id });
                onAdded(product);
              }}
              aria-label={`Добавить в корзину: ${product.name}`}
              title="В корзину"
            >
              <PlusIcon />
            </button>
          )}
        </div>
      </div>

      <div className="product-body">
        <p className="caption">{getCategory(product.category)?.name}</p>
        <h3 className="product-name">
          <button type="button" onClick={() => onOpen(product)}>
            {product.name}
          </button>
        </h3>
        <p className="product-desc" title={product.shortDescription}>
          {product.shortDescription}
        </p>
        <div className="product-meta">
          <p className={`price ${product.oldPrice ? "is-sale" : ""}`}>
            <span className="price-current">{formatPrice(product.price)}</span>
            {product.oldPrice && <s className="price-old">{formatPrice(product.oldPrice)}</s>}
          </p>
          <p className="rating" aria-label={`Рейтинг ${product.rating} из 5, отзывов: ${product.reviews}`}>
            <StarIcon width={13} height={13} />
            <span>{product.rating.toFixed(1)}</span>
          </p>
        </div>
      </div>
    </article>
  );
}
