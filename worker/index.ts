import { sanitizeHistory, validateQuestion, type ConsultantError, type ConsultantReply } from "../src/lib/consultant";
import { MAX_ORDER_QUANTITY, type AcceptedOrder } from "../src/lib/order";
import { isPlainObject, unknownKeys } from "./args";
import { askConsultant, ConsultantFailure, type AiBinding } from "./consultant";
import { buildOrder, orderNumber } from "./order";
import { verifyAccess, type AccessEnv, type WorkerContext } from "./access";
import { handlePublicPhotos, handleStudio, type StudioEnv } from "./studio";
import { handleTournaments } from "./tournament";

export interface Env extends StudioEnv, AccessEnv {
  AI: AiBinding;
  CONSULTANT_LIMIT: { limit(options: { key: string }): Promise<{ success: boolean }> };
}

/** Вопрос и история с запасом помещаются в этот размер. */
const MAX_BODY_LENGTH = 32_000;

function json(body: ConsultantReply | ConsultantError | AcceptedOrder, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { "cache-control": "no-store", ...headers } });
}

/** Общие проверки запроса. Возвращает разобранный JSON или готовый ответ с ошибкой. */
async function readBody(request: Request): Promise<{ body: unknown } | Response> {
  if (request.method !== "POST") return json({ error: "Используйте POST" }, 405, { allow: "POST" });

  // Браузер всегда шлёт Origin с POST: чужие сайты не смогут расходовать лимит модели.
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return json({ error: "Запрос отклонён" }, 403);
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return json({ error: "Ожидается JSON" }, 415);
  }

  const raw = await request.text();
  if (raw.length > MAX_BODY_LENGTH) return json({ error: "Слишком большой запрос" }, 413);

  try {
    return { body: JSON.parse(raw) };
  } catch {
    return json({ error: "Некорректный JSON" }, 400);
  }
}

async function handleConsultant(request: Request, env: Env): Promise<Response> {
  const parsed = await readBody(request);
  if (parsed instanceof Response) return parsed;
  const body = isPlainObject(parsed.body) ? parsed.body : {};

  const question = body.question;
  const invalid = validateQuestion(question);
  if (invalid || typeof question !== "string") return json({ error: invalid ?? "Введите вопрос" }, 400);

  const key = request.headers.get("cf-connecting-ip") ?? "local";
  const { success } = await env.CONSULTANT_LIMIT.limit({ key });
  if (!success) return json({ error: "Слишком много вопросов подряд. Подождите минуту и попробуйте снова" }, 429);

  try {
    return json(await askConsultant(env.AI, question.trim(), sanitizeHistory(body.history)));
  } catch (e) {
    const failure = e instanceof ConsultantFailure ? e : null;
    const cause = failure?.cause ?? e;
    // В лог — только сообщение ошибки, без вопроса и истории покупателя.
    console.error("consultant:", cause instanceof Error ? cause.message.slice(0, 200) : "unknown error");
    return json({ error: "Консультант сейчас недоступен. Попробуйте ещё раз чуть позже", log: failure?.log ?? [] }, 502);
  }
}

const DRAFT_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/**
 * Подтверждение заказа. Вызывается только кнопкой на сайте: у модели такой
 * функции нет. Черновику сервер не верит — товары, количество, цены и доставка
 * проверяются и считаются заново. Заказ никуда не сохраняется.
 */
async function handleConfirm(request: Request, env: Env): Promise<Response> {
  const parsed = await readBody(request);
  if (parsed instanceof Response) return parsed;
  const { body } = parsed;

  if (!isPlainObject(body)) return json({ error: "Некорректный черновик заказа" }, 400);
  if (unknownKeys(body, ["draft_id", "items"])) {
    return json({ error: "Заказ не подтверждён: в запросе есть лишние данные. Цены и суммы считает только сервер" }, 422);
  }
  const { draft_id: draftId } = body;
  if (typeof draftId !== "string" || !DRAFT_ID.test(draftId)) {
    return json({ error: "Некорректный черновик заказа" }, 400);
  }

  const key = `order:${request.headers.get("cf-connecting-ip") ?? "local"}`;
  const { success } = await env.CONSULTANT_LIMIT.limit({ key });
  if (!success) return json({ error: "Слишком много попыток подряд. Подождите минуту и попробуйте снова" }, 429);

  const order = buildOrder(body.items);
  if (!order.ok) {
    const reason = order.needsBuyer
      ? order.error
      : `Проверьте товары и количество (от 1 до ${MAX_ORDER_QUANTITY})`;
    return json({ error: `Заказ не подтверждён. ${reason}` }, 422);
  }
  return json({
    status: "accepted",
    message: "Заказ принят",
    order_number: await orderNumber(draftId, order.items),
    ...order.totals,
  });
}

export default {
  async fetch(request: Request, env: Env, ctx?: WorkerContext): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/api/consultant") return handleConsultant(request, env);
    if (pathname === "/api/orders/confirm") return handleConfirm(request, env);
    if (pathname.startsWith("/api/photos/")) return handlePublicPhotos(request, env);
    // Фотостудия — только после входа через Cloudflare Access, проверка здесь, на сервере.
    if (pathname === "/api/studio" || pathname.startsWith("/api/studio/")) {
      const access = await verifyAccess(request, env, ctx);
      if (!access.ok) return json({ error: access.error }, access.status);
      if (pathname === "/api/studio/tournaments" || pathname.startsWith("/api/studio/tournaments/")) {
        return handleTournaments(request, env);
      }
      return handleStudio(request, env);
    }
    return json({ error: "Не найдено" }, 404);
  },
};
