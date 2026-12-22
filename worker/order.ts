import { products } from "../src/data/products";
import { summarizeCart } from "../src/lib/cart";
import { MAX_ORDER_QUANTITY, type OrderItem, type OrderTotals } from "../src/lib/order";
import type { CartItem, Product } from "../src/types";
import { isPlainObject, unknownKeys } from "./args";

/*
 * Единственное место, где из названий и количества получается заказ.
 * Его вызывают и prepare_order (черновик), и подтверждение: второй раз всё
 * проверяется и считается с нуля, черновику из браузера сервер не верит.
 */

/** Сколько позиций из запроса нашлось в каталоге. */
export interface ItemCheck {
  found: number;
  requested: number;
}

export type OrderResult =
  | { ok: true; items: OrderItem[]; totals: OrderTotals; check: ItemCheck }
  /** needsBuyer — исправить может только покупатель (другой товар или количество). */
  | { ok: false; error: string; check?: ItemCheck; needsBuyer: boolean };

/** Регистр, «ё», кавычки и лишние пробелы не важны; остальное должно совпасть полностью. */
export function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[«»"“”„']/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function buildOrder(input: unknown, catalog: Product[] = products): OrderResult {
  const malformed = (error: string): OrderResult => ({ ok: false, error, needsBuyer: false });

  if (!Array.isArray(input) || input.length === 0) {
    return malformed("Обязательное поле items должно быть непустым списком товаров");
  }
  if (input.length > catalog.length) return malformed(`В заказе не может быть больше ${catalog.length} позиций`);

  const quantities = new Map<Product, number>();
  const missing: string[] = [];
  const badQuantity: string[] = [];
  let found = 0;

  for (const [i, item] of input.entries()) {
    const place = `items[${i}]`;
    if (!isPlainObject(item)) return malformed(`${place} должен быть объектом с полями name и quantity`);
    const extra = unknownKeys(item, ["name", "quantity"]);
    if (extra) return malformed(`${place}: ${extra}. Цены и суммы рассчитывает только код`);
    const { name, quantity } = item;
    if (typeof name !== "string" || name.trim() === "" || name.length > 100) {
      return malformed(`${place}: name должно быть названием товара из каталога`);
    }

    const product = catalog.find((p) => normalizeName(p.name) === normalizeName(name));
    if (product) found++;
    else missing.push(`«${name.trim()}»`);

    const valid = typeof quantity === "number" && Number.isInteger(quantity) && quantity >= 1;
    // Один товар, указанный дважды, — одна позиция: лимит действует на сумму.
    const sum = valid ? quantity + ((product && quantities.get(product)) ?? 0) : 0;
    if (!valid || sum > MAX_ORDER_QUANTITY) badQuantity.push(`«${name.trim()}»`);
    else if (product) quantities.set(product, sum);
  }

  const errors: string[] = [];
  if (missing.length > 0) errors.push(`Нет в каталоге: ${[...new Set(missing)].join(", ")}`);
  if (badQuantity.length > 0) {
    errors.push(
      `Количество должно быть целым числом от 1 до ${MAX_ORDER_QUANTITY}, исправьте: ${[...new Set(badQuantity)].join(", ")}`,
    );
  }
  const check = { found, requested: input.length };
  if (errors.length > 0) return { ok: false, error: errors.join(". "), check, needsBuyer: true };

  // Та же функция считает корзину, поэтому цены и доставка везде одинаковы.
  const cart: CartItem[] = [...quantities].map(([p, quantity]) => ({ productId: p.id, quantity }));
  const summary = summarizeCart(cart, catalog);
  return {
    ok: true,
    check,
    items: summary.lines.map((l) => ({ name: l.product.name, quantity: l.quantity })),
    totals: {
      lines: summary.lines.map((l) => ({
        name: l.product.name,
        price: l.product.price,
        quantity: l.quantity,
        line_total: l.total,
      })),
      goods_total: summary.subtotal,
      delivery: summary.delivery,
      total: summary.total,
    },
  };
}

/**
 * Номер заказа выводится из черновика и его состава. Заказы нигде не хранятся,
 * но повторное подтверждение того же черновика даёт тот же номер, а не второй заказ.
 */
export async function orderNumber(draftId: string, items: OrderItem[]): Promise<string> {
  const data = new TextEncoder().encode(JSON.stringify([draftId, items.map((i) => [i.name, i.quantity])]));
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  const hex = [...hash.slice(0, 4)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `Z-${hex.toUpperCase()}`;
}
