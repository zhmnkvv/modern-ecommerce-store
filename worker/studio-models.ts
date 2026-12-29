import { MAX_IMAGE_BYTES, OUTPUT_HEIGHT, OUTPUT_WIDTH, PRODUCT_GUARD } from "../src/lib/studio";
import { isPlainObject } from "./args";
import { MODEL, type AiBinding } from "./consultant";

export const IMAGE_MODEL = "@cf/black-forest-labs/flux-2-klein-4b";
export const TRANSLATION_MODEL = MODEL;

/** Ошибка модели или её ответа; message подходит для показа человеку. */
export class ModelError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ModelError";
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ModelError(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

const TRANSLATOR_PROMPT = `You translate prompts for a product photo studio from Russian into English.
Translate exactly and completely. Keep every instruction and its meaning. Do not add, remove, soften or embellish anything, and do not add details the user did not write.
Keep product names, brand names, numbers and text in quotes unchanged.
Keep line breaks exactly: one output line for each input line. Do not split or join lines.
Photography terms: «предметная фотография» is "product photography", «упаковка» is "package".
Output only the English translation, without quotes, notes or explanations.`;

const CYRILLIC = /[а-яё]/gi;
const LATIN = /[a-z]/gi;

/** Перевод нельзя пускать в генерацию, если он пустой, не английский или раздут. */
export function checkTranslation(ru: string, en: string): string | null {
  if (en === "") return "Модель вернула пустой перевод";
  if (en.length > ru.length * 4 + 200) return "Перевод подозрительно длинный";
  const latin = en.match(LATIN)?.length ?? 0;
  const cyrillic = en.match(CYRILLIC)?.length ?? 0;
  if (latin < 3 || cyrillic > latin) return "Модель вернула не английский текст";
  return null;
}

function cleanTranslation(text: string): string {
  return text
    .trim()
    .replace(/^(english translation|translation)\s*:\s*/i, "")
    .replace(/^["«“](.*)["»”]$/s, "$1")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n");
}

export async function translatePrompt(ai: AiBinding, ru: string): Promise<string> {
  let response: unknown;
  try {
    response = await withTimeout(
      ai.run(TRANSLATION_MODEL, {
        messages: [
          { role: "system", content: TRANSLATOR_PROMPT },
          { role: "user", content: ru },
        ],
        temperature: 0,
        max_completion_tokens: 1024,
        // Для перевода рассуждения не нужны: без них ответ в несколько раз быстрее.
        chat_template_kwargs: { enable_thinking: false },
      }),
      45_000,
      "Переводчик не ответил вовремя",
    );
  } catch (e) {
    throw e instanceof ModelError ? e : new ModelError("Модель перевода недоступна", { cause: e });
  }

  const choice = isPlainObject(response) && Array.isArray(response.choices) ? response.choices[0] : undefined;
  const message = isPlainObject(choice) && isPlainObject(choice.message) ? choice.message : undefined;
  const en = cleanTranslation(typeof message?.content === "string" ? message.content : "");
  const problem = checkTranslation(ru, en);
  if (problem) throw new ModelError(`${problem}. Генерация не запускалась, попробуйте ещё раз`);
  return en;
}

/** Текст для Flux: перевод покупателя и постоянные правила сохранения товара. */
export const modelPrompt = (en: string, rules: string = PRODUCT_GUARD) => `${en}\n\n${rules}`;

export interface EditedImage {
  bytes: Uint8Array<ArrayBuffer>;
  contentType: "image/jpeg" | "image/png";
}

function detectType(bytes: Uint8Array): EditedImage["contentType"] | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  return null;
}

/** Картинка от модели проверяется как любые внешние данные: тип и размер. */
export function decodeImage(base64: unknown): EditedImage {
  if (typeof base64 !== "string" || base64.length < 100) throw new ModelError("Модель не вернула изображение");
  if (base64.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 4) throw new ModelError("Изображение слишком большое, не сохранено");
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  } catch {
    throw new ModelError("Модель вернула повреждённое изображение");
  }
  const contentType = detectType(bytes);
  if (!contentType) throw new ModelError("Модель вернула файл, который не похож на JPEG или PNG");
  if (bytes.byteLength > MAX_IMAGE_BYTES) throw new ModelError("Изображение слишком большое, не сохранено");
  return { bytes, contentType };
}

/**
 * Редактирование: исходное фото уходит в Flux как input_image_0 (multipart),
 * поэтому модель меняет сцену вокруг этого товара, а не рисует новый.
 */
export async function editPhoto(ai: AiBinding, source: Uint8Array<ArrayBuffer>, en: string, rules: string = PRODUCT_GUARD): Promise<EditedImage> {
  const form = new FormData();
  form.append("prompt", modelPrompt(en, rules));
  form.append("input_image_0", new Blob([source], { type: "image/jpeg" }), "source.jpg");
  form.append("width", String(OUTPUT_WIDTH));
  form.append("height", String(OUTPUT_HEIGHT));
  // Workers AI ждёт поток multipart вместе с его content-type (с boundary).
  const multipart = new Request("http://form.local", { method: "POST", body: form });

  let response: unknown;
  try {
    response = await withTimeout(
      ai.run(IMAGE_MODEL, {
        multipart: { body: multipart.body, contentType: multipart.headers.get("content-type") ?? "multipart/form-data" },
      }),
      90_000,
      "Генерация заняла слишком много времени",
    );
  } catch (e) {
    throw e instanceof ModelError ? e : new ModelError("Модель генерации недоступна", { cause: e });
  }
  return decodeImage(isPlainObject(response) ? response.image : undefined);
}
