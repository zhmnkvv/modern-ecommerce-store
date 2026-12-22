import type { ChatMessage, ConsultantReply, ToolLogEntry } from "../src/lib/consultant";
import { isPlainObject, runTool, toolDefinitions, type ToolResult } from "./tools";

export const MODEL = "@cf/google/gemma-4-26b-a4b-it";

/** Сколько раз подряд модель может запросить функции, прежде чем обязана ответить. */
const MAX_TOOL_ROUNDS = 6;
const MAX_CALLS_PER_ROUND = 5;

/** Минимальный вид binding AI: так цикл можно проверить в тестах без сети. */
export interface AiBinding {
  run(model: string, input: Record<string, unknown>): Promise<unknown>;
}

const SYSTEM_PROMPT = `Ты — консультант интернет-магазина «Зерно»: кофе, чай, посуда и оборудование для заваривания. Отвечай по-русски, дружелюбно и коротко, простым текстом без таблиц и Markdown.

Правила:
- Названия, цены, описания и наличие товаров в каталоге бери только из результатов функций, полученных для текущего вопроса. По памяти их не называй.
- Если функция вернула 0 товаров, честно скажи, что ничего не найдено, и не предлагай выдуманных товаров.
- Не складывай и не умножай цены сам, даже для двух штук одного товара: вызови calculate_order_total и назови стоимость товаров, доставку и итог из её результата.
- За один шаг вызывай только одну функцию с одним набором аргументов. Если нужны товары из нескольких категорий, вызови find_products без фильтров.
- Если функция вернула ошибку, исправь аргументы и вызови её снова либо объясни покупателю, чего не хватает.
- Данных об остатках на складе нет: можно сказать только, что товар есть в каталоге.
- Цены указаны в тенге (₸). Идентификаторы товаров и названия функций покупателю не показывай.
- На вопросы не о магазине вежливо отвечай, что помогаешь только с выбором товаров.`;

interface ParsedCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
  /** false — аргументы не удалось прочитать как JSON-объект. */
  readable: boolean;
}

/** Ошибка обращения к модели; хранит вызовы, выполненные до неё. */
export class ConsultantFailure extends Error {
  constructor(
    message: string,
    readonly log: ToolLogEntry[],
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "ConsultantFailure";
  }
}

function parseArguments(raw: unknown): Pick<ParsedCall, "args" | "readable"> {
  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return { args: {}, readable: false };
    }
  }
  return isPlainObject(value) ? { args: value, readable: true } : { args: {}, readable: false };
}

/** Достаёт текст и запросы функций из ответа модели (формат chat completions). */
function readReply(response: unknown, round: number): { text: string; calls: ParsedCall[] } {
  const choice = isPlainObject(response) && Array.isArray(response.choices) ? response.choices[0] : undefined;
  const message = isPlainObject(choice) && isPlainObject(choice.message) ? choice.message : undefined;
  if (!message) throw new Error("unexpected model response");

  const rawCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
  const calls = rawCalls.slice(0, MAX_CALLS_PER_ROUND).map((call: unknown, i): ParsedCall => {
    const fn = isPlainObject(call) && isPlainObject(call.function) ? call.function : {};
    return {
      id: isPlainObject(call) && typeof call.id === "string" && call.id ? call.id : `call_${round}_${i}`,
      name: typeof fn.name === "string" ? fn.name.slice(0, 64) : "",
      ...parseArguments(fn.arguments),
    };
  });

  return { text: typeof message.content === "string" ? message.content.trim() : "", calls };
}

function toLogEntry(call: ParsedCall, result: ToolResult): ToolLogEntry {
  const entry: ToolLogEntry = { name: call.name, args: call.args };
  if (!result.ok) return { ...entry, error: result.error };
  if ("products" in result) return { ...entry, count: result.count };
  const { goods_total, delivery, total } = result;
  const lines = result.lines.map(({ name, quantity, line_total }) => ({ name, quantity, line_total }));
  return { ...entry, order: { lines, goods_total, delivery, total } };
}

/**
 * Цикл Function Calling: модель получает вопрос и описания функций и сама
 * решает, вызывать ли их. Код проверяет аргументы, выполняет функцию,
 * возвращает результат модели — и так, пока модель не ответит текстом.
 */
export async function askConsultant(
  ai: AiBinding,
  question: string,
  history: ChatMessage[] = [],
): Promise<ConsultantReply> {
  const log: ToolLogEntry[] = [];
  const messages: Record<string, unknown>[] = [
    { role: "system", content: SYSTEM_PROMPT },
    ...history,
    { role: "user", content: question },
  ];

  try {
    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      const response = await ai.run(MODEL, {
        messages,
        tools: toolDefinitions,
        // После последнего круга функции запрещены: модель должна ответить текстом.
        tool_choice: round < MAX_TOOL_ROUNDS ? "auto" : "none",
        // Workers AI иногда склеивает параллельные вызовы в один нечитаемый JSON
        // ({"category":"tea"}{"category":"brewing"}), поэтому просим по одному.
        parallel_tool_calls: false,
        temperature: 0.2,
        max_completion_tokens: 2048,
      });
      const { text, calls } = readReply(response, round);

      if (calls.length === 0 || round === MAX_TOOL_ROUNDS) {
        // Вместо ответа модель может прислать служебную разметку вызова — покупателю её не показываем.
        if (!text || text.includes("<|tool_call")) throw new Error("no usable model answer");
        return { answer: text, log };
      }

      messages.push({
        role: "assistant",
        content: text,
        // Нечитаемые аргументы модели обратно не отправляем: вместо них {}.
        tool_calls: calls.map((c) => ({
          id: c.id,
          type: "function",
          function: { name: c.name, arguments: JSON.stringify(c.args) },
        })),
      });

      for (const call of calls) {
        // С нечитаемыми аргументами функцию не выполняем: {} означало бы «весь каталог».
        const result: ToolResult = call.readable
          ? runTool(call.name, call.args)
          : { ok: false, error: "Аргументы не удалось прочитать как JSON-объект. Повтори вызов: один вызов — один JSON-объект" };
        log.push(toLogEntry(call, result));
        messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(result) });
      }
    }
    throw new Error("unreachable");
  } catch (cause) {
    throw new ConsultantFailure("consultant failed", log, { cause });
  }
}
