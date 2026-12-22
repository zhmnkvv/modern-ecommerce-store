import { sanitizeHistory, validateQuestion, type ConsultantError, type ConsultantReply } from "../src/lib/consultant";
import { askConsultant, ConsultantFailure, type AiBinding } from "./consultant";

export interface Env {
  AI: AiBinding;
  CONSULTANT_LIMIT: { limit(options: { key: string }): Promise<{ success: boolean }> };
}

/** Вопрос и история с запасом помещаются в этот размер. */
const MAX_BODY_LENGTH = 32_000;

function json(body: ConsultantReply | ConsultantError, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { "cache-control": "no-store", ...headers } });
}

async function handleConsultant(request: Request, env: Env): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Используйте POST" }, 405, { allow: "POST" });

  // Браузер всегда шлёт Origin с POST: чужие сайты не смогут расходовать лимит модели.
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return json({ error: "Запрос отклонён" }, 403);
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return json({ error: "Ожидается JSON" }, 415);
  }

  const raw = await request.text();
  if (raw.length > MAX_BODY_LENGTH) return json({ error: "Слишком большой запрос" }, 413);

  let body: { question?: unknown; history?: unknown } | null;
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ error: "Некорректный JSON" }, 400);
  }

  const question = body?.question;
  const invalid = validateQuestion(question);
  if (invalid || typeof question !== "string") return json({ error: invalid ?? "Введите вопрос" }, 400);

  const key = request.headers.get("cf-connecting-ip") ?? "local";
  const { success } = await env.CONSULTANT_LIMIT.limit({ key });
  if (!success) return json({ error: "Слишком много вопросов подряд. Подождите минуту и попробуйте снова" }, 429);

  try {
    return json(await askConsultant(env.AI, question.trim(), sanitizeHistory(body?.history)));
  } catch (e) {
    const failure = e instanceof ConsultantFailure ? e : null;
    const cause = failure?.cause ?? e;
    // В лог — только сообщение ошибки, без вопроса и истории покупателя.
    console.error("consultant:", cause instanceof Error ? cause.message.slice(0, 200) : "unknown error");
    return json({ error: "Консультант сейчас недоступен. Попробуйте ещё раз чуть позже", log: failure?.log ?? [] }, 502);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (new URL(request.url).pathname === "/api/consultant") return handleConsultant(request, env);
    return json({ error: "Не найдено" }, 404);
  },
};
