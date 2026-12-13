import { products } from "../data/products";
import { FREE_DELIVERY_FROM } from "../lib/cart";
import { formatPrice } from "../lib/format";
import { ArrowRightIcon } from "./Icons";
import { ProductImage } from "./ProductImage";

export function Hero() {
  return (
    <section className="hero container" aria-labelledby="hero-title">
      <div className="hero-text">
        <p className="eyebrow">Обжариваем каждую неделю</p>
        <h1 id="hero-title">Хороший кофе начинается дома</h1>
        <p className="hero-lead">
          Свежеобжаренные зёрна, чай и продуманное оборудование для заваривания — всё, чтобы утренняя чашка была
          как в любимой кофейне.
        </p>
        <div className="hero-actions">
          <a href="#catalog" className="btn btn-primary btn-lg">
            Перейти в каталог <ArrowRightIcon width={18} height={18} />
          </a>
          <a href="#categories" className="btn btn-ghost btn-lg">
            Категории
          </a>
        </div>
        <dl className="hero-stats">
          <div>
            <dt>Товаров</dt>
            <dd>{products.length}</dd>
          </div>
          <div>
            <dt>Доставка</dt>
            <dd>1–3 дня</dd>
          </div>
          <div>
            <dt>Бесплатно от</dt>
            <dd>{formatPrice(FREE_DELIVERY_FROM)}</dd>
          </div>
        </dl>
      </div>
      <div className="hero-media">
        <ProductImage
          photoId="photo-1741170112939-e972f019c81d"
          alt="Кофемолка и оборудование для пуровера на столе"
          sizes="(min-width: 960px) 46vw, 100vw"
          widths={[480, 800, 1200]}
          priority
        />
      </div>
    </section>
  );
}
