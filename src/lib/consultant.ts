/** Договор между панелью консультанта и Worker: лимиты и форма ответа API. */

export const MAX_QUESTION_LENGTH = 500;
/** Сколько последних реплик диалога (вопросы и ответы) получает модель. */
export const MAX_HISTORY_MESSAGES = 6;
export const MAX_HISTORY_TEXT_LENGTH = 2000;

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface OrderSummary {
  lines: { name: string; quantity: number; line_total: number }[];
  goods_total: number;
  delivery: number;
  total: number;
}

/** Один фактический вызов функции. Записи создаёт только Worker после выполнения. */
export interface ToolLogEntry {
  name: string;
  /** Аргументы модели; `{}`, если их не удалось прочитать как JSON. */
  args: Record<string, unknown>;
  /** Сколько товаров вернул код (для find_products). */
  count?: number;
  /** Результат расчёта (для calculate_order_total). */
  order?: OrderSummary;
  /** Почему код не выполнил вызов. */
  error?: string;
}

export interface ConsultantReply {
  answer: string;
  log: ToolLogEntry[];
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
    .slice(-MAX_HISTORY_MESSAGES)
    .filter(
      (m): m is ChatMessage =>
        typeof m === "object" &&
        m !== null &&
        (m.role === "user" || m.role === "assistant") &&
        typeof m.content === "string" &&
        m.content.trim() !== "",
    )
    .map((m) => ({ role: m.role, content: m.content.slice(0, MAX_HISTORY_TEXT_LENGTH) }));
}
