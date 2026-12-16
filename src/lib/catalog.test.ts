import { describe, expect, it } from "vitest";
import { products } from "../data/products";
import { getRelated, queryProducts } from "./catalog";
import { formatPrice, pluralize } from "./format";

describe("queryProducts", () => {
  it("без фильтров возвращает все товары", () => {
    expect(queryProducts(products, { search: "", category: "all", sort: "popular" })).toHaveLength(products.length);
  });

  it("фильтрует по категории", () => {
    const res = queryProducts(products, { search: "", category: "tea", sort: "popular" });
    expect(res.length).toBeGreaterThan(0);
    expect(res.every((p) => p.category === "tea")).toBe(true);
  });

  it("ищет без учёта регистра и буквы ё", () => {
    const res = queryProducts(products, { search: "ФРЕНЧ", category: "all", sort: "popular" });
    expect(res.map((p) => p.id)).toContain("french-press");
    const yo = queryProducts(products, { search: "зеленый", category: "all", sort: "popular" });
    expect(yo.map((p) => p.id)).toContain("green-tea");
  });

  it("возвращает пустой список, если ничего не найдено", () => {
    expect(queryProducts(products, { search: "несуществующий товар", category: "all", sort: "popular" })).toEqual([]);
  });

  it("сортирует по цене", () => {
    const asc = queryProducts(products, { search: "", category: "all", sort: "price-asc" }).map((p) => p.price);
    expect(asc).toEqual([...asc].sort((x, y) => x - y));
    const desc = queryProducts(products, { search: "", category: "all", sort: "price-desc" }).map((p) => p.price);
    expect(desc).toEqual([...desc].sort((x, y) => y - x));
  });

  it("у каждого товара уникальный id и своя фотография", () => {
    expect(new Set(products.map((p) => p.id)).size).toBe(products.length);
    expect(new Set(products.map((p) => p.image)).size).toBe(products.length);
  });
});

describe("getRelated", () => {
  it("к кофе предлагает оборудование, без самого товара и не больше лимита", () => {
    const coffee = products.find((p) => p.category === "coffee")!;
    const related = getRelated(coffee, products);
    expect(related).toHaveLength(3);
    expect(related.every((p) => p.id !== coffee.id)).toBe(true);
    expect(related[0].category).toBe("brewing");
  });

  it("к чаю предлагает чай и посуду", () => {
    const tea = products.find((p) => p.category === "tea")!;
    expect(getRelated(tea, products, 5).every((p) => p.category === "tea" || p.category === "tableware")).toBe(true);
  });
});

describe("format", () => {
  it("склоняет слова", () => {
    expect(pluralize(1, ["товар", "товара", "товаров"])).toBe("товар");
    expect(pluralize(3, ["товар", "товара", "товаров"])).toBe("товара");
    expect(pluralize(11, ["товар", "товара", "товаров"])).toBe("товаров");
    expect(pluralize(22, ["товар", "товара", "товаров"])).toBe("товара");
  });

  it("форматирует цену в тенге", () => {
    expect(formatPrice(8900)).toMatch(/8\s?900/);
    expect(formatPrice(8900)).toContain("₸");
  });
});
