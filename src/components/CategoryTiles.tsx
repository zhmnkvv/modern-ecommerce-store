import { categories, products } from "../data/products";
import { pluralize } from "../lib/format";
import type { CategoryId } from "../types";
import { ProductImage } from "./ProductImage";

export function CategoryTiles({ onSelect }: { onSelect: (id: CategoryId) => void }) {
  return (
    <section id="categories" className="section container" aria-labelledby="categories-title">
      <div className="section-head">
        <h2 id="categories-title">Категории</h2>
        <p className="muted">Выберите, с чего начать</p>
      </div>
      <ul className="category-grid">
        {categories.map((c) => {
          const n = products.filter((p) => p.category === c.id).length;
          return (
            <li key={c.id}>
              <button type="button" className="category-tile" onClick={() => onSelect(c.id)}>
                <ProductImage photoId={c.image} alt="" sizes="(min-width: 600px) 25vw, 148px" widths={[320, 480, 640]} />
                <span className="category-info">
                  <span className="category-name">{c.name}</span>
                  <span className="category-meta">
                    {n} {pluralize(n, ["товар", "товара", "товаров"])}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
