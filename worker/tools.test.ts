import { describe, expect, it } from "vitest";
import { products } from "../src/data/products";
import { DELIVERY_PRICE, FREE_DELIVERY_FROM } from "../src/lib/cart";
import { calculateOrderTotal, findProducts, runTool, toolDefinitions } from "./tools";

const byId = (id: string) => products.find((p) => p.id === id)!;

describe("описания функций", () => {
  it("описание find_products совпадает с заданием дословно", () => {
    expect(toolDefinitions[0].function.description).toBe(
      "Ищет товары в каталоге магазина. Вызывай всегда, когда покупатель спрашивает о товарах, ценах, наличии или подарке. Не вызывай для приветствий. Оба фильтра необязательны: без них вернёт весь каталог",
    );
  });
});

describe("find_products", () => {
  it("без аргументов возвращает весь каталог с настоящими ценами", () => {
    const res = findProducts({});
    if (!res.ok) throw new Error(res.error);
    expect(res.count).toBe(products.length);
    for (const p of res.products) expect(p).toMatchObject({ name: byId(p.id).name, price: byId(p.id).price });
  });

  it("фильтрует по категории", () => {
    const res = findProducts({ category: "tea" });
    if (!res.ok) throw new Error(res.error);
    expect(res.count).toBe(products.filter((p) => p.category === "tea").length);
    expect(res.products.every((p) => p.category === "tea")).toBe(true);
  });

  it("фильтрует по цене включительно и сочетает оба фильтра", () => {
    const price = byId("colombia-huila").price;
    const res = findProducts({ category: "coffee", max_price: price });
    if (!res.ok) throw new Error(res.error);
    expect(res.products.map((p) => p.id)).toEqual(["colombia-huila", "brazil-santos"]);
  });

  it("честно возвращает ноль товаров, если ничего не подошло", () => {
    expect(findProducts({ max_price: 100 })).toEqual({ ok: true, currency: "KZT", count: 0, products: [] });
  });

  it("считает null пропущенным необязательным фильтром", () => {
    expect(findProducts({ category: null, max_price: null })).toMatchObject({ ok: true, count: products.length });
  });

  it.each([
    ["неизвестная категория", { category: "шоколад" }],
    ["категория не строка", { category: ["tea"] }],
    ["отрицательная цена", { max_price: -1 }],
    ["цена строкой", { max_price: "7000" }],
    ["цена NaN", { max_price: Number.NaN }],
    ["лишнее поле", { color: "red" }],
  ])("отклоняет аргументы: %s", (_, args) => {
    expect(findProducts(args)).toMatchObject({ ok: false, error: expect.any(String) });
  });
});

describe("calculate_order_total", () => {
  const order = (...items: [unknown, unknown][]) => ({
    items: items.map(([product_id, quantity]) => ({ product_id, quantity })),
  });

  it("считает несколько товаров по ценам каталога и добавляет доставку магазина", () => {
    const green = byId("green-tea").price;
    const mug = byId("ceramic-mug").price;
    const goods = green * 2 + mug;
    expect(goods).toBeLessThan(FREE_DELIVERY_FROM);
    expect(calculateOrderTotal(order(["green-tea", 2], ["ceramic-mug", 1]))).toMatchObject({
      ok: true,
      lines: [
        { product_id: "green-tea", price: green, quantity: 2, line_total: green * 2 },
        { product_id: "ceramic-mug", price: mug, quantity: 1, line_total: mug },
      ],
      goods_total: goods,
      delivery: DELIVERY_PRICE,
      total: goods + DELIVERY_PRICE,
    });
  });

  it("не берёт плату за доставку от порога", () => {
    const res = calculateOrderTotal(order(["hand-grinder", 1]));
    expect(res).toMatchObject({ ok: true, delivery: 0, total: byId("hand-grinder").price });
  });

  it("складывает повторы одного товара", () => {
    const res = calculateOrderTotal(order(["green-tea", 1], ["green-tea", 2]));
    expect(res).toMatchObject({ ok: true, lines: [{ quantity: 3 }] });
  });

  it("сообщает, каких товаров нет в каталоге, и не считает частичную сумму", () => {
    const res = calculateOrderTotal(order(["green-tea", 1], ["golden-cup", 1]));
    expect(res).toEqual({ ok: false, error: expect.stringContaining("golden-cup") });
  });

  it.each([
    ["нет items", {}],
    ["пустой список", { items: [] }],
    ["items не список", { items: "green-tea" }],
    ["элемент не объект", { items: ["green-tea"] }],
    ["нет quantity", { items: [{ product_id: "green-tea" }] }],
    ["нет product_id", { items: [{ quantity: 1 }] }],
    ["отрицательное количество", order(["green-tea", -2])],
    ["нулевое количество", order(["green-tea", 0])],
    ["дробное количество", order(["green-tea", 1.5])],
    ["количество строкой", order(["green-tea", "2"])],
    ["слишком много", order(["green-tea", 60], ["green-tea", 60])],
    ["некорректный идентификатор", order(["Зелёный чай", 1])],
    ["цена от модели", { items: [{ product_id: "green-tea", quantity: 1, price: 1 }] }],
    ["слишком длинный список", order(...Array.from({ length: 19 }, (): [string, number] => ["green-tea", 1]))],
  ])("отклоняет аргументы: %s", (_, args) => {
    expect(calculateOrderTotal(args)).toMatchObject({ ok: false, error: expect.any(String) });
  });
});

it("неизвестная функция не выполняется", () => {
  expect(runTool("delete_everything", {})).toMatchObject({ ok: false });
});
