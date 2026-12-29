import type { Product } from "../src/types";
import { MAX_FIXES_PER_REVIEW, type PromptLine, type Review, type Voter } from "../src/lib/tournament";
import { isPlainObject } from "./args";
import type { AiBinding } from "./consultant";
import { ModelError } from "./studio-models";

/*
 * Модели турнира, которые смотрят на картинки.
 *
 * Формат изображений взят из официальных схем Workers AI (`cf ai get-model-schema`)
 * и проверен на живых моделях:
 *   - у всех трёх моделей картинка — часть сообщения:
 *       { type: "image_url", image_url: { url: "data:image/jpeg;base64,..." } };
 *   - Llama 4 Scout и Llama 3.2 принимают только data-URI («HTTP URL will not be accepted»);
 *   - Gemma 4 и Llama 4 Scout видят несколько картинок в одном сообщении;
 *   - Llama 3.2 Vision видит одну картинку на запрос, поэтому оценивает кандидатов по одному;
 *   - Llama 3.2 работает только после принятия лицензии Meta (один запрос "agree"
 *     от аккаунта); до этого Workers AI отвечает ошибкой 5016 «Model Agreement».
 */

export const VISION_MODEL = "@cf/google/gemma-4-26b-a4b-it";

export interface ImageInput {
  bytes: Uint8Array;
  contentType: string;
}

type ContentPart = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };

const base64 = (bytes: Uint8Array): string => {
  // Встроенный Uint8Array.prototype.toBase64 работает в рантайме Workers нативно и быстро.
  const native = (bytes as Uint8Array & { toBase64?: () => string }).toBase64;
  if (typeof native === "function") return native.call(bytes);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
};

export const dataUri = (image: ImageInput) => `data:${image.contentType};base64,${base64(image.bytes)}`;

export const imagePart = (image: ImageInput): ContentPart => ({ type: "image_url", image_url: { url: dataUri(image) } });
const text = (value: string): ContentPart => ({ type: "text", text: value });

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ModelError(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** Текст ответа: у моделей Workers AI он бывает в choices[0].message.content или в response. */
export function responseText(response: unknown): string {
  if (!isPlainObject(response)) return "";
  if (Array.isArray(response.choices)) {
    const choice = response.choices[0];
    const message = isPlainObject(choice) && isPlainObject(choice.message) ? choice.message : undefined;
    if (typeof message?.content === "string") return message.content;
  }
  return typeof response.response === "string" ? response.response : "";
}

/** Первый JSON-объект в ответе модели (модели любят обрамлять его ```json). */
export function extractJson(raw: string): Record<string, unknown> | null {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const value: unknown = JSON.parse(raw.slice(start, end + 1));
    return isPlainObject(value) ? value : null;
  } catch {
    return null;
  }
}

/** Понятная ошибка модели: отдельно — непринятая лицензия Llama 3.2. */
function modelFailure(name: string, e: unknown): ModelError {
  if (e instanceof ModelError) return e;
  const message = e instanceof Error ? e.message : String(e);
  if (/model agreement|5016/i.test(message)) {
    return new ModelError(`${name}: нужно принять лицензию модели в аккаунте Cloudflare (README → «ДЗ 20», раздел про Cloudflare)`, { cause: e });
  }
  return new ModelError(`${name} сейчас недоступна`, { cause: e });
}

type Message = { role: "system" | "user" | "assistant"; content: string | ContentPart[] };

function ask(ai: AiBinding, model: string, name: string, content: ContentPart[], maxTokens: number, system?: string): Promise<string> {
  return askMessages(ai, model, name, [...(system ? [{ role: "system" as const, content: system }] : []), { role: "user", content }], maxTokens);
}

async function askMessages(ai: AiBinding, model: string, name: string, messages: Message[], maxTokens: number): Promise<string> {
  let response: unknown;
  try {
    response = await withTimeout(
      ai.run(model, {
        messages,
        temperature: 0.2,
        // Имена полей из схем моделей: у Gemma — max_completion_tokens, у Llama — max_tokens.
        ...(model === VISION_MODEL
          ? { max_completion_tokens: maxTokens, chat_template_kwargs: { enable_thinking: false } }
          : { max_tokens: maxTokens }),
      }),
      90_000,
      `${name} не ответила вовремя`,
    );
  } catch (e) {
    throw modelFailure(name, e);
  }
  const answer = responseText(response).trim();
  if (!answer) throw new ModelError(`${name} вернула пустой ответ`);
  return answer;
}

const LATIN = /[a-z]/gi;
const CYRILLIC = /[а-яё]/gi;
const isEnglish = (s: string) => (s.match(LATIN)?.length ?? 0) >= 3 && (s.match(CYRILLIC)?.length ?? 0) === 0;

const cleanLine = (value: unknown, max: number) =>
  typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";

function parseLines(value: unknown, source: PromptLine["source"], attempt: number, limit: number): PromptLine[] {
  if (!Array.isArray(value)) return [];
  const lines: PromptLine[] = [];
  for (const item of value.slice(0, limit)) {
    if (!isPlainObject(item)) continue;
    const en = cleanLine(item.en, 300);
    const ru = cleanLine(item.ru, 300);
    if (en && isEnglish(en)) lines.push({ en, ru: ru || en, source, attempt });
  }
  return lines;
}

function productFacts(product: Product): string {
  return [
    `Product: ${product.name} (catalog text is in Russian).`,
    `Short description: ${product.shortDescription}.`,
    `Description: ${product.description}`,
    `Details: ${product.details.join("; ")}.`,
  ].join("\n");
}

const IMPROVER_SYSTEM = `You improve prompts for an AI product photo studio of an online coffee and tea shop.
An image editing model (FLUX.2) receives the ORIGINAL product photo and your prompt, and changes the scene around the product.
Rewrite the user's request into a better prompt that keeps the user's scene, and add what is missing for a good product photo:
the exact product as seen in the photo (type, shape, color, material, important details), its real size and proportions relative to the scene objects (use the catalog details, e.g. volume),
composition and framing, camera angle, lighting and exposure, background.
Do not change the user's idea of the scene. Do not invent new products, text or logos.
Write 3 to 8 short lines, each one instruction. Each line has an English version for the model and a Russian version for the shop employee.
Answer with JSON only: {"lines":[{"en":"...","ru":"..."}],"note_ru":"one sentence in Russian: what you added and why"}`;

/** Ветка Б: Gemma смотрит на исходное фото и данные товара и улучшает промпт до генерации. */
export async function improvePrompt(
  ai: AiBinding,
  input: { product: Product; promptRu: string; source: ImageInput; rules: string },
): Promise<{ lines: PromptLine[]; note_ru: string }> {
  const answer = await ask(
    ai,
    VISION_MODEL,
    "Gemma",
    [
      text("Original product photo:"),
      imagePart(input.source),
      text(
        `${productFacts(input.product)}\n\nUser request (Russian):\n${input.promptRu}\n\nThe studio will also append these general rules to your prompt, do not repeat them word for word:\n${input.rules}`,
      ),
    ],
    900,
    IMPROVER_SYSTEM,
  );
  const json = extractJson(answer);
  const lines = parseLines(json?.lines, "improved", 1, 8);
  if (lines.length === 0) throw new ModelError("Gemma не смогла улучшить промпт: ответ не в нужном формате. Повторите шаг");
  return { lines, note_ru: cleanLine(json?.note_ru, 400) };
}

const REVIEWER_SYSTEM = `You are a strict quality reviewer in a product photo studio.
You get the ORIGINAL product photo, a GENERATED photo, the user's request, the prompt that produced the generated photo, and general rules.
Compare the generated photo with the original product and the request. Find concrete visible problems: a different or deformed product, wrong proportions or size, changed shape or color, missing or extra parts (handles, lids, spouts), duplicates, extra objects, cropped product, bad exposure, the scene not matching the request.
For each important problem write one new prompt line that fixes it. A line must be a short positive instruction for the image model, must not repeat or contradict the existing prompt lines, and must not ask to remove earlier lines.
If the photo is good, return an empty fixes list.
Answer with JSON only: {"problems":["problem in Russian"],"fixes":[{"en":"new prompt line","ru":"the same in Russian"}],"summary_ru":"one sentence in Russian"}`;

/** Проверка картинки: Gemma видит исходное и созданное фото и предлагает новые строки промпта. */
export async function reviewImage(
  ai: AiBinding,
  input: { product: Product; promptRu: string; lines: PromptLine[]; rules: string; source: ImageInput; image: ImageInput; nextAttempt: number },
): Promise<Omit<Review, "created_at">> {
  const answer = await ask(
    ai,
    VISION_MODEL,
    "Gemma",
    [
      text("ORIGINAL product photo:"),
      imagePart(input.source),
      text("GENERATED photo to review:"),
      imagePart(input.image),
      text(
        `${productFacts(input.product)}\n\nUser request (Russian):\n${input.promptRu}\n\nPrompt lines used for the generated photo:\n${input.lines.map((l) => `- ${l.en}`).join("\n")}\n\nGeneral rules:\n${input.rules}\n\nWrite at most ${MAX_FIXES_PER_REVIEW} fixes.`,
      ),
    ],
    900,
    REVIEWER_SYSTEM,
  );
  const json = extractJson(answer);
  if (!json) throw new ModelError("Gemma вернула проверку не в нужном формате. Повторите шаг");
  const problems = Array.isArray(json.problems)
    ? json.problems.map((p) => cleanLine(p, 300)).filter(Boolean).slice(0, 6)
    : [];
  return {
    model: VISION_MODEL,
    problems,
    fixes: parseLines(json.fixes, "fix", input.nextAttempt, MAX_FIXES_PER_REVIEW),
    summary_ru: cleanLine(json.summary_ru, 400),
  };
}

export interface BallotImage {
  /** Номер на бюллетене: 1, 2, 3… Модель не знает, какой ветке он принадлежит. */
  number: number;
  image: ImageInput;
}

interface VoteInput {
  product: Product;
  promptRu: string;
  rules: string;
  source: ImageInput;
  ballot: BallotImage[];
}

const judgeTask = (input: VoteInput) =>
  `${productFacts(input.product)}\n\nUser request (Russian):\n${input.promptRu}\n\nGeneral rules for every product photo:\n${input.rules}`;

const VOTE_SYSTEM = `You are a judge in a product photo contest of an online shop. Look carefully at the images themselves.
The best candidate shows the SAME product as the original photo (same shape, proportions, color, details, exactly one product, nothing missing), follows the general rules, and matches the user's request.`;

/** Gemma и Llama 4 Scout: исходное фото и все кандидаты в одном сообщении, выбор одного. */
export async function voteTogether(
  ai: AiBinding,
  voter: Voter,
  input: VoteInput,
): Promise<{ choice: number; reason: string }> {
  const content: ContentPart[] = [text("ORIGINAL product photo:"), imagePart(input.source)];
  for (const item of input.ballot) content.push(text(`Candidate ${item.number}:`), imagePart(item.image));
  content.push(
    text(
      `${judgeTask(input)}\n\nChoose exactly one best candidate among ${input.ballot.map((b) => b.number).join(", ")}.\nAnswer with JSON only: {"choice": <candidate number>, "reason": "1-2 sentences in Russian about what you saw in the images"}`,
    ),
  );
  const answer = await ask(ai, voter.model, voter.name, content, 400, VOTE_SYSTEM);
  const json = extractJson(answer);
  const choice = typeof json?.choice === "string" ? Number(json.choice) : json?.choice;
  if (typeof choice !== "number" || !input.ballot.some((b) => b.number === choice)) {
    throw new ModelError(`${voter.name} не назвала номер картинки из списка. Голос не засчитан, его можно повторить`);
  }
  return { choice, reason: cleanLine(json?.reason, 500) };
}

/**
 * Оценка 0–100 из ответа модели. Шкала 100, а не 10: на шкале 10 модель в пробном
 * турнире поставила 10 двум картинкам, и голос превратился в ничью. Небольшие модели
 * не всегда отвечают чистым JSON: принимаются {"score": 85},
 * {"score": "85/100"}, «Score: 85» и «85 out of 100». Всё остальное — не оценка.
 */
export function parseScore(json: Record<string, unknown> | null, raw: string): number | null {
  const candidates: unknown[] = [json?.score];
  const named = /score"?\s*[:=]\s*"?(\d+(?:[.,]\d+)?)/i.exec(raw);
  const outOf = /(\d+(?:[.,]\d+)?)\s*(?:\/|out of|из)\s*100\b/i.exec(raw);
  candidates.push(named?.[1], outOf?.[1]);
  for (const value of candidates) {
    const n = typeof value === "number" ? value : typeof value === "string" ? Number.parseFloat(value.replace(",", ".")) : NaN;
    // Со шкалой вычетов модель может поставить 0 или уйти в минус: это «очень плохо», то есть 0.
    if (Number.isFinite(n) && n >= -100 && n <= 100) return Math.max(0, Math.round(n * 10) / 10);
  }
  return null;
}

/** Пояснение модели: поле reason из JSON, даже если модель забыла фигурные скобки. */
export function parseReason(json: Record<string, unknown> | null, raw: string): string {
  if (typeof json?.reason === "string") return cleanLine(json.reason, 500);
  const quoted = /"reason"\s*:\s*"((?:[^"\\]|\\.)*)"/i.exec(raw);
  if (quoted) return cleanLine(quoted[1].replace(/\\"/g, '"'), 500);
  return cleanLine(raw.replace(/\{[\s\S]*\}/, "").replace(/"?score"?\s*[:=]\s*"?[\d.,/ ]+"?,?/i, ""), 300);
}

/**
 * Шкала с вычетами. Без неё Llama 3.2 на живом турнире поставила 100 из 100 всем
 * четырём картинкам: «оцени от 1 до 100» она понимает как «есть ли товар на фото».
 * Вычеты заставляют сначала искать видимые недостатки, а оценку ставит модель сама.
 */
const SCORING_RUBRIC = `Score THIS image strictly. Start from 100 and subtract for every problem you can see:
- 30 if the product looks different from the original (shape, color, material, parts);
- 25 if there is a duplicate product or an extra copy of a part (two handles, two spouts);
- 20 if the product is cropped by the frame edge or hidden;
- 15 if the scene does not match the request (something requested is missing);
- 10 for unrealistic size or proportions, bad exposure, or extra objects that distract.
A perfect image is rare. First list the problems you see, then give the score.
Answer with JSON only: {"problems": ["..."], "score": <0-100>, "reason": "1-2 sentences in Russian about what you see"}`;

export const SCORE_FOLLOW_UP = `Based on what you saw in this image, score it strictly using the same rules: start from 100 and subtract for each visible problem. Reply with JSON only, nothing else: {"score": <0-100>, "reason": "1-2 sentences in Russian"}`;

/**
 * Llama 3.2 Vision: одна картинка на запрос. Сначала модель сама описывает
 * исходное фото (это её собственный взгляд на товар, не текст из промпта),
 * затем по одной оценивает каждого кандидата от 1 до 100.
 */
export async function voteOneByOne(
  ai: AiBinding,
  voter: Voter,
  input: VoteInput,
): Promise<{ scores: Record<number, number>; reasons: Record<number, string>; original: string }> {
  const original = await ask(
    ai,
    voter.model,
    voter.name,
    [
      imagePart(input.source),
      text("This is the original photo of a shop product. Describe the product precisely in 3-4 sentences: what it is, shape, proportions, colors, materials, important parts and how many items there are."),
    ],
    300,
  );
  const scores: Record<number, number> = {};
  const reasons: Record<number, string> = {};
  for (const item of input.ballot) {
    const question: Message = {
      role: "user",
      content: [
        imagePart(item.image),
        text(
          `This image is candidate ${item.number} in a product photo contest.\n\nDescription of the ORIGINAL product photo, made from that photo:\n${original.slice(0, 1500)}\n\n${judgeTask(input)}\n\n${VOTE_SYSTEM}\n\n${SCORING_RUBRIC}`,
        ),
      ],
    };
    let answer = await askMessages(ai, voter.model, voter.name, [question], 300);
    let json = extractJson(answer);
    let score = parseScore(json, answer);
    if (score === null) {
      // Запасной путь, проверенный на живой модели: Llama 3.2 иногда отвечает описанием
      // картинки без оценки. Тот же разговор (та же картинка и её собственный ответ)
      // продолжается одним вопросом — оценку модель ставит сама, по той же картинке.
      answer = await askMessages(
        ai,
        voter.model,
        voter.name,
        [question, { role: "assistant", content: answer }, { role: "user", content: SCORE_FOLLOW_UP }],
        200,
      );
      json = extractJson(answer);
      score = parseScore(json, answer);
    }
    if (score === null) {
      // В лог — начало ответа модели (без картинок и данных покупателей), чтобы понять, что не так.
      console.error("vote score unreadable:", voter.id, answer.slice(0, 300));
      throw new ModelError(`${voter.name} не поставила оценку картинке ${item.number}. Голос не засчитан, его можно повторить`);
    }
    scores[item.number] = score;
    reasons[item.number] = parseReason(json, answer);
  }
  return { scores, reasons, original };
}
