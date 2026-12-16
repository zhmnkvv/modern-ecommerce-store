import { describe, expect, it } from "vitest";
import { products } from "../data/products";
import {
  DELIVERY_PRICE,
  FREE_DELIVERY_FROM,
  MAX_QUANTITY,
  cartReducer,
  parseStoredCart,
  summarizeCart,
} from "./cart";

const [a, b] = products;

describe("cartReducer", () => {
  it("добавляет новый товар и увеличивает количество существующего", () => {
    let state = cartReducer([], { type: "add", productId: a.id });
    expect(state).toEqual([{ productId: a.id, quantity: 1 }]);
    state = cartReducer(state, { type: "add", productId: a.id, quantity: 2 });
    expect(state).toEqual([{ productId: a.id, quantity: 3 }]);
  });

  it("меняет количество и удаляет товар при нуле", () => {
    let state = cartReducer([{ productId: a.id, quantity: 1 }], { type: "setQuantity", productId: a.id, quantity: 5 });
    expect(state[0].quantity).toBe(5);
    state = cartReducer(state, { type: "setQuantity", productId: a.id, quantity: 0 });
    expect(state).toEqual([]);
  });

  it("ограничивает количество сверху", () => {
    const state = cartReducer([], { type: "add", productId: a.id, quantity: 500 });
    expect(state[0].quantity).toBe(MAX_QUANTITY);
  });

  it("удаляет товар и очищает корзину", () => {
    const initial = [
      { productId: a.id, quantity: 1 },
      { productId: b.id, quantity: 2 },
    ];
    expect(cartReducer(initial, { type: "remove", productId: a.id })).toEqual([{ productId: b.id, quantity: 2 }]);
    expect(cartReducer(initial, { type: "clear" })).toEqual([]);
  });
});

describe("cartReducer: replace (отмена очистки)", () => {
  it("восстанавливает сохранённое содержимое корзины", () => {
    const saved = [
      { productId: a.id, quantity: 2 },
      { productId: b.id, quantity: 1 },
    ];
    const cleared = cartReducer(saved, { type: "clear" });
    expect(cleared).toEqual([]);
    expect(cartReducer(cleared, { type: "replace", items: saved })).toEqual(saved);
  });

  it("отбрасывает нулевые количества и ограничивает сверху", () => {
    const res = cartReducer([], {
      type: "replace",
      items: [
        { productId: a.id, quantity: 0 },
        { productId: b.id, quantity: 500 },
      ],
    });
    expect(res).toEqual([{ productId: b.id, quantity: MAX_QUANTITY }]);
  });
});

describe("summarizeCart", () => {
  it("считает пустую корзину", () => {
    const s = summarizeCart([], products);
    expect(s).toMatchObject({ count: 0, subtotal: 0, delivery: 0, total: 0 });
  });

  it("пересчитывает сумму и добавляет доставку ниже порога", () => {
    const s = summarizeCart([{ productId: a.id, quantity: 2 }], products);
    expect(s.count).toBe(2);
    expect(s.subtotal).toBe(a.price * 2);
    const expectedDelivery = a.price * 2 >= FREE_DELIVERY_FROM ? 0 : DELIVERY_PRICE;
    expect(s.delivery).toBe(expectedDelivery);
    expect(s.total).toBe(a.price * 2 + expectedDelivery);
  });

  it("доставка бесплатная от порога", () => {
    const qty = Math.ceil(FREE_DELIVERY_FROM / a.price);
    const s = summarizeCart([{ productId: a.id, quantity: qty }], products);
    expect(s.delivery).toBe(0);
    expect(s.untilFreeDelivery).toBe(0);
  });

  it("игнорирует неизвестные товары", () => {
    const s = summarizeCart([{ productId: "unknown", quantity: 3 }], products);
    expect(s.lines).toHaveLength(0);
  });
});

describe("parseStoredCart", () => {
  it("читает корректные данные и отбрасывает мусор", () => {
    const raw = JSON.stringify([{ productId: a.id, quantity: 2 }, { foo: 1 }, { productId: b.id, quantity: 0 }]);
    expect(parseStoredCart(raw)).toEqual([{ productId: a.id, quantity: 2 }]);
  });

  it("не падает на повреждённом JSON", () => {
    expect(parseStoredCart("{oops")).toEqual([]);
    expect(parseStoredCart(null)).toEqual([]);
  });
});
