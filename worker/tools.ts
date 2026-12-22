import { categories, getCategory, getProduct, products } from "../src/data/products";
import { MAX_QUANTITY, summarizeCart } from "../src/lib/cart";
import type { CartItem, CategoryId } from "../src/types";

/*
 * Функции, которые может запросить модель. Модель только называет функцию
 * и аргументы — проверка аргументов, поиск и расчёт выполняются здесь,
 * по тому же каталогу и тем же правилам корзины, что и на сайте.
 */

const categoryIds = categories.map((c) => c.id);
const categoryHint = categories.map((c) => `${c.id} — ${c.name}`).join(", ");

/** Больше разных позиций, чем товаров в каталоге, в заказе быть не может. */
const MAX_ORDER_LINES = products.length;

/** Описания функций в том виде, в котором их получает модель. */
export const toolDefinitions = [
  {
    type: "function",
    function: {
      name: "find_products",
      description:
        "Ищет товары в каталоге магазина. Вызывай всегда, когда покупатель спрашивает о товарах, ценах, наличии или подарке. Не вызывай для приветствий. Оба фильтра необязательны: без них вернёт весь каталог",
      parameters: {
        type: "object",
        properties: {
          category: {
            type: "string",
            enum: categoryIds,
            description: `Категория товара: ${categoryHint}`,
          },
          max_price: {
            type: "number",
            minimum: 0,
            description: "Максимальная цена товара в тенге, включительно",
          },
        },
        required: [],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "calculate_order_total",
      description:
        "Считает стоимость заказа по ценам каталога: сумму по каждому товару, общую сумму и доставку по правилам магазина. Вызывай всегда, когда покупатель называет конкретные товары с количеством и спрашивает, сколько это будет стоить, даже если это несколько штук одного товара. Нужны идентификаторы товаров (id) из результата find_products: если они неизвестны, сначала вызови find_products. Не вызывай для приветствий, для вопроса о цене одной штуки товара, для подбора товаров и когда покупатель ещё не выбрал, что купить. Цены не передавай: их подставит код",
      parameters: {
        type: "object",
        properties: {
          items: {
            type: "array",
            minItems: 1,
            maxItems: MAX_ORDER_LINES,
            description: "Товары заказа",
            items: {
              type: "object",
              properties: {
                product_id: {
                  type: "string",
                  description: "Идентификатор товара (id) из результата find_products",
                },
                quantity: {
                  type: "integer",
                  minimum: 1,
                  maximum: MAX_QUANTITY,
                  description: "Количество, целое число от 1",
                },
              },
              required: ["product_id", "quantity"],
              additionalProperties: false,
            },
          },
        },
        required: ["items"],
        additionalProperties: false,
      },
    },
  },
] as const;

export interface FoundProduct {
  id: string;
  name: string;
  category: CategoryId;
  category_name: string;
  price: number;
  old_price?: number;
  description: string;
  details: string[];
}

export interface FindProductsResult {
  ok: true;
  currency: "KZT";
  count: number;
  products: FoundProduct[];
}

export interface OrderTotalResult {
  ok: true;
  currency: "KZT";
  lines: { product_id: string; name: string; price: number; quantity: number; line_total: number }[];
  goods_total: number;
  delivery: number;
  total: number;
}

export interface ToolError {
  ok: false;
  error: string;
}

export type ToolResult = FindProductsResult | OrderTotalResult | ToolError;

type Args = Record<string, unknown>;

const fail = (error: string): ToolError => ({ ok: false, error });

export function isPlainObject(value: unknown): value is Args {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function unknownKeys(args: Args, allowed: string[]): string | null {
  const extra = Object.keys(args).filter((k) => !allowed.includes(k));
  return extra.length > 0 ? `Лишние поля: ${extra.join(", ")}. Допустимы только: ${allowed.join(", ")}` : null;
}

export function findProducts(args: Args): FindProductsResult | ToolError {
  const extra = unknownKeys(args, ["category", "max_price"]);
  if (extra) return fail(extra);

  // null модели иногда присылают вместо пропущенного необязательного поля.
  const category = args.category ?? undefined;
  const maxPrice = args.max_price ?? undefined;

  if (category !== undefined && !categoryIds.some((id) => id === category)) {
    return fail(`Неизвестная категория. Допустимые значения category: ${categoryHint}`);
  }
  if (maxPrice !== undefined && (typeof maxPrice !== "number" || !Number.isFinite(maxPrice) || maxPrice < 0)) {
    return fail("max_price должен быть неотрицательным числом");
  }

  const found = products
    .filter((p) => category === undefined || p.category === category)
    .filter((p) => maxPrice === undefined || p.price <= maxPrice)
    .map((p) => ({
      id: p.id,
      name: p.name,
      category: p.category,
      category_name: getCategory(p.category)?.name ?? p.category,
      price: p.price,
      ...(p.oldPrice ? { old_price: p.oldPrice } : {}),
      description: p.shortDescription,
      details: p.details,
    }));

  return { ok: true, currency: "KZT", count: found.length, products: found };
}

export function calculateOrderTotal(args: Args): OrderTotalResult | ToolError {
  const extra = unknownKeys(args, ["items"]);
  if (extra) return fail(extra);

  const { items } = args;
  if (!Array.isArray(items) || items.length === 0) {
    return fail("Обязательное поле items должно быть непустым списком товаров");
  }
  if (items.length > MAX_ORDER_LINES) {
    return fail(`В заказе не может быть больше ${MAX_ORDER_LINES} позиций`);
  }

  const quantities = new Map<string, number>();
  const missing: string[] = [];

  for (const [i, item] of items.entries()) {
    const place = `items[${i}]`;
    if (!isPlainObject(item)) return fail(`${place} должен быть объектом с полями product_id и quantity`);

    const extraItem = unknownKeys(item, ["product_id", "quantity"]);
    if (extraItem) return fail(`${place}: ${extraItem}`);

    const { product_id: id, quantity } = item;
    if (typeof id !== "string" || !/^[a-z0-9-]{1,64}$/.test(id)) {
      return fail(`${place}: product_id должен быть идентификатором товара из результата find_products`);
    }
    if (typeof quantity !== "number" || !Number.isInteger(quantity) || quantity < 1) {
      return fail(`${place}: quantity должно быть целым числом от 1 до ${MAX_QUANTITY}`);
    }

    // Один и тот же товар, указанный дважды, складываем в одну позицию.
    const sum = (quantities.get(id) ?? 0) + quantity;
    if (sum > MAX_QUANTITY) return fail(`${place}: одного товара можно заказать не больше ${MAX_QUANTITY} шт.`);
    quantities.set(id, sum);
    if (!getProduct(id)) missing.push(id);
  }

  if (missing.length > 0) {
    return fail(`Таких товаров нет в каталоге: ${[...new Set(missing)].join(", ")}. Возьми id из результата find_products`);
  }

  // Та же функция считает корзину на сайте, поэтому суммы и доставка совпадают.
  const order: CartItem[] = [...quantities].map(([productId, quantity]) => ({ productId, quantity }));
  const summary = summarizeCart(order, products);

  return {
    ok: true,
    currency: "KZT",
    lines: summary.lines.map((l) => ({
      product_id: l.product.id,
      name: l.product.name,
      price: l.product.price,
      quantity: l.quantity,
      line_total: l.total,
    })),
    goods_total: summary.subtotal,
    delivery: summary.delivery,
    total: summary.total,
  };
}

export function runTool(name: string, args: Args): ToolResult {
  switch (name) {
    case "find_products":
      return findProducts(args);
    case "calculate_order_total":
      return calculateOrderTotal(args);
    default:
      return fail("Такой функции нет. Доступны find_products и calculate_order_total");
  }
}
