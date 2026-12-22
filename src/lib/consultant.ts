import type { OrderDraft, OrderItem, OrderTotals } from "./order";

/** Договор между панелью консультанта и Worker: лимиты и форма ответа API. */

export const MAX_QUESTION_LENGTH = 500;
/** Сколько последних сообщений разговора видит модель, считая новый вопрос. */
export const MAX_CONTEXT_MESSAGES = 10;
export const MAX_HISTORY_TEXT_LENGTH = 2000;

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  /** Состав неподтверждённого черновика под этим ответом. */
  draft?: OrderItem[];
}

/** Один фактический вызов функции. Записи создаёт только Worker после выполнения. */
export interface ToolLogEntry {
  name: string;
  /** Аргументы модели; `{}`, если их не удалось прочитать как JSON. */
  args: Record<string, unknown>;
  /** Сколько товаров вернул код (для find_products). */
  count?: number;
  /** Результат расчёта (для calculate_order_total и prepare_order). */
  order?: OrderTotals;
  /** Сколько названий нашлось в каталоге (для prepare_order). */
  check?: { found: number; requested: number };
  /** Почему код не выполнил вызов. */
  error?: string;
}

export interface ConsultantReply {
  answer: string;
  log: ToolLogEntry[];
  /** Черновик, который покупатель может подтвердить или отменить. */
  draft?: OrderDraft;
  /** true — ответ модели звучал так, будто заказ принят, и код его заменил. */
  corrected?: true;
}

export interface ConsultantError {
  error: string;
  /** Вызовы, которые успели выполниться до ошибки. */
  log?: ToolLogEntry[];
}

/** Возвращает текст ошибки или null, если вопрос можно отправлять. */
export function validateQuestion(question: unknown): string | null {
  if (typeof question !== "string" || question.trim() === "") return "Введите вопрос";
  if (question.trim().length > MAX_QUESTION_LENGTH) {
    return `Вопрос слишком длинный: максимум ${MAX_QUESTION_LENGTH} символов`;
  }
  return null;
}

/** Оставляет от истории последние корректные реплики ограниченной длины. */
export function sanitizeHistory(history: unknown): ChatMessage[] {
  if (!Array.isArray(history)) return [];
  return history
    .slice(-(MAX_CONTEXT_MESSAGES - 1))
    .filter(
      (m): m is ChatMessage =>
        typeof m === "object" &&
        m !== null &&
        (m.role === "user" || m.role === "assistant") &&
        typeof m.content === "string" &&
        m.content.trim() !== "",
    )
    .map((m) => ({
      role: m.role,
      content: m.content.slice(0, MAX_HISTORY_TEXT_LENGTH),
      // Состав проверяется по каталогу перед использованием (worker/context.ts).
      ...(m.role === "assistant" && Array.isArray(m.draft) ? { draft: m.draft } : {}),
    }));
}
