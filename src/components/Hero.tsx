import { FREE_DELIVERY_FROM } from "../lib/cart";
import { formatPrice } from "../lib/format";
import { ArrowRightIcon, FlameIcon, TruckIcon } from "./Icons";
import { ProductImage } from "./ProductImage";

export function Hero() {
  return (
    <section className="hero container" aria-labelledby="hero-title">
      <div className="hero-text">
        <span className="caption">Обжариваем каждую неделю</span>
        <h1 id="hero-title">
          Хороший кофе <em>начинается</em> дома
        </h1>
        <p className="hero-lead">
          Свежеобжаренные зёрна, чай и оборудование для заваривания — чтобы утренняя чашка была как в любимой кофейне.
        </p>
        <div className="hero-actions">
          <a href="#catalog" className="btn btn-primary btn-lg">
            Смотреть каталог <ArrowRightIcon width={18} height={18} />
          </a>
          <a href="#about" className="btn btn-ghost">
            Как мы работаем
          </a>
        </div>
        <ul className="hero-points">
          <li>
            <FlameIcon width={16} height={16} /> Обжарка не старше недели
          </li>
          <li>
            <TruckIcon width={16} height={16} /> Бесплатно от {formatPrice(FREE_DELIVERY_FROM)}
          </li>
        </ul>
      </div>
      <figure className="hero-figure">
        <ProductImage
          photoId="photo-1741170112939-e972f019c81d"
          alt="Кофемолка и оборудование для пуровера на столе"
          sizes="(min-width: 960px) 54vw, 100vw"
          widths={[480, 800, 1200, 1600]}
          priority
        />
        <figcaption>Ручная кофемолка и пуровер — набор для медленного утра.</figcaption>
      </figure>
    </section>
  );
}
