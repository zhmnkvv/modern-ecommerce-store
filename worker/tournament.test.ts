import { Miniflare } from "miniflare";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { products } from "../src/data/products";
import { parseRoute, studioUrl } from "../src/lib/studio";
import { PRODUCT_GUARD, STUDIO_RULES } from "../src/lib/studio-rules";
import {
  allSteps,
  appendLines,
  candidateLabel,
  nextStep,
  stepId,
  tally,
  VOTERS,
  type PromptLine,
  type Tournament,
  type Vote,
} from "../src/lib/tournament";
import type { StudioEnv } from "./studio";
import { IMAGE_MODEL } from "./studio-models";
import { PhotoStore, type KvStore } from "./studio-store";
import { handleTournaments, MAX_FAILURES, MAX_TOURNAMENTS_PER_DAY, pairLines, type TournamentDeps } from "./tournament";
import { dataUri, extractJson, parseReason, parseScore, responseText, SCORE_FOLLOW_UP, VISION_MODEL } from "./tournament-models";

/*
 * Турнир картинок. Хранилище — настоящий локальный KV из Miniflare, модели
 * подменены: каждая подставная модель отвечает по своей роли (перевод,
 * улучшение, проверка, голос) и запоминает, что получила, включая картинки.
 */

let mf: Miniflare;
let kv: KvStore;

beforeAll(async () => {
  mf = new Miniflare({
    workers: [
      {
        config: {
          name: "tournament-test",
          compatibilityDate: "2026-12-01",
          env: { PHOTOS: { type: "kv" } },
          manifest: {
            mainModule: "index.mjs",
            modulesRoot: "/",
            modules: { "index.mjs": { type: "esm", contents: "export default { fetch() { return new Response('') } }" } },
          },
        },
      },
    ],
  });
  kv = (await mf.getKVNamespace("PHOTOS")) as unknown as KvStore;
});
afterAll(() => mf?.dispose());
beforeEach(async () => {
  for (const { name } of (await kv.list({ prefix: "" })).keys) await kv.delete(name);
});

const MUG = products.find((p) => p.id === "ceramic-mug")!;
const PRESS = products.find((p) => p.id === "french-press")!;
const SCOUT = VOTERS.find((v) => v.id === "scout")!.model;
const LLAMA32 = VOTERS.find((v) => v.id === "llama32")!.model;

const SOURCE = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...Array.from({ length: 300 }, (_, i) => i % 256)]);
const SOURCE_URI = `data:image/jpeg;base64,${Buffer.from(SOURCE).toString("base64")}`;
/** Каждая картинка Flux своя: по байтам видно, какую именно получила модель. */
let generated = 0;
const nextJpeg = () => {
  const bytes = new Uint8Array(2000);
  bytes.set([0xff, 0xd8, 0xff, 0xe0, 0x42, ++generated]);
  return bytes;
};

type Call = { model: string; input: any; role: string; images: string[]; prompt?: string };

interface FakeOptions {
  /** Ответ модели голосования; Error — модель недоступна. */
  vote?: Partial<Record<"gemma" | "scout", string | Error>>;
  /** Оценки Llama 3.2 по порядку кандидатов; Error — модель недоступна. */
  llamaScores?: number[] | Error;
  flux?: Error[];
  improve?: string;
  /** Llama 3.2 сначала отвечает описанием без оценки (как живая модель иногда делает). */
  llamaDescribesFirst?: boolean;
  review?: (call: number) => string;
}

function fakeAi(options: FakeOptions = {}) {
  const calls: Call[] = [];
  const fluxErrors = [...(options.flux ?? [])];
  let reviews = 0;
  let llamaScore = 0;
  const reply = (content: string) => ({ choices: [{ message: { content } }] });

  return {
    calls,
    byRole: (role: string) => calls.filter((c) => c.role === role),
    async run(model: string, input: any) {
      if (model === IMAGE_MODEL) {
        const form = await new Response(input.multipart.body, { headers: { "content-type": input.multipart.contentType } }).formData();
        calls.push({ model, input, role: "flux", images: [], prompt: String(form.get("prompt")).replace(/\r\n/g, "\n") });
        const error = fluxErrors.shift();
        if (error) throw error;
        return { image: Buffer.from(nextJpeg()).toString("base64") };
      }
      const messages: any[] = input.messages;
      const system: string = messages.find((m) => m.role === "system")?.content ?? "";
      const user = messages.find((m) => m.role === "user");
      const parts: any[] = Array.isArray(user.content) ? user.content : [];
      const images = parts.filter((p) => p.type === "image_url").map((p) => p.image_url.url);
      const textOf = parts.filter((p) => p.type === "text").map((p) => p.text).join("\n");

      if (system.startsWith("You translate")) {
        calls.push({ model, input, role: "translate", images });
        return reply(user.content.replace(/[а-яё]+/gi, "word"));
      }
      if (system.startsWith("You improve")) {
        calls.push({ model, input, role: "improve", images });
        return reply(
          options.improve ??
            '```json\n{"lines":[{"en":"Place the mug on a wooden windowsill in soft morning light.","ru":"Кружка на деревянном подоконнике, мягкий утренний свет."},{"en":"The mug is about 9 cm tall, slightly smaller than the plate.","ru":"Кружка около 9 см, чуть меньше тарелки."}],"note_ru":"Добавила размер и свет."}\n```',
        );
      }
      if (system.startsWith("You are a strict quality reviewer")) {
        calls.push({ model, input, role: "review", images });
        reviews += 1;
        return reply(
          options.review?.(reviews) ??
            JSON.stringify({
              problems: [`Проблема ${reviews}`],
              fixes: [{ en: `Fix number ${reviews}: keep one mug only.`, ru: `Исправление ${reviews}` }],
              summary_ru: "Есть что исправить.",
            }),
        );
      }
      if (system.startsWith("You are a judge")) {
        const voter = model === VISION_MODEL ? "gemma" : "scout";
        calls.push({ model, input, role: `vote-${voter}`, images });
        const answer = options.vote?.[voter] ?? '{"choice": 2, "reason": "Кандидат 2 точнее всего повторяет кружку."}';
        if (answer instanceof Error) throw answer;
        return { ...reply(answer), usage: { neurons: voter === "gemma" ? 12.34 : 20 } };
      }
      if (model === LLAMA32) {
        const followUp = messages.length === 3 && messages[1].role === "assistant";
        calls.push({ model, input, role: textOf.includes("Describe the product") ? "llama-describe" : followUp ? "llama-follow-up" : "llama-score", images });
        if (options.llamaDescribesFirst && !followUp && !textOf.includes("Describe the product")) {
          return { response: "The image is a product photo of a mug on a windowsill." };
        }
        if (options.llamaScores instanceof Error) throw options.llamaScores;
        if (textOf.includes("Describe the product")) return { response: "A green speckled ceramic mug, one item." };
        // По умолчанию оценки разные (5, 6, 7, 8): одинаковые — это честная ничья модели.
        const score = options.llamaScores?.[llamaScore] ?? 5 + llamaScore;
        llamaScore += 1;
        return { response: `{"score": ${score}, "reason": "Оценка ${score}."}` };
      }
      throw new Error(`unexpected model ${model}`);
    },
  };
}

let clock = Date.parse("2026-12-29T10:00:00Z");
const deps: TournamentDeps = {
  fetchSource: async () => new Response(SOURCE, { headers: { "content-type": "image/jpeg" } }),
  now: () => new Date(clock),
  // Без перемешивания: порядок на бюллетене A1, A2, B1, B2 — так проще проверять.
  random: () => 0.999,
};

function arena(ai = fakeAi(), env: Partial<StudioEnv> = {}) {
  const fullEnv = { AI: ai, PHOTOS: kv, ...env } as StudioEnv;
  const read = async (method: string, path: string, body?: unknown) => {
    const res = await handleTournaments(
      new Request(`https://shop.test${path}`, {
        method,
        headers: { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      fullEnv,
      deps,
    );
    return { status: res.status, body: (await res.json()) as any };
  };
  const create = (productId = MUG.id, prompt = "Поставь кружку на подоконник.\nРядом круассан.") =>
    read("POST", "/api/studio/tournaments", { product_id: productId, prompt });
  const step = (id: string, body: unknown = {}) => read("POST", `/api/studio/tournaments/${id}/step`, body);
  /** Шаги подряд, как кнопка на странице: до конца или до ошибки. */
  const runAll = async (id: string) => {
    const done: string[] = [];
    for (let i = 0; i < 30; i++) {
      const before = (await read("GET", `/api/studio/tournaments/${id}`)).body as Tournament;
      const res = await step(id);
      done.push(stepId(nextStep(before)));
      if (res.body.status !== "running") return { t: res.body as Tournament, done };
    }
    throw new Error("tournament did not finish");
  };
  return { ai, read, create, step, runAll };
}

beforeEach(() => {
  clock += 10 * 60_000;
  generated = 0;
});

describe("две ветки турнира", () => {
  it("проходит все шаги по порядку и сохраняет 4 картинки", async () => {
    const a = arena();
    const created = await a.create();
    expect(created.status).toBe(201);
    expect(a.ai.calls).toHaveLength(0); // создание турнира модели не запускает

    const { t, done } = await a.runAll(created.body.id);
    expect(t.status).toBe("done");
    expect(done).toEqual(allSteps(2).map(stepId));
    expect(done).toEqual([
      "prepare-A",
      "prepare-B",
      "generate-A1",
      "generate-B1",
      "review-A1",
      "generate-A2",
      "review-B1",
      "generate-B2",
      "review-A2",
      "review-B2",
      "vote-gemma",
      "vote-scout",
      "vote-llama32",
    ]);
    for (const branch of ["A", "B"] as const) {
      expect(t.branches[branch].attempts.map((x) => x.number)).toEqual([1, 2]);
      for (const attempt of t.branches[branch].attempts) {
        expect(await kv.get(`image:${attempt.image_id}`, "arrayBuffer")).not.toBeNull();
        expect(attempt.review?.problems.length).toBeGreaterThan(0);
      }
    }
    expect(a.ai.byRole("flux")).toHaveLength(4);
    // Картинки турнира — не версии товара: история версий не меняется.
    expect(await new PhotoStore(kv).listVersions(MUG.id)).toEqual([]);
  });

  it("ветка А — мой промпт без изменений, только перевод и общие правила", async () => {
    const a = arena();
    const { t } = await a.runAll((await a.create()).body.id);
    const lines = t.branches.A.lines;
    expect(lines.map((l) => [l.source, l.ru])).toEqual([
      ["user", "Поставь кружку на подоконник."],
      ["user", "Рядом круассан."],
    ]);
    expect(a.ai.byRole("translate")[0].input.messages[1].content).toBe("Поставь кружку на подоконник.\nРядом круассан.");
    const fluxA1 = a.ai.byRole("flux")[0].prompt!;
    expect(fluxA1).toBe(`${lines.map((l) => l.en).join("\n")}\n\n${PRODUCT_GUARD}`);
    expect(fluxA1).not.toContain("windowsill in soft morning light"); // улучшения из ветки Б сюда не попадают
  });

  it("ветка Б — Gemma улучшает промпт по исходному фото и данным товара до генерации", async () => {
    const a = arena();
    const { t } = await a.runAll((await a.create()).body.id);
    const improve = a.ai.byRole("improve");
    expect(improve).toHaveLength(1);
    expect(improve[0].model).toBe(VISION_MODEL);
    expect(improve[0].images).toEqual([SOURCE_URI]);
    const text = improve[0].input.messages[1].content.map((p: any) => p.text ?? "").join("\n");
    expect(text).toContain("Поставь кружку на подоконник.");
    expect(text).toContain("Объём: 300 мл"); // реальные данные товара для пропорций
    expect(text).toContain(STUDIO_RULES[0].en);

    expect(t.branches.B.lines.every((l) => l.source === "improved")).toBe(true);
    expect(t.branches.B.note_ru).toBe("Добавила размер и свет.");
    const fluxB1 = a.ai.byRole("flux")[1].prompt!;
    expect(fluxB1).toBe(`Place the mug on a wooden windowsill in soft morning light.\nThe mug is about 9 cm tall, slightly smaller than the plate.\n\n${PRODUCT_GUARD}`);
  });

  it("неразборчивое улучшение — ошибка шага, генерация не запускается", async () => {
    const a = arena(fakeAi({ improve: "Sorry, I cannot help." }));
    const { body } = await a.create();
    await a.step(body.id); // prepare-A
    const res = await a.step(body.id); // prepare-B
    expect(res.body.status).toBe("error");
    expect(res.body.error).toMatchObject({ step: "prepare-B", message: expect.stringContaining("Gemma не смогла улучшить промпт") });
    expect(a.ai.byRole("flux")).toHaveLength(0);
  });
});

describe("накопление строк промпта", () => {
  it("следующая попытка — все прежние строки без изменений плюс исправления проверки", async () => {
    const a = arena();
    const { t } = await a.runAll((await a.create()).body.id);
    for (const branch of ["A", "B"] as const) {
      const [first, second] = t.branches[branch].attempts;
      expect(second.lines.slice(0, first.lines.length)).toEqual(first.lines);
      expect(second.added).toEqual(first.review!.fixes);
      expect(second.lines).toEqual([...first.lines, ...first.review!.fixes]);
      expect(second.added.every((l) => l.source === "fix" && l.attempt === 2)).toBe(true);
      expect(second.model_prompt.startsWith(second.lines.map((l) => l.en).join("\n"))).toBe(true);
    }
    // Проверка видит именно ту картинку, которую проверяет, и исходное фото.
    const review = a.ai.byRole("review")[0];
    expect(review.images).toHaveLength(2);
    expect(review.images[0]).toBe(SOURCE_URI);
    expect(Buffer.from(review.images[1].split(",")[1], "base64")[5]).toBe(1); // первая картинка Flux
  });

  it("appendLines только дописывает: старые строки не меняются, повторы не добавляются", () => {
    const line = (en: string, attempt = 1): PromptLine => ({ en, ru: en, source: "fix", attempt });
    const before = [line("Keep one mug."), line("Soft light.")];
    const frozen = JSON.stringify(before);
    const after = appendLines(before, [line("keep one mug", 2), line("Show the handle.", 2), line("  ", 2), line("Show the handle.", 2)]);
    expect(after.map((l) => l.en)).toEqual(["Keep one mug.", "Soft light.", "Show the handle."]);
    expect(JSON.stringify(before)).toBe(frozen);
  });

  it("проверка без исправлений: следующая попытка с тем же промптом", async () => {
    const a = arena(fakeAi({ review: () => '{"problems":[],"fixes":[],"summary_ru":"Хорошо."}' }));
    const { t } = await a.runAll((await a.create()).body.id);
    expect(t.branches.A.attempts[1].lines).toEqual(t.branches.A.attempts[0].lines);
    expect(t.branches.A.attempts[1].added).toEqual([]);
  });

  it("исправление, повторяющее уже существующую строку, не дописывается", async () => {
    const a = arena(fakeAi({ review: () => '{"problems":["x"],"fixes":[{"en":"Place the mug on a wooden windowsill in soft morning light.","ru":"повтор"}],"summary_ru":""}' }));
    const { t } = await a.runAll((await a.create()).body.id);
    expect(t.branches.B.attempts[0].review!.fixes).toEqual([]);
    expect(t.branches.B.attempts[1].lines).toEqual(t.branches.B.attempts[0].lines);
  });

  it("перевод моего промпта строка к строке; если строк стало другое число — одна строка", () => {
    expect(pairLines("Окно\nСвет", "Window\nLight").map((l) => [l.ru, l.en])).toEqual([
      ["Окно", "Window"],
      ["Свет", "Light"],
    ]);
    expect(pairLines("Окно\nСвет", "Window and light")).toEqual([{ ru: "Окно Свет", en: "Window and light", source: "user", attempt: 1 }]);
  });
});

describe("голосование Vision-моделей", () => {
  it("Gemma и Scout получают исходное фото и все 4 картинки в одном запросе, как data-URI", async () => {
    const a = arena();
    const { t } = await a.runAll((await a.create()).body.id);
    const imageIds = ["A1", "A2", "B1", "B2"].map((k) => t.branches[k[0] as "A" | "B"].attempts[Number(k[1]) - 1].image_id);
    const stored = await Promise.all(imageIds.map(async (id) => new PhotoStore(kv).getImage(id)));
    const expected = stored.map((img) => `data:image/jpeg;base64,${Buffer.from(img!.bytes).toString("base64")}`);

    for (const role of ["vote-gemma", "vote-scout"]) {
      const [call] = a.ai.byRole(role);
      expect(call.images).toEqual([SOURCE_URI, ...expected]);
      const parts = call.input.messages.find((m: any) => m.role === "user").content;
      expect(parts.filter((p: any) => p.type === "image_url")[0]).toEqual({ type: "image_url", image_url: { url: SOURCE_URI } });
      const text = parts.map((p: any) => p.text ?? "").join("\n");
      expect(text).toContain("Поставь кружку на подоконник.");
      expect(text).toContain(STUDIO_RULES[6].en);
      expect(text).not.toMatch(/branch|ветк/i); // модели не знают, где чья ветка
    }
    expect(a.ai.byRole("vote-gemma")[0].input).toMatchObject({ chat_template_kwargs: { enable_thinking: false }, max_completion_tokens: 400 });
    expect(a.ai.byRole("vote-scout")[0]).toMatchObject({ model: SCOUT, input: { max_tokens: 400 } });
  });

  it("Llama 3.2 получает ровно одну картинку на запрос: исходное фото, затем каждую по очереди", async () => {
    const a = arena(fakeAi({ llamaScores: [60, 92, 75, 81] }));
    const { t } = await a.runAll((await a.create()).body.id);
    const describe = a.ai.byRole("llama-describe");
    const scores = a.ai.byRole("llama-score");
    expect(describe).toHaveLength(1);
    expect(describe[0].images).toEqual([SOURCE_URI]);
    expect(scores).toHaveLength(4);
    for (const call of scores) {
      expect(call.images).toHaveLength(1);
      expect(call.images[0]).toMatch(/^data:image\/jpeg;base64,/);
      expect(call.input.messages.some((m: any) => m.role === "system")).toBe(false);
    }
    // Своё описание исходного фото модель получает текстом вместе с каждой картинкой.
    expect(scores[0].input.messages[0].content[1].text).toContain("A green speckled ceramic mug");
    const vote = t.votes.find((v) => v.voter === "llama32")!;
    expect(vote).toMatchObject({ status: "done", choice: "A2", scores: { A1: 60, A2: 92, B1: 75, B2: 81 }, reason: "Оценка 92." });
  });

  it("Llama 3.2 ответила описанием без оценки — тот же разговор с той же картинкой продолжается вопросом об оценке", async () => {
    const a = arena(fakeAi({ llamaDescribesFirst: true, llamaScores: [60, 92, 75, 81] }));
    const { t } = await a.runAll((await a.create()).body.id);
    const followUps = a.ai.byRole("llama-follow-up");
    expect(followUps).toHaveLength(4);
    for (const [i, call] of followUps.entries()) {
      const [question, previous, ask] = call.input.messages;
      // Картинка — та же, что в первом вопросе об этом кандидате; новых картинок нет.
      expect(question.content[0]).toEqual({ type: "image_url", image_url: { url: a.ai.byRole("llama-score")[i].images[0] } });
      expect(previous).toEqual({ role: "assistant", content: "The image is a product photo of a mug on a windowsill." });
      expect(ask).toEqual({ role: "user", content: SCORE_FOLLOW_UP });
    }
    expect(t.votes.find((v) => v.voter === "llama32")).toMatchObject({ status: "done", choice: "A2" });
  });

  it("номер на бюллетене переводится обратно в картинку, порядок перемешан", async () => {
    const a = arena(fakeAi({ vote: { gemma: '{"choice": 3, "reason": "Третья."}', scout: '{"choice": "1", "reason": "Первая."}' } }));
    const { t } = await a.runAll((await a.create()).body.id);
    expect(t.ballot).toEqual(["A1", "A2", "B1", "B2"]);
    expect(t.votes.find((v) => v.voter === "gemma")).toMatchObject({ status: "done", choice: "B1", reason: "Третья." });
    expect(t.votes.find((v) => v.voter === "scout")).toMatchObject({ status: "done", choice: "A1" });
  });

  it("одна модель недоступна — ошибка только у неё, турнир завершается, голос можно повторить", async () => {
    const ai = fakeAi({ vote: { scout: new Error("upstream 500") } });
    const a = arena(ai);
    const { t } = await a.runAll((await a.create()).body.id);
    expect(t.status).toBe("done");
    expect(t.error).toBeNull();
    expect(t.votes.map((v) => [v.voter, v.status])).toEqual([
      ["gemma", "done"],
      ["scout", "error"],
      ["llama32", "done"],
    ]);
    expect(t.votes[1].error).toBe("Llama 4 Scout 17B сейчас недоступна");

    // Повтор только голоса Scout: остальные голоса и картинки не трогаются.
    const otherCalls = ai.calls.length;
    const fixed = arena(fakeAi({ vote: { scout: '{"choice": 4, "reason": "Четвёртая."}' } }));
    const res = await fixed.step(t.id, { retry_vote: "scout" });
    expect(res.body.votes.find((v: Vote) => v.voter === "scout")).toMatchObject({ status: "done", choice: "B2" });
    expect(fixed.ai.calls.map((c) => c.role)).toEqual(["vote-scout"]);
    expect(res.body.votes.find((v: Vote) => v.voter === "gemma")).toEqual(t.votes[0]);
    expect(ai.calls.length).toBe(otherCalls);
  });

  it("расход нейронов по шагам берётся из usage.neurons в ответах моделей", async () => {
    const a = arena();
    const { t } = await a.runAll((await a.create()).body.id);
    expect(t.neurons).toEqual({ "vote-gemma": 12.3, "vote-scout": 20 });
  });

  it("повторить можно только неудавшийся голос", async () => {
    const a = arena();
    const { t } = await a.runAll((await a.create()).body.id);
    expect((await a.step(t.id, { retry_vote: "gemma" })).status).toBe(409);
    expect((await a.step(t.id, { retry_vote: "nobody" })).status).toBe(400);
  });

  it("непринятая лицензия Llama 3.2 — понятная ошибка именно этой модели", async () => {
    const a = arena(fakeAi({ llamaScores: new Error("AiError: Model Agreement: Prior to using this model, you must submit the prompt 'agree'. (5016)") }));
    const { t } = await a.runAll((await a.create()).body.id);
    const vote = t.votes.find((v) => v.voter === "llama32")!;
    expect(vote.status).toBe("error");
    expect(vote.error).toContain("нужно принять лицензию");
    expect(t.votes.filter((v) => v.status === "done")).toHaveLength(2);
  });

  it("модель ответила не номером из списка — голос не засчитан, а не придуман", async () => {
    const a = arena(fakeAi({ vote: { gemma: '{"choice": 7, "reason": "?"}', scout: "Мне нравятся все." } }));
    const { t } = await a.runAll((await a.create()).body.id);
    expect(t.votes.filter((v) => v.status === "error").map((v) => v.voter)).toEqual(["gemma", "scout"]);
    expect(t.votes.every((v) => v.status !== "done" || v.voter === "llama32")).toBe(true);
  });

  it("у Llama 3.2 одинаковые лучшие оценки — голос не засчитан, победитель не выдумывается", async () => {
    const a = arena(fakeAi({ llamaScores: [90, 90, 40, 40] }));
    const { t } = await a.runAll((await a.create()).body.id);
    const vote = t.votes.find((v) => v.voter === "llama32")!;
    expect(vote.status).toBe("abstain");
    expect(vote.choice).toBeUndefined();
    expect(vote.reason).toContain("А1, А2");
    // Голос без выбора можно повторить.
    const again = await arena(fakeAi({ llamaScores: [50, 40, 30, 20] })).step(t.id, { retry_vote: "llama32" });
    expect(again.body.votes.find((v: Vote) => v.voter === "llama32")).toMatchObject({ status: "done", choice: "A1" });
  });
});

describe("подсчёт голосов", () => {
  const vote = (voter: Vote["voter"], choice?: string, status: Vote["status"] = "done"): Vote => ({ voter, model: voter, status, choice, created_at: "" });
  const keys = ["A1", "A2", "B1", "B2"];

  it("победитель — картинка с большинством голосов", () => {
    expect(tally(keys, [vote("gemma", "B2"), vote("scout", "B2"), vote("llama32", "A1")])).toEqual({
      counts: { A1: 1, A2: 0, B1: 0, B2: 2 },
      votes: 3,
      outcome: "winner",
      leaders: ["B2"],
    });
  });

  it("три разных выбора — ничья, а не победитель", () => {
    const result = tally(keys, [vote("gemma", "B1"), vote("scout", "A2"), vote("llama32", "B2")]);
    expect(result.outcome).toBe("tie");
    expect(result.leaders).toEqual(["A2", "B1", "B2"]);
  });

  it("ошибки и воздержания не считаются; без голосов победителя нет", () => {
    expect(tally(keys, [vote("gemma", "A1"), vote("scout", undefined, "error"), vote("llama32", undefined, "abstain")])).toMatchObject({
      votes: 1,
      outcome: "winner",
      leaders: ["A1"],
    });
    expect(tally(keys, [vote("gemma", "A1"), vote("scout", "B1")]).outcome).toBe("tie");
    expect(tally(keys, [vote("scout", undefined, "error")])).toMatchObject({ votes: 0, outcome: "none", leaders: [] });
    expect(tally(keys, [vote("gemma", "Z9")]).votes).toBe(0);
  });

  it("подписи картинок по-русски", () => {
    expect(["A1", "B2"].map(candidateLabel)).toEqual(["А1", "Б2"]);
  });
});

describe("сохранение, повтор и защита от двойного запуска", () => {
  it("турнир переживает перезагрузку: читается заново и есть в списке с победителем", async () => {
    const a = arena(fakeAi({ vote: { gemma: '{"choice": 4, "reason": "x"}', scout: '{"choice": 4, "reason": "y"}' } }));
    const { t } = await a.runAll((await a.create()).body.id);
    const fresh = await arena().read("GET", `/api/studio/tournaments/${t.id}`);
    expect(fresh.body).toEqual(t);
    const list = await arena().read("GET", "/api/studio/tournaments");
    expect(list.body.tournaments[0]).toMatchObject({
      id: t.id,
      product_id: MUG.id,
      prompt_ru: "Поставь кружку на подоконник.\nРядом круассан.",
      status: "done",
      result: { outcome: "winner", leaders: ["B2"] },
      winner_image_url: t.branches.B.attempts[1].image_url,
    });
    expect(await kv.get(`tournament:${t.id}`, "text")).toContain(t.branches.A.attempts[0].model_prompt.split("\n")[0]);
  });

  it("турниры по трём товарам хранятся отдельно, новые первыми", async () => {
    const a = arena();
    const ids: string[] = [];
    for (const product of [MUG, PRESS, products.find((p) => p.id === "hand-grinder")!]) {
      clock += 5 * 60_000;
      ids.push((await a.create(product.id, "На светлом столе.")).body.id);
    }
    const list = (await a.read("GET", "/api/studio/tournaments")).body.tournaments;
    expect(list.map((s: any) => s.id)).toEqual(ids.reverse());
    expect(new Set(list.map((s: any) => s.product_id)).size).toBe(3);
  });

  it("второе нажатие «Начать турнир» сразу после первого — 409 и ссылка на начатый турнир", async () => {
    const a = arena();
    const first = await a.create();
    const second = await a.create();
    expect(second.status).toBe(409);
    expect(second.body.tournament_id).toBe(first.body.id);
    expect((await a.read("GET", "/api/studio/tournaments")).body.tournaments).toHaveLength(1);
  });

  it("шаг, который уже выполняется, второй раз не запускается", async () => {
    const a = arena();
    const { body } = await a.create();
    const t = (await new PhotoStore(kv).getTournament(body.id))!;
    t.lock = { step: "prepare-A", at: new Date(clock - 5_000).toISOString() };
    await new PhotoStore(kv).saveTournament(t);
    const res = await a.step(body.id);
    expect(res.status).toBe(409);
    expect(a.ai.calls).toHaveLength(0);
    // Зависшая блокировка (запрос оборвался) снимается через 3 минуты.
    clock += 4 * 60_000;
    expect((await a.step(body.id)).status).toBe(200);
  });

  it("упавшая генерация — ошибка шага; повтор запускает тот же шаг и турнир продолжается", async () => {
    const a = arena(fakeAi({ flux: [new Error("flux down")] }));
    const { body } = await a.create();
    await a.step(body.id);
    await a.step(body.id);
    const failed = await a.step(body.id);
    expect(failed.body).toMatchObject({ status: "error", error: { step: "generate-A1", message: "Модель генерации недоступна" }, failures: 1 });
    const retried = await a.step(body.id);
    expect(retried.body.status).toBe("running");
    expect(retried.body.error).toBeNull();
    expect(retried.body.branches.A.attempts).toHaveLength(1);
  });

  it("после предела ошибок турнир останавливается и не тратит лимит", async () => {
    const a = arena(fakeAi({ flux: Array.from({ length: MAX_FAILURES + 2 }, () => new Error("down")) }));
    const { body } = await a.create();
    await a.step(body.id);
    await a.step(body.id);
    for (let i = 0; i < MAX_FAILURES; i++) await a.step(body.id);
    const fluxCalls = a.ai.byRole("flux").length;
    const res = await a.step(body.id);
    expect(res.status).toBe(409);
    expect(a.ai.byRole("flux")).toHaveLength(fluxCalls);
  });

  it("дневной предел турниров", async () => {
    const a = arena();
    const store = new PhotoStore(kv);
    for (let i = 0; i < MAX_TOURNAMENTS_PER_DAY; i++) await store.countTournamentToday(new Date(clock).toISOString().slice(0, 10));
    const res = await a.create();
    expect(res.status).toBe(429);
    expect(res.body.error).toContain("дневной предел");
  });

  it("неверные запросы отклоняются до моделей", async () => {
    const a = arena();
    expect((await a.create("no-such", "Окно")).status).toBe(404);
    expect((await a.create(MUG.id, "")).status).toBe(400);
    expect((await a.read("POST", "/api/studio/tournaments", { product_id: MUG.id, prompt: "x", attempts: 5 })).status).toBe(400);
    expect((await a.read("GET", "/api/studio/tournaments/bad-id")).status).toBe(404);
    expect((await a.read("GET", "/api/studio/tournaments/t0my1nzomnbcd5cc")).status).toBe(404);
    expect(a.ai.calls).toHaveLength(0);
  });
});

describe("порядок шагов и разбор ответов", () => {
  it("архитектура рассчитана на 3–5 попыток в ветке", () => {
    for (const n of [3, 5]) {
      const steps = allSteps(n).map(stepId);
      expect(steps.filter((s) => s.startsWith("generate"))).toHaveLength(2 * n);
      expect(steps.filter((s) => s.startsWith("review"))).toHaveLength(2 * n);
      expect(steps.indexOf(`review-A${n - 1}`)).toBeLessThan(steps.indexOf(`generate-A${n}`));
    }
  });

  it("nextStep начинает с подготовки веток и заканчивается голосами", () => {
    const empty = { branches: { A: { id: "A", lines: [], attempts: [] }, B: { id: "B", lines: [], attempts: [] } }, attempts_per_branch: 2, votes: [] } as unknown as Tournament;
    expect(nextStep(empty)).toEqual({ kind: "prepare", branch: "A" });
  });

  it("ответ модели: текст из choices или response, JSON в ```", () => {
    expect(responseText({ choices: [{ message: { content: "a" } }] })).toBe("a");
    expect(responseText({ response: "b" })).toBe("b");
    expect(responseText(null)).toBe("");
    expect(extractJson('```json\n{"choice": 2}\n```')).toEqual({ choice: 2 });
    expect(extractJson("нет")).toBeNull();
  });

  it("оценка Llama 0–100: число, строка «85/100», «Score: 72.5»; мусор — не оценка", () => {
    expect(parseScore({ score: 85 }, "")).toBe(85);
    expect(parseScore(null, '"score": "85/100", "reason": "x"')).toBe(85);
    expect(parseScore(null, "Score: 72.5")).toBe(72.5);
    expect(parseScore(null, "I give it 90 out of 100")).toBe(90);
    expect(parseScore({ score: 0 }, "")).toBe(0);
    expect(parseScore({ score: -20 }, "")).toBe(0);
    expect(parseScore({ score: 150 }, "")).toBeNull();
    expect(parseScore(null, "Хорошая картинка")).toBeNull();
    expect(parseReason(null, '"score": 10, "reason": "Кружка та же."')).toBe("Кружка та же.");
  });

  it("data-URI с типом картинки", () => {
    expect(dataUri({ bytes: new Uint8Array([1, 2, 3]), contentType: "image/png" })).toBe("data:image/png;base64,AQID");
  });

  it("вкладка турнира — по адресу /studio?tab=tournament", () => {
    expect(parseRoute("/studio", "?product=ceramic-mug&tab=tournament")).toEqual({ page: "studio", productId: "ceramic-mug", tab: "tournament" });
    expect(parseRoute("/studio", "?tab=other")).toEqual({ page: "studio", productId: undefined });
    expect(studioUrl("ceramic-mug", "tournament")).toBe("/studio?product=ceramic-mug&tab=tournament");
    expect(studioUrl("ceramic-mug", "versions")).toBe("/studio?product=ceramic-mug");
  });
});
