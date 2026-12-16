import type { CategoryId, Product, SortOption } from "../types";

export interface CatalogQuery {
  search: string;
  category: CategoryId | "all";
  sort: SortOption;
}

export const sortLabels: Record<SortOption, string> = {
  popular: "Сначала популярные",
  "price-asc": "Сначала дешевле",
  "price-desc": "Сначала дороже",
  rating: "По рейтингу",
  name: "По названию",
};

/** Какие категории дополняют товар: к кофе — оборудование, к оборудованию — кофе и т. д. */
const complements: Record<CategoryId, CategoryId[]> = {
  coffee: ["brewing", "tableware"],
  brewing: ["coffee", "brewing"],
  tableware: ["coffee", "tableware"],
  tea: ["tea", "tableware"],
};

/** «С этим берут»: самые популярные товары из дополняющих категорий, без самого товара. */
export function getRelated(product: Product, all: Product[], limit = 3): Product[] {
  const order = complements[product.category];
  return all
    .filter((p) => p.id !== product.id && order.includes(p.category))
    .sort((a, b) => order.indexOf(a.category) - order.indexOf(b.category) || b.popularity - a.popularity)
    .slice(0, limit);
}

function normalize(text: string): string {
  return text.toLowerCase().replace(/ё/g, "е").trim();
}

/** Поиск по названию и описанию, фильтр по категории и сортировка. */
export function queryProducts(products: Product[], query: CatalogQuery): Product[] {
  const terms = normalize(query.search).split(/\s+/).filter(Boolean);

  const filtered = products.filter((p) => {
    if (query.category !== "all" && p.category !== query.category) return false;
    if (terms.length === 0) return true;
    const haystack = normalize(`${p.name} ${p.shortDescription} ${p.description}`);
    return terms.every((t) => haystack.includes(t));
  });

  const sorted = [...filtered];
  switch (query.sort) {
    case "price-asc":
      sorted.sort((a, b) => a.price - b.price);
      break;
    case "price-desc":
      sorted.sort((a, b) => b.price - a.price);
      break;
    case "rating":
      sorted.sort((a, b) => b.rating - a.rating || b.reviews - a.reviews);
      break;
    case "name":
      sorted.sort((a, b) => a.name.localeCompare(b.name, "ru"));
      break;
    case "popular":
      sorted.sort((a, b) => b.popularity - a.popularity);
      break;
  }
  return sorted;
}
