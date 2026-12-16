import { categories } from "../data/products";
import { useDialog } from "../hooks/useDialog";
import { sortLabels, type CatalogQuery } from "../lib/catalog";
import { pluralize } from "../lib/format";
import type { SortOption } from "../types";
import { CloseIcon } from "./Icons";

interface FilterSheetProps {
  open: boolean;
  onClose: () => void;
  query: CatalogQuery;
  onQueryChange: (patch: Partial<CatalogQuery>) => void;
  resultCount: number;
}

/** Нижний лист фильтров для телефона: категория и сортировка. */
export function FilterSheet({ open, onClose, query, onQueryChange, resultCount }: FilterSheetProps) {
  const { ref, onBackdropClick } = useDialog(open, onClose);
  const chips = [{ id: "all" as const, name: "Все" }, ...categories];

  return (
    <dialog ref={ref} className="sheet" onClick={onBackdropClick} aria-labelledby="filter-title">
      <div className="sheet-content">
        <header className="sheet-head">
          <h2 id="filter-title">Фильтры</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Закрыть фильтры">
            <CloseIcon />
          </button>
        </header>

        <div className="sheet-body">
          <fieldset>
            <legend className="caption">Категория</legend>
            <div className="chips" role="group" aria-label="Категория">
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
          </fieldset>

          <fieldset>
            <legend className="caption">Сортировка</legend>
            <div className="option-list">
              {(Object.keys(sortLabels) as SortOption[]).map((key) => (
                <label key={key} className="option">
                  <span>{sortLabels[key]}</span>
                  <input
                    type="radio"
                    name="sort"
                    value={key}
                    checked={query.sort === key}
                    onChange={() => onQueryChange({ sort: key })}
                  />
                </label>
              ))}
            </div>
          </fieldset>
        </div>

        <footer className="sheet-foot">
          <button type="button" className="btn btn-text" onClick={() => onQueryChange({ category: "all", sort: "popular" })}>
            Сбросить
          </button>
          <button type="button" className="btn btn-primary btn-grow" onClick={onClose}>
            Показать {resultCount} {pluralize(resultCount, ["товар", "товара", "товаров"])}
          </button>
        </footer>
      </div>
    </dialog>
  );
}
