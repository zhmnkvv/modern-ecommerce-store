import { getCategory } from "../data/products";
import { formatPrice } from "../lib/format";
import { useCart } from "../state/CartContext";
import type { Product } from "../types";
import { CheckIcon, PlusIcon, StarIcon } from "./Icons";
import { ProductImage } from "./ProductImage";

interface ProductCardProps {
  product: Product;
  onOpen: (product: Product) => void;
  onAdded: (product: Product) => void;
}

export function ProductCard({ product, onOpen, onAdded }: ProductCardProps) {
  const { dispatch, quantityOf } = useCart();
  const inCart = quantityOf(product.id);

  return (
    <article className="product-card">
      <button type="button" className="product-media" onClick={() => onOpen(product)} aria-label={`Подробнее: ${product.name}`}>
        <ProductImage
          photoId={product.image}
          alt={product.imageAlt}
          sizes="(min-width: 1200px) 280px, (min-width: 960px) 30vw, (min-width: 600px) 45vw, 50vw"
        />
        {product.badge && <span className={`badge badge-${product.badge === "Скидка" ? "sale" : "accent"}`}>{product.badge}</span>}
      </button>

      <div className="product-body">
        <p className="product-category">{getCategory(product.category)?.name}</p>
        <h3 className="product-name">
          <button type="button" onClick={() => onOpen(product)}>
            {product.name}
          </button>
        </h3>
        <p className="product-desc">{product.shortDescription}</p>
        <p className="rating" aria-label={`Рейтинг ${product.rating} из 5, отзывов: ${product.reviews}`}>
          <StarIcon width={14} height={14} />
          <span>{product.rating.toFixed(1)}</span>
          <span className="muted">({product.reviews})</span>
        </p>

        <div className="product-footer">
          <p className="price">
            <span className="price-current">{formatPrice(product.price)}</span>
            {product.oldPrice && <s className="price-old">{formatPrice(product.oldPrice)}</s>}
          </p>
          <button
            type="button"
            className={`btn btn-sm ${inCart ? "btn-soft" : "btn-primary"}`}
            onClick={() => {
              dispatch({ type: "add", productId: product.id });
              onAdded(product);
            }}
            aria-label={`Добавить в корзину: ${product.name}`}
          >
            {inCart ? <CheckIcon width={16} height={16} /> : <PlusIcon width={16} height={16} />}
            <span>{inCart ? `В корзине · ${inCart}` : "В корзину"}</span>
          </button>
        </div>
      </div>
    </article>
  );
}
