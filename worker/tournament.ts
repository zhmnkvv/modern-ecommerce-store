import { PRODUCT_GUARD, RULES_LIST_EN } from "../src/lib/studio-rules";
import { validateStudioPrompt } from "../src/lib/studio";
import {
  appendLines,
  BRANCHES,
  candidateKey,
  candidateLabel,
  candidates,
  DEFAULT_ATTEMPTS,
  fluxPrompt,
  nextStep,
  shuffle,
  stepId,
  tournamentTally,
  VOTERS,
  type Attempt,
  type BranchId,
  type PromptLine,
  type Step,
  type Tournament,
  type TournamentSummary,
  type Vote,
  type VoterId,
} from "../src/lib/tournament";
import type { Product } from "../src/types";
import { isPlainObject, unknownKeys } from "./args";
import { defaultDeps, loadSource, productFrom, readJson, underLimit, type StudioDeps, type StudioEnv } from "./studio";
import { editPhoto, ModelError, translatePrompt } from "./studio-models";
import { newVersionId, PhotoStore, StorageError, TOURNAMENT_ID } from "./studio-store";
import { improvePrompt, reviewImage, voteOneByOne, voteTogether, type BallotImage, type ImageInput } from "./tournament-models";

/*
 * API турнира картинок (только для сотрудников, за Cloudflare Access):
 *   GET  /api/studio/tournaments              — список турниров
 *   POST /api/studio/tournaments              — создать турнир {product_id, prompt}; модели ещё не работают
 *   GET  /api/studio/tournaments/:id          — турнир целиком
 *   POST /api/studio/tournaments/:id/step     — выполнить следующий шаг; {retry_vote} — повторить голос модели
 *
 * Каждый шаг — одна работа одной модели, поэтому запрос укладывается в лимиты
 * Worker, а страница показывает прогресс. Шаги запускает только человек: открыть
 * страницу — не значит потратить нейроны.
 */

/**
 * Не больше турниров в день. Один турнир — около 900 нейронов (4 картинки Flux
 * примерно по 109 и около 480 на Gemma и голоса, измерено), а бесплатный лимит
 * Workers AI — 10 000 нейронов в день на весь аккаунт, включая консультанта.
 */
export const MAX_TOURNAMENTS_PER_DAY = 6;
/** Сколько раз шаги могут упасть, прежде чем турнир остановится. */
export const MAX_FAILURES = 8;
/** Шаг считается выполняющимся столько времени; потом блокировка снимается. */
const LOCK_MS = 180_000;
/** Второй турнир по тому же товару в течение этого времени — почти наверняка двойной клик. */
const DUPLICATE_MS = 120_000;

export interface TournamentDeps extends StudioDeps {
  now(): Date;
  random(): number;
}

const defaultTournamentDeps: TournamentDeps = { ...defaultDeps, now: () => new Date(), random: Math.random };

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const fail = (error: string, status: number, extra: Record<string, unknown> = {}) => json({ error, ...extra }, status);

const imageUrl = (id: string) => `/api/studio/images/${id}`;

export function summarize(t: Tournament): TournamentSummary {
  const result = t.status === "done" ? tournamentTally(t) : null;
  const winnerKey = result?.outcome === "winner" ? result.leaders[0] : null;
  const winner = winnerKey ? candidates(t).find((c) => c.key === winnerKey) : undefined;
  return {
    id: t.id,
    product_id: t.product_id,
    prompt_ru: t.prompt_ru,
    status: t.status,
    created_at: t.created_at,
    result,
    winner_image_url: winner?.attempt.image_url ?? null,
  };
}

export function newTournament(product: Product, promptRu: string, deps: Pick<TournamentDeps, "now" | "random">, attempts = DEFAULT_ATTEMPTS): Tournament {
  const now = deps.now();
  const keys = BRANCHES.flatMap((b) => Array.from({ length: attempts }, (_, i) => candidateKey(b, i + 1)));
  return {
    id: `t${newVersionId(now.getTime())}`,
    product_id: product.id,
    prompt_ru: promptRu,
    attempts_per_branch: attempts,
    rules_en: PRODUCT_GUARD,
    branches: { A: { id: "A", lines: [], attempts: [] }, B: { id: "B", lines: [], attempts: [] } },
    ballot: shuffle(keys, deps.random),
    votes: [],
    status: "running",
    error: null,
    failures: 0,
    lock: null,
    created_at: now.toISOString(),
    updated_at: now.toISOString(),
  };
}

/** Перевод моего промпта построчно: строка по-русски рядом со своей строкой по-английски. */
export function pairLines(ru: string, en: string): PromptLine[] {
  const ruLines = ru.split("\n").map((l) => l.trim()).filter(Boolean);
  const enLines = en.split("\n").map((l) => l.trim()).filter(Boolean);
  if (ruLines.length === enLines.length) return enLines.map((line, i) => ({ en: line, ru: ruLines[i], source: "user", attempt: 1 }));
  return [{ en: enLines.join(" "), ru: ruLines.join(" "), source: "user", attempt: 1 }];
}

/** Строки следующей попытки: все прежние плюс исправления проверки. Ничего не удаляется. */
export function linesForAttempt(t: Tournament, branch: BranchId, attempt: number): { lines: PromptLine[]; added: PromptLine[] } {
  const b = t.branches[branch];
  if (attempt === 1) return { lines: [...b.lines], added: [] };
  const previous = b.attempts.find((a) => a.number === attempt - 1);
  if (!previous?.review) throw new Error("previous attempt is not reviewed");
  const lines = appendLines(previous.lines, previous.review.fixes);
  return { lines, added: lines.slice(previous.lines.length) };
}

async function loadImage(store: PhotoStore, id: string): Promise<ImageInput> {
  const image = await store.getImage(id);
  if (!image) throw new ModelError("Картинка турнира не найдена в хранилище");
  return { bytes: new Uint8Array(image.bytes), contentType: image.contentType };
}

interface StepContext {
  env: StudioEnv;
  store: PhotoStore;
  deps: TournamentDeps;
  product: Product;
  source: () => Promise<ImageInput>;
}

async function runStep(t: Tournament, step: Step, ctx: StepContext): Promise<void> {
  const { env, store, product } = ctx;
  const now = () => ctx.deps.now().toISOString();

  if (step.kind === "prepare" && step.branch === "A") {
    // Ветка А: мой промпт без изменений — только перевод на английский для Flux.
    const en = await translatePrompt(env.AI, t.prompt_ru);
    t.branches.A.lines = pairLines(t.prompt_ru, en);
    return;
  }

  if (step.kind === "prepare" && step.branch === "B") {
    const improved = await improvePrompt(env.AI, { product, promptRu: t.prompt_ru, source: await ctx.source(), rules: RULES_LIST_EN });
    t.branches.B.lines = improved.lines;
    t.branches.B.note_ru = improved.note_ru;
    return;
  }

  if (step.kind === "generate") {
    const { lines, added } = linesForAttempt(t, step.branch, step.attempt);
    const source = await ctx.source();
    const image = await editPhoto(env.AI, source.bytes as Uint8Array<ArrayBuffer>, lines.map((l) => l.en).join("\n"), t.rules_en);
    const id = newVersionId(ctx.deps.now().getTime());
    await store.saveImage(id, product.id, image.bytes, image.contentType);
    const attempt: Attempt = {
      number: step.attempt,
      image_id: id,
      image_url: imageUrl(id),
      lines,
      model_prompt: fluxPrompt(lines, t.rules_en),
      added,
      created_at: now(),
    };
    t.branches[step.branch].attempts.push(attempt);
    return;
  }

  if (step.kind === "review") {
    const attempt = t.branches[step.branch].attempts.find((a) => a.number === step.attempt);
    if (!attempt) throw new Error("attempt not found");
    const review = await reviewImage(env.AI, {
      product,
      promptRu: t.prompt_ru,
      lines: attempt.lines,
      rules: RULES_LIST_EN,
      source: await ctx.source(),
      image: await loadImage(store, attempt.image_id),
      nextAttempt: step.attempt + 1,
    });
    // Исправления, повторяющие уже существующие строки, не нужны.
    const fixes = appendLines(attempt.lines, review.fixes).slice(attempt.lines.length);
    attempt.review = { ...review, fixes, created_at: now() };
    return;
  }

  if (step.kind === "vote") {
    t.votes = t.votes.filter((v) => v.voter !== step.voter);
    t.votes.push(await castVote(t, step.voter, ctx));
  }
}

/** Голос одной модели. Ошибка модели становится голосом со статусом error: турнир идёт дальше. */
async function castVote(t: Tournament, voterId: VoterId, ctx: StepContext): Promise<Vote> {
  const voter = VOTERS.find((v) => v.id === voterId)!;
  const created_at = ctx.deps.now().toISOString();
  const byKey = new Map(candidates(t).map((c) => [c.key, c.attempt]));
  const keys = t.ballot.filter((k) => byKey.has(k));
  try {
    const ballot: BallotImage[] = [];
    for (const [i, key] of keys.entries()) ballot.push({ number: i + 1, image: await loadImage(ctx.store, byKey.get(key)!.image_id) });
    const input = { product: ctx.product, promptRu: t.prompt_ru, rules: RULES_LIST_EN, source: await ctx.source(), ballot };
    const keyOf = (n: number) => keys[n - 1];

    if (voter.method === "together") {
      const { choice, reason } = await voteTogether(ctx.env.AI, voter, input);
      return { voter: voter.id, model: voter.model, status: "done", choice: keyOf(choice), reason, created_at };
    }

    const { scores, reasons } = await voteOneByOne(ctx.env.AI, voter, input);
    const byCandidate = Object.fromEntries(Object.entries(scores).map(([n, s]) => [keyOf(Number(n)), s]));
    const best = Math.max(...Object.values(scores));
    const top = Object.keys(scores).map(Number).filter((n) => scores[n] === best);
    if (top.length > 1) {
      return {
        voter: voter.id,
        model: voter.model,
        status: "abstain",
        scores: byCandidate,
        reason: `Одинаковая лучшая оценка ${best} у картинок ${top.map((n) => candidateLabel(keyOf(n))).join(", ")}: модель не выбрала одну, голос не засчитан.`,
        created_at,
      };
    }
    return { voter: voter.id, model: voter.model, status: "done", choice: keyOf(top[0]), reason: reasons[top[0]], scores: byCandidate, created_at };
  } catch (e) {
    if (!(e instanceof ModelError)) throw e;
    console.error("tournament vote:", voter.id, e.message, e.cause instanceof Error ? e.cause.message.slice(0, 200) : "");
    return { voter: voter.id, model: voter.model, status: "error", error: e.message, created_at };
  }
}

async function handleStep(request: Request, env: StudioEnv, store: PhotoStore, id: string, deps: TournamentDeps): Promise<Response> {
  const body = await readJson(request);
  if (body instanceof Response) return body;
  if (unknownKeys(body, ["retry_vote"])) return fail("Лишние поля в запросе", 400);

  const t = await store.getTournament(id);
  if (!t) return fail("Турнир не найден", 404);
  const product = productFrom(t.product_id);
  if (!product) return fail("Товар турнира не найден", 404);

  const now = deps.now();
  if (t.lock && now.getTime() - Date.parse(t.lock.at) < LOCK_MS) {
    return fail("Этот шаг уже выполняется. Дождитесь результата", 409, { step: t.lock.step });
  }

  if (body.retry_vote !== undefined) {
    const vote = t.votes.find((v) => v.voter === body.retry_vote);
    if (!vote) return fail("Эта модель ещё не голосовала", 400);
    // Повторить можно голос с ошибкой или без выбора; засчитанный голос не переигрывается.
    if (vote.status === "done") return fail("Повторить можно только голос, который не удался или не засчитан", 409);
    t.votes = t.votes.filter((v) => v !== vote);
  }

  const step = nextStep(t);
  if (step.kind === "done") {
    if (t.status !== "done") {
      t.status = "done";
      await store.saveTournament(t);
      await store.putSummary(summarize(t));
    }
    return json(t);
  }
  if (t.failures >= MAX_FAILURES) {
    return fail("В этом турнире слишком много ошибок. Начните новый турнир", 409);
  }

  // Блокировка сохраняется до работы модели: второй такой же запрос получит 409.
  t.lock = { step: stepId(step), at: now.toISOString() };
  t.status = "running";
  await store.saveTournament(t);

  let sourceCache: Promise<ImageInput> | undefined;
  let neurons = 0;
  // Учёт расхода: те же вызовы модели, плюс сумма usage.neurons из ответов.
  const countingAi = {
    async run(model: string, input: Record<string, unknown>) {
      const response = await env.AI.run(model, input);
      const usage = isPlainObject(response) && isPlainObject(response.usage) ? response.usage.neurons : undefined;
      if (typeof usage === "number" && Number.isFinite(usage)) neurons += usage;
      return response;
    },
  };
  const ctx: StepContext = {
    env: { ...env, AI: countingAi },
    store,
    deps,
    product,
    source: () => (sourceCache ??= loadSource(product, deps).then((bytes) => ({ bytes, contentType: "image/jpeg" }))),
  };

  try {
    await runStep(t, step, ctx);
    t.error = null;
    t.status = nextStep(t).kind === "done" ? "done" : "running";
  } catch (e) {
    if (!(e instanceof ModelError)) {
      t.lock = null;
      await store.saveTournament(t).catch(() => {});
      throw e;
    }
    console.error("tournament step:", stepId(step), e.message, e.cause instanceof Error ? e.cause.message.slice(0, 200) : "");
    t.error = { step: stepId(step), message: e.message };
    t.failures += 1;
    t.status = "error";
  }
  if (neurons > 0) t.neurons = { ...t.neurons, [stepId(step)]: Math.round(((t.neurons?.[stepId(step)] ?? 0) + neurons) * 10) / 10 };
  t.lock = null;
  t.updated_at = deps.now().toISOString();
  await store.saveTournament(t);
  await store.putSummary(summarize(t));
  return json(t);
}

async function handleCreate(request: Request, env: StudioEnv, store: PhotoStore, deps: TournamentDeps): Promise<Response> {
  const body = await readJson(request);
  if (body instanceof Response) return body;
  if (unknownKeys(body, ["product_id", "prompt"])) return fail("Лишние поля в запросе", 400);
  const product = productFrom(body.product_id);
  if (!product) return fail("Товар не найден", 404);
  const invalid = validateStudioPrompt(body.prompt);
  if (invalid || typeof body.prompt !== "string") return fail(invalid ?? "Напишите промпт", 400);

  const now = deps.now();
  const recent = (await store.listTournaments()).find(
    (t) => t.product_id === product.id && t.status === "running" && now.getTime() - Date.parse(t.created_at) < DUPLICATE_MS,
  );
  if (recent) return fail("Турнир по этому товару только что начат", 409, { tournament_id: recent.id });

  if (!(await underLimit(request, env))) return fail("Слишком много запросов. Подождите минуту", 429);
  const today = await store.countTournamentToday(now.toISOString().slice(0, 10));
  if (today > MAX_TOURNAMENTS_PER_DAY) {
    return fail(`Сегодня уже начато ${MAX_TOURNAMENTS_PER_DAY} турниров — это дневной предел, чтобы не исчерпать лимит Workers AI`, 429);
  }

  const t = newTournament(product, body.prompt.trim(), deps);
  await store.saveTournament(t);
  await store.putSummary(summarize(t));
  return json(t, 201);
}

export async function handleTournaments(
  request: Request,
  env: StudioEnv,
  deps: TournamentDeps = defaultTournamentDeps,
): Promise<Response> {
  const parts = new URL(request.url).pathname.split("/").slice(4); // ["", "api", "studio", "tournaments", ...]
  if (!env.PHOTOS) return fail("Хранилище фотографий не подключено", 503);
  const store = new PhotoStore(env.PHOTOS);

  try {
    if (parts.length === 0 || (parts.length === 1 && parts[0] === "")) {
      if (request.method === "GET") return json({ tournaments: await store.listTournaments() });
      return handleCreate(request, env, store, deps);
    }
    const id = parts[0];
    if (!TOURNAMENT_ID.test(id)) return fail("Турнир не найден", 404);
    if (parts.length === 1) {
      if (request.method !== "GET") return fail("Используйте GET", 405);
      const t = await store.getTournament(id);
      return t ? json(t) : fail("Турнир не найден", 404);
    }
    if (parts.length === 2 && parts[1] === "step") return handleStep(request, env, store, id, deps);
    return fail("Не найдено", 404);
  } catch (e) {
    console.error("tournament:", e instanceof Error ? `${e.name}: ${String(e.cause ?? e.message).slice(0, 200)}` : "unknown");
    if (e instanceof ModelError) return fail(e.message, 502);
    if (e instanceof StorageError) return fail("Хранилище фотографий сейчас недоступно. Попробуйте позже", 503);
    if (e instanceof RangeError) return fail("Изображение слишком большое, не сохранено", 413);
    return fail("Турнир сейчас недоступен", 500);
  }
}

