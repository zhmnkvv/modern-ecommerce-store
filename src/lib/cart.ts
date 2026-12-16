import type { CartItem, Product } from "../types";

export const MAX_QUANTITY = 99;
export const FREE_DELIVERY_FROM = 25000;
export const DELIVERY_PRICE = 1500;

export type CartAction =
  | { type: "add"; productId: string; quantity?: number }
  | { type: "remove"; productId: string }
  | { type: "setQuantity"; productId: string; quantity: number }
  | { type: "clear" }
  /** Полная замена содержимого — для отмены очистки корзины. */
  | { type: "replace"; items: CartItem[] };

const clamp = (n: number) => Math.min(MAX_QUANTITY, Math.max(0, Math.floor(n)));

export function cartReducer(state: CartItem[], action: CartAction): CartItem[] {
  switch (action.type) {
    case "add": {
      const amount = clamp(action.quantity ?? 1);
      if (amount === 0) return state;
      const existing = state.find((i) => i.productId === action.productId);
      if (existing) {
        return state.map((i) =>
          i.productId === action.productId ? { ...i, quantity: clamp(i.quantity + amount) } : i,
        );
      }
      return [...state, { productId: action.productId, quantity: amount }];
    }
    case "remove":
      return state.filter((i) => i.productId !== action.productId);
    case "setQuantity": {
      const quantity = clamp(action.quantity);
      if (quantity === 0) return state.filter((i) => i.productId !== action.productId);
      return state.map((i) => (i.productId === action.productId ? { ...i, quantity } : i));
    }
    case "clear":
      return [];
    case "replace":
      return action.items
        .map((i) => ({ productId: i.productId, quantity: clamp(i.quantity) }))
        .filter((i) => i.quantity > 0);
  }
}

export interface CartLine {
  product: Product;
  quantity: number;
  total: number;
}

export interface CartSummary {
  lines: CartLine[];
  count: number;
  subtotal: number;
  delivery: number;
  total: number;
  /** Сколько не хватает до бесплатной доставки (0 — уже бесплатно). */
  untilFreeDelivery: number;
}

export function summarizeCart(items: CartItem[], products: Product[]): CartSummary {
  const lines: CartLine[] = [];
  for (const item of items) {
    const product = products.find((p) => p.id === item.productId);
    if (product) lines.push({ product, quantity: item.quantity, total: product.price * item.quantity });
  }
  const count = lines.reduce((s, l) => s + l.quantity, 0);
  const subtotal = lines.reduce((s, l) => s + l.total, 0);
  const delivery = subtotal === 0 || subtotal >= FREE_DELIVERY_FROM ? 0 : DELIVERY_PRICE;
  return {
    lines,
    count,
    subtotal,
    delivery,
    total: subtotal + delivery,
    untilFreeDelivery: subtotal === 0 ? FREE_DELIVERY_FROM : Math.max(0, FREE_DELIVERY_FROM - subtotal),
  };
}

/** Безопасно читает корзину из localStorage (игнорирует повреждённые данные). */
export function parseStoredCart(raw: string | null): CartItem[] {
  if (!raw) return [];
  try {
    const data: unknown = JSON.parse(raw);
    if (!Array.isArray(data)) return [];
    return data
      .filter(
        (i): i is CartItem =>
          typeof i === "object" &&
          i !== null &&
          typeof (i as CartItem).productId === "string" &&
          typeof (i as CartItem).quantity === "number",
      )
      .map((i) => ({ productId: i.productId, quantity: clamp(i.quantity) }))
      .filter((i) => i.quantity > 0);
  } catch {
    return [];
  }
}
