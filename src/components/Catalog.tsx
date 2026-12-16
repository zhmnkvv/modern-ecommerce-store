import { useCallback, useDeferredValue, useMemo, useState } from "react";
import { categories, products } from "../data/products";
import { queryProducts, sortLabels, type CatalogQuery } from "../lib/catalog";
import { pluralize } from "../lib/format";
import type { Product, SortOption } from "../types";
import { FilterSheet } from "./FilterSheet";
import { CloseIcon, FilterIcon, SearchIcon } from "./Icons";
import { ProductCard } from "./ProductCard";

interface CatalogProps {
  query: CatalogQuery;
  onQueryChange: (patch: Partial<CatalogQuery>) => void;
  onOpenProduct: (product: Product) => void;
  onAdded: (product: Product) => void;
}

export function Catalog({ query, onQueryChange, onOpenProduct, onAdded }: CatalogProps) {
  const [filtersOpen, setFiltersOpen] = useState(false);
  const closeFilters = useCallback(() => setFiltersOpen(false), []);

  // Откладываем пересчёт при наборе текста, чтобы ввод оставался плавным.
  const deferredSearch = useDeferredValue(query.search);
  const results = useMemo(
    () => queryProducts(products, { ...query, search: deferredSearch }),
    [query, deferredSearch],
  );

  const chips = [{ id: "all" as const, name: "Все" }, ...categories];
  const isFiltered = query.search.trim() !== "" || query.category !== "all";
  const activeFilters = (query.category !== "all" ? 1 : 0) + (query.sort !== "popular" ? 1 : 0);

  return (
    <section id="catalog" className="section container" aria-labelledby="catalog-title">
      <div className="section-head">
        <h2 id="catalog-title">Каталог</h2>
      </div>

      {/* На телефоне панель «прилипает» под шапкой: поиск всегда под рукой */}
      <div className="catalog-bar">
        <label className="search">
          <SearchIcon className="search-icon" />
          <span className="visually-hidden">Поиск товаров</span>
          <input
            type="search"
            placeholder="Поиск по каталогу"
            value={query.search}
            onChange={(e) => onQueryChange({ search: e.target.value })}
            autoComplete="off"
            enterKeyHint="search"
          />
          {query.search && (
            <button type="button" className="search-clear" onClick={() => onQueryChange({ search: "" })} aria-label="Очистить поиск">
              <CloseIcon width={16} height={16} />
            </button>
          )}
        </label>

        <button
          type="button"
          className="filter-btn"
          onClick={() => setFiltersOpen(true)}
          aria-label={activeFilters ? `Фильтры, активно: ${activeFilters}` : "Фильтры"}
        >
          <FilterIcon width={18} height={18} />
          <span>Фильтры</span>
          {activeFilters > 0 && <span className="filter-count">{activeFilters}</span>}
        </button>

        <label className="sort">
          <span className="visually-hidden">Сортировка</span>
          <select value={query.sort} onChange={(e) => onQueryChange({ sort: e.target.value as SortOption })}>
            {(Object.keys(sortLabels) as SortOption[]).map((key) => (
              <option key={key} value={key}>
                {sortLabels[key]}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="chips" role="group" aria-label="Фильтр по категориям">
        {chips.map((c) => (
          <button
            key={c.id}
            type="button"
            className={`chip ${query.category === c.id ? "is-active" : ""}`}
            aria-pressed={query.category === c.id}
            onClick={() => onQueryChange({ category: c.id })}
          >
            {c.name}
          </button>
        ))}
      </div>

      <p className="results-meta" aria-live="polite">
        {results.length} {pluralize(results.length, ["товар", "товара", "товаров"])}
      </p>

      {results.length > 0 ? (
        <ul className="product-grid">
          {results.map((p) => (
            <li key={p.id}>
              <ProductCard product={p} onOpen={onOpenProduct} onAdded={onAdded} />
            </li>
          ))}
        </ul>
      ) : (
        <div className="empty-state">
          <SearchIcon width={36} height={36} />
          <h3>Ничего не нашлось</h3>
          <p className="muted">Попробуйте изменить запрос или выбрать другую категорию.</p>
          {isFiltered && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => onQueryChange({ search: "", category: "all" })}>
              Сбросить фильтры
            </button>
          )}
        </div>
      )}

      <FilterSheet
        open={filtersOpen}
        onClose={closeFilters}
        query={query}
        onQueryChange={onQueryChange}
        resultCount={results.length}
      />
    </section>
  );
}
