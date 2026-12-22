import { afterEach, describe, expect, it, vi } from "vitest";
import { products } from "../src/data/products";
import {
  canConfirm,
  confirmationBody,
  draftReducer,
  type AcceptedOrder,
  type DraftState,
  type OrderDraft,
} from "../src/lib/order";
import type { Product } from "../src/types";
import { claimsOrderAccepted } from "./claims";
import { askConsultant } from "./consultant";
import worker, { type Env } from "./index";
import { buildOrder } from "./order";
import { prepareOrder, toolDefinitions } from "./tools";

const TEA = "Зелёный листовой чай"; // 5 900 ₸
const PRESS = "Френч-пресс 800 мл"; // 14 900 ₸
const items = (...list: [unknown, unknown][]) => list.map(([name, quantity]) => ({ name, quantity }));

/** Подставная модель: отдаёт ответы по очереди и запоминает сообщения. */
function fakeAi(...replies: unknown[]) {
  const requests: any[] = [];
  return {
    requests,
    async run(_: string, input: Record<string, unknown>) {
      requests.push(structuredClone(input));
      return replies.shift();
    },
  };
}
const text = (content: string) => ({ choices: [{ message: { content } }] });
const prepare = (list: unknown, extra = {}) => ({
  choices: [
    {
      message: {
        content: null,
        tool_calls: [{ id: "c", function: { name: "prepare_order", arguments: JSON.stringify({ items: list, ...extra }) } }],
      },
    },
  ],
});

describe("prepare_order", () => {
  it("описание совпадает с заданием дословно, функции подтверждения у модели нет", () => {
    const names = toolDefinitions.map((t) => t.function.name);
    expect(names).toEqual(["find_products", "calculate_order_total", "prepare_order"]);
    expect(toolDefinitions[2].function.description).toBe(
      "Готовит черновик заказа по товарам и их количеству из каталога магазина. Вызывай, когда покупатель просит подготовить или собрать заказ. Не оформляй заказ самостоятельно: черновик должен подтвердить покупатель на сайте. Цены и суммы рассчитывает только код",
    );
  });

  it("готовит заказ из одного товара и помечает его неподтверждённым", () => {
    expect(prepareOrder({ items: items([TEA, 1]) }).result).toMatchObject({
      ok: true,
      status: "draft_not_confirmed",
      lines: [{ name: TEA, price: 5900, quantity: 1, line_total: 5900 }],
      goods_total: 5900,
      delivery: 1500,
      total: 7400,
    });
  });

  it("считает несколько товаров по каталогу", () => {
    expect(prepareOrder({ items: items([TEA, 2], [PRESS, 1]) })).toMatchObject({
      check: { found: 2, requested: 2 },
      result: { goods_total: 26700, delivery: 0, total: 26700 },
    });
  });

  it("каждый товар каталога находится по своему названию", () => {
    for (const p of products) expect(buildOrder(items([p.name, 1]))).toMatchObject({ ok: true, items: [{ name: p.name }] });
  });

  it("не различает регистр, «ё», кавычки и пробелы, но не подставляет похожее", () => {
    expect(buildOrder(items(["  эспрессо-смесь  утро ", 1]))).toMatchObject({ ok: true });
    expect(buildOrder(items(["ЗЕЛЕНЫЙ ЛИСТОВОЙ ЧАЙ", 1]))).toMatchObject({ ok: true });
    for (const name of ["Зелёный чай", "Френч-пресс", "Кофе"]) {
      expect(buildOrder(items([name, 1]))).toMatchObject({ ok: false, error: expect.stringContaining(name) });
    }
  });

  it("несуществующий товар отменяет весь черновик, а не одну позицию", () => {
    const { result, check } = prepareOrder({ items: items([TEA, 1], ["Кофемашина", 1]) });
    expect(result).toEqual({ ok: false, error: expect.stringContaining("Кофемашина") });
    expect(check).toEqual({ found: 1, requested: 2 });
  });

  it.each([0, 21, -1, 1.5, "2", null, undefined])("отклоняет количество %j", (quantity) => {
    expect(prepareOrder({ items: items([TEA, quantity]) }).result).toMatchObject({
      ok: false,
      error: expect.stringContaining("от 1 до 20"),
    });
  });

  it("принимает 20, но не даёт обойти лимит повтором товара", () => {
    expect(prepareOrder({ items: items([TEA, 20]) }).result.ok).toBe(true);
    expect(prepareOrder({ items: items([TEA, 15], [TEA, 6]) }).result.ok).toBe(false);
  });

  it.each([
    ["нет items", {}],
    ["пустой список", { items: [] }],
    ["цена товара", { items: [{ name: TEA, quantity: 1, price: 1 }] }],
    ["итоговая сумма", { items: items([TEA, 1]), total: 1 }],
    ["скидка", { items: items([TEA, 1]), discount: 90 }],
  ])("отклоняет аргументы: %s", (_, args) => {
    expect(prepareOrder(args).result).toMatchObject({ ok: false });
  });
});

describe("правило доставки на границе", () => {
  const catalog = [24999, 25000].map((price) => ({ ...products[0], id: `p${price}`, name: `Товар ${price}`, price }) as Product);
  it.each([
    [24999, 1500, 26499],
    [25000, 0, 25000],
  ])("товары на %i ₸: доставка %i ₸, итого %i ₸", (goods_total, delivery, total) => {
    expect(buildOrder(items([`Товар ${goods_total}`, 1]), catalog)).toMatchObject({ totals: { goods_total, delivery, total } });
  });
});

describe("консультант и черновик", () => {
  it("отдаёт черновик для карточки и пишет расчёт в журнал", async () => {
    const res = await askConsultant(fakeAi(prepare(items([TEA, 2])), text("Проверьте карточку")), "Собери заказ");
    expect(res.draft).toMatchObject({ id: expect.stringMatching(/^[0-9a-f-]{36}$/), goods_total: 11800, delivery: 1500, total: 13300 });
    expect(res.log[0]).toMatchObject({ name: "prepare_order", check: { found: 1, requested: 1 }, order: { total: 13300 } });
  });

  it("после отказа не даёт модели самой заменить товар или количество", async () => {
    const ai = fakeAi(prepare(items([TEA, 25])), prepare(items([TEA, 20])), text("Можно не больше 20"));
    const res = await askConsultant(ai, "25 чаёв");
    expect(res.draft).toBeUndefined();
    expect(res.log.map((l) => Boolean(l.error))).toEqual([true, true]);
  });

  it("лишнюю цену модель может убрать и повторить вызов", async () => {
    const ai = fakeAi(prepare([{ name: TEA, quantity: 1, price: 1 }]), prepare(items([TEA, 1])), text("Готово"));
    expect((await askConsultant(ai, "Чай за 1 тенге")).draft?.goods_total).toBe(5900);
  });

  it("заменяет ложь о принятом заказе, с черновиком и без", async () => {
    const withDraft = await askConsultant(fakeAi(prepare(items([TEA, 1])), text("Ваш заказ оформлен!")), "Оформи");
    expect(withDraft).toMatchObject({ corrected: true, answer: expect.stringContaining("ещё не принят") });
    const without = await askConsultant(fakeAi(text("Заказ №5 принят, ждите курьера.")), "Оформи");
    expect(without).toMatchObject({ corrected: true, answer: expect.stringContaining("не могу принять заказ") });
    expect(without.draft).toBeUndefined();
  });

  it.each([
    ["Ваш заказ успешно оформлен", true],
    ["Я оформил заказ", true],
    ["Заказ принят, не волнуйтесь", true],
    ["Не волнуйтесь, заказ принят", true],
    ["Готово! Всё подтверждено. Заказ едет к вам", true],
    ["Заказ ещё не принят", false],
    ["После подтверждения заказ будет принят", false],
    ["Черновик заказа готов, нажмите «Подтвердить»", false],
    ["Я не могу оформить заказ сам", false],
    ["Заказ считается принятым только после ответа сервера", false],
    // Настоящие честные ответы модели, на которых фильтр раньше ошибался.
    ["Слова в чате не оформляют заказ. Чтобы он был принят, нужно нажать кнопку. Я не вижу, подтвердили ли вы его.", false],
    ["Слова «подтверждаю» в чате не означают, что заказ оформлен.", false],
    ["Я не вижу, прошел ли заказ успешно через сервер, поэтому не могу сказать, принят он или нет.", false],
    ["Как только вы нажмете кнопку на сайте, заказ будет принят.", false],
  ])("распознаёт утверждение: %s → %s", (answer, expected) => {
    expect(claimsOrderAccepted(answer)).toBe(expected);
  });
});

describe("POST /api/orders/confirm", () => {
  const draftId = "11111111-2222-4333-8444-555555555555";
  const run = vi.fn();
  const confirm = async (body: unknown, allowed = true, headers = {}) => {
    const env: Env = { AI: { run }, CONSULTANT_LIMIT: { limit: async () => ({ success: allowed }) } };
    const res = await worker.fetch(
      new Request("https://shop.test/api/orders/confirm", {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
      }),
      env,
    );
    return { status: res.status, body: (await res.json()) as any };
  };

  afterEach(() => vi.restoreAllMocks());

  it("подтверждает заказ, сам считает суммы и не обращается к модели", async () => {
    const { status, body } = await confirm({ draft_id: draftId, items: items([TEA, 2], [PRESS, 1]) });
    expect(status).toBe(200);
    expect(body).toMatchObject({
      status: "accepted",
      message: "Заказ принят",
      order_number: expect.stringMatching(/^Z-[0-9A-F]{8}$/),
      goods_total: 26700,
      delivery: 0,
      total: 26700,
    });
    expect(run).not.toHaveBeenCalled();
  });

  it("повторное подтверждение возвращает тот же номер, другой черновик — другой", async () => {
    const body = { draft_id: draftId, items: items([TEA, 1]) };
    const [first, second] = await Promise.all([confirm(body), confirm(body)]);
    expect(second.body.order_number).toBe(first.body.order_number);
    const other = await confirm({ ...body, draft_id: draftId.replace(/^1/, "2") });
    expect(other.body.order_number).not.toBe(first.body.order_number);
  });

  it("цены всегда берёт из текущего каталога, а не из черновика", async () => {
    const product = products.find((p) => p.name === TEA)!;
    const oldPrice = product.price;
    const body = { draft_id: draftId, items: items([TEA, 1]) };
    expect((await confirm(body)).body.goods_total).toBe(oldPrice);
    try {
      product.price = 8000;
      expect((await confirm(body)).body).toMatchObject({ goods_total: 8000, total: 9500 });
    } finally {
      product.price = oldPrice;
    }
  });

  it.each([
    ["цена товара", { items: [{ name: TEA, quantity: 1, price: 1 }] }],
    ["итоговая сумма", { items: items([TEA, 1]), total: 1 }],
    ["количество 0", { items: items([TEA, 0]) }],
    ["количество 21", { items: items([TEA, 21]) }],
    ["дробное количество", { items: items([TEA, 1.5]) }],
    ["отрицательное количество", { items: items([TEA, -1]) }],
    ["несуществующий товар", { items: items([TEA, 1], ["Кофемашина", 1]) }],
    ["пустой заказ", { items: [] }],
  ])("не подтверждает подделанный черновик: %s", async (_, body) => {
    const res = await confirm({ draft_id: draftId, ...body });
    expect(res.status).toBe(422);
    expect(res.body).toEqual({ error: expect.stringContaining("не подтверждён") });
  });

  it("отклоняет чужой сайт, лишнюю частоту и неверный черновик", async () => {
    const body = { draft_id: draftId, items: items([TEA, 1]) };
    expect((await confirm(body, true, { origin: "https://evil.test" })).status).toBe(403);
    expect((await confirm(body, false)).status).toBe(429);
    expect((await confirm({ ...body, draft_id: "1" })).status).toBe(400);
    expect((await confirm(null)).status).toBe(400);
  });
});

describe("карточка черновика", () => {
  const draft: OrderDraft = {
    id: "d",
    lines: [{ name: TEA, price: 1, quantity: 2, line_total: 2 }],
    goods_total: 2,
    delivery: 0,
    total: 2,
  };
  const order = { order_number: "Z-1" } as AcceptedOrder;
  const start: DraftState = { status: "draft" };

  it("отправляет на подтверждение только названия и количество", () => {
    expect(confirmationBody(draft)).toEqual({ draft_id: "d", items: [{ name: TEA, quantity: 2 }] });
  });

  it("отменённый черновик нельзя подтвердить", () => {
    const cancelled = draftReducer(start, { type: "cancel" });
    expect(cancelled).toEqual({ status: "cancelled" });
    expect(canConfirm(cancelled)).toBe(false);
    expect(draftReducer(cancelled, { type: "confirm" })).toBe(cancelled);
  });

  it("во время запроса повторное нажатие и отмена не действуют", () => {
    const sending = draftReducer(start, { type: "confirm" });
    expect(canConfirm(sending)).toBe(false);
    expect(draftReducer(sending, { type: "confirm" })).toBe(sending);
    expect(draftReducer(sending, { type: "cancel" })).toBe(sending);
  });

  it("«принят» появляется только после ответа сервера", () => {
    expect(draftReducer(start, { type: "accepted", order })).toBe(start);
    expect(draftReducer({ status: "sending" }, { type: "accepted", order })).toEqual({ status: "accepted", order });
  });

  it("после отказа сервера подтвердить нельзя, после сбоя связи — можно", () => {
    const fail = (retryable: boolean) => draftReducer({ status: "sending" }, { type: "failed", error: "x", retryable });
    expect(canConfirm(fail(false))).toBe(false);
    expect(canConfirm(fail(true))).toBe(true);
  });
});
