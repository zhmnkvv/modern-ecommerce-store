import { Miniflare } from "miniflare";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { products } from "../src/data/products";
import { addedLines, MAX_IMAGE_BYTES, MAX_VERSIONS_PER_PRODUCT, parseRoute, PRODUCT_GUARD, validateStudioPrompt } from "../src/lib/studio";
import worker, { type Env } from "./index";
import { handlePublicPhotos, handleStudio, sourceUrl, type StudioDeps } from "./studio";
import { checkTranslation, decodeImage, IMAGE_MODEL, translatePrompt, TRANSLATION_MODEL } from "./studio-models";
import { PhotoStore, type KvStore } from "./studio-store";

/*
 * Хранилище в этих тестах — настоящий локальный KV из Miniflare (тот же, что
 * у `npm run dev`). Подменяются только модели и загрузка фото с Unsplash.
 */

let mf: Miniflare;
let kv: KvStore;

beforeAll(async () => {
  mf = new Miniflare({
    workers: [
      {
        config: {
          name: "studio-test",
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

const POT = products.find((p) => p.id === "moka-pot")!;
const TEA = products.find((p) => p.id === "green-tea")!;
const KETTLE = products.find((p) => p.id === "ceramic-teapot")!;
const SOURCE = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...Array.from({ length: 300 }, (_, i) => i % 256)]);
const jpeg = (size = 2000) => {
  const bytes = new Uint8Array(size);
  bytes.set([0xff, 0xd8, 0xff, 0xe0]);
  return bytes;
};
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");

/** Подставные модели: Gemma переводит по словарю, Flux возвращает картинку и запоминает форму. */
function fakeAi(options: { translation?: string | Error; image?: Uint8Array | Error } = {}) {
  const calls: { model: string; input: any; form?: FormData }[] = [];
  return {
    calls,
    async run(model: string, input: any) {
      if (model === TRANSLATION_MODEL) {
        calls.push({ model, input });
        const t = options.translation ?? input.messages[1].content.replace(/[а-яё]+/gi, "word");
        if (t instanceof Error) throw t;
        return { choices: [{ message: { content: t } }] };
      }
      const form = await new Response(input.multipart.body, { headers: { "content-type": input.multipart.contentType } }).formData();
      calls.push({ model, input, form });
      const image = options.image ?? jpeg();
      if (image instanceof Error) throw image;
      return { image: b64(image) };
    },
  };
}

const sources: string[] = [];
const deps: StudioDeps = {
  async fetchSource(url) {
    sources.push(url);
    return new Response(SOURCE, { headers: { "content-type": "image/jpeg" } });
  },
};

function studio(ai = fakeAi(), env: Partial<Env> = {}) {
  const fullEnv = { AI: ai, PHOTOS: kv, ...env } as Env;
  const call = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
    handleStudio(
      new Request(`https://shop.test${path}`, {
        method,
        headers: { "content-type": "application/json", ...headers },
        body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
      }),
      fullEnv,
      deps,
    );
  const read = async (method: string, path: string, body?: unknown) => {
    const res = path.startsWith("/api/photos/")
      ? await handlePublicPhotos(new Request(`https://shop.test${path}`, { method }), fullEnv)
      : await call(method, path, body);
    return { status: res.status, body: (await res.json()) as any };
  };
  /** «Создать»: перевод, затем генерация по сохранённому переводу. */
  const create = async (productId: string, prompt: string) => {
    const translated = await read("POST", "/api/studio/translate", { product_id: productId, prompt });
    if (translated.status !== 200) return translated;
    return read("POST", "/api/studio/generate", { product_id: productId, translation_id: translated.body.translation_id });
  };
  return { ai, call, read, create };
}

describe("перевод промпта", () => {
  it("переводит русский промпт через Gemma и показывает оба текста", async () => {
    const ai = fakeAi({ translation: "Place the coffee package on a wooden table near a window." });
    const { status, body } = await studio(ai).read("POST", "/api/studio/translate", {
      product_id: POT.id,
      prompt: "  Поставь упаковку кофе на деревянный стол возле окна.  ",
    });
    expect(status).toBe(200);
    expect(body).toMatchObject({
      translation_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      prompt_ru: "Поставь упаковку кофе на деревянный стол возле окна.",
      prompt_en: "Place the coffee package on a wooden table near a window.",
    });
    expect(ai.calls[0].input.messages[0].content).toContain("Do not add, remove");
    expect(await kv.get(`translation:${body.translation_id}`, "text")).toContain(POT.id);
  });

  it.each([
    ["пустой", ""],
    ["из пробелов", "   "],
    ["не строка", 42],
    ["длиннее 500 символов", "я".repeat(501)],
  ])("отклоняет промпт: %s, не вызывая модель", async (_, prompt) => {
    const ai = fakeAi();
    expect((await studio(ai).read("POST", "/api/studio/translate", { product_id: POT.id, prompt })).status).toBe(400);
    expect(ai.calls).toHaveLength(0);
  });

  it("ошибка модели перевода — понятный ответ и никакой генерации", async () => {
    const ai = fakeAi({ translation: new Error("network") });
    const { status, body } = await studio(ai).read("POST", "/api/studio/translate", { product_id: POT.id, prompt: "Фон" });
    expect(status).toBe(502);
    expect(body.error).toContain("перевода");
    expect(ai.calls.filter((c) => c.model === IMAGE_MODEL)).toHaveLength(0);
  });

  it.each([
    ["пустой", ""],
    ["остался русским", "Поставь на стол"],
    ["раздут", `Table. ${"Extra words. ".repeat(80)}`],
  ])("некорректный перевод (%s) до генерации не доходит", async (_, translation) => {
    await expect(translatePrompt(fakeAi({ translation }), "Поставь на стол")).rejects.toThrow(/Генерация не запускалась/);
  });

  it("проверка перевода пропускает английский с названием товара в кавычках", () => {
    expect(checkTranslation("Пакет «Утро» на столе", 'The «Утро» package on the table')).toBeNull();
  });
});

describe("генерация", () => {
  it("передаёт Flux исходное фото товара и английский промпт с правилами", async () => {
    sources.length = 0;
    const ai = fakeAi({ translation: "Place it on a wooden table." });
    const { status, body } = await studio(ai).create(POT.id, "Поставь на деревянный стол");
    expect(status).toBe(200);

    const flux = ai.calls.find((c) => c.model === IMAGE_MODEL)!;
    const image = flux.form!.get("input_image_0") as File;
    expect(new Uint8Array(await image.arrayBuffer())).toEqual(SOURCE);
    // multipart по стандарту передаёт переводы строк как \r\n.
    expect(String(flux.form!.get("prompt")).replace(/\r\n/g, "\n")).toBe(`Place it on a wooden table.\n\n${PRODUCT_GUARD}`);
    expect([flux.form!.get("width"), flux.form!.get("height")]).toEqual(["768", "960"]);
    // Адрес исходного фото строит сервер по id из каталога.
    expect(sources).toEqual([sourceUrl(POT)]);
    expect(sourceUrl(POT)).toContain(POT.image);

    expect(body).toMatchObject({ product_id: POT.id, number: 1, prompt_en: "Place it on a wooden table.", is_main: false });
  });

  it("сохраняет картинку в KV двоично, а описание — с обоими промптами", async () => {
    const result = jpeg(5000);
    const { body } = await studio(fakeAi({ translation: "Wooden table.", image: result })).create(POT.id, "Деревянный стол");
    expect(new Uint8Array((await kv.get(`image:${body.id}`, "arrayBuffer"))!)).toEqual(result);
    const record = JSON.parse((await kv.get(`version:${POT.id}:${body.id}`, "text"))!);
    expect(record).toMatchObject({
      prompt_ru: "Деревянный стол",
      prompt_en: "Wooden table.",
      source: { kind: "catalog", photo_id: POT.image },
      status: "ready",
      size: 5000,
    });
    // Исходное фото не копируется в KV.
    expect((await kv.list({ prefix: "image:" })).keys).toHaveLength(1);
  });

  it("отдаёт картинку версии через Worker", async () => {
    const result = jpeg(3000);
    const { body } = await studio(fakeAi({ image: result })).create(POT.id, "Окно");
    const res = await studio().call("GET", body.image_url);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(result);
  });

  it("ошибка Flux — понятный ответ, версия не сохраняется", async () => {
    const { status, body } = await studio(fakeAi({ image: new Error("down") })).create(POT.id, "Окно");
    expect(status).toBe(502);
    expect(body.error).toContain("генерации");
    expect((await kv.list({ prefix: "version:" })).keys).toHaveLength(0);
  });

  it.each([
    ["не картинка", new Uint8Array(500).fill(65)],
    ["больше 2 МБ", jpeg(MAX_IMAGE_BYTES + 1)],
  ])("не сохраняет результат: %s", async (_, image) => {
    const { status } = await studio(fakeAi({ image })).create(POT.id, "Окно");
    expect(status).toBe(502);
    expect((await kv.list({ prefix: "image:" })).keys).toHaveLength(0);
  });

  it("принимает от браузера только id перевода, а не английский текст", async () => {
    const { read } = studio();
    const t = await read("POST", "/api/studio/translate", { product_id: POT.id, prompt: "Окно" });
    const forged = await read("POST", "/api/studio/generate", { product_id: POT.id, translation_id: t.body.translation_id, prompt_en: "x" });
    expect(forged.status).toBe(400);
    const missing = await read("POST", "/api/studio/generate", { product_id: POT.id, translation_id: crypto.randomUUID() });
    expect(missing.status).toBe(404);
  });

  it("перевод одного товара нельзя использовать для другого", async () => {
    const { read } = studio();
    const t = await read("POST", "/api/studio/translate", { product_id: POT.id, prompt: "Окно" });
    expect((await read("POST", "/api/studio/generate", { product_id: TEA.id, translation_id: t.body.translation_id })).status).toBe(404);
  });
});

describe("история и повторное редактирование", () => {
  it("каждое «Создать» — новая версия от исходного фото; старые не перезаписываются", async () => {
    sources.length = 0;
    const { create, read } = studio();
    const first = await create(POT.id, "Помести в зимнюю комнату");
    const second = await create(POT.id, "Помести в зимнюю комнату\nСохрани чёткие границы товара");
    expect(second.body.number).toBe(2);
    expect(sources).toEqual([sourceUrl(POT), sourceUrl(POT)]);

    const { body } = await read("GET", `/api/studio/products/${POT.id}/versions`);
    expect(body.versions.map((v: any) => [v.number, v.id, v.prompt_ru])).toEqual([
      [1, first.body.id, "Помести в зимнюю комнату"],
      [2, second.body.id, "Помести в зимнюю комнату\nСохрани чёткие границы товара"],
    ]);
    expect(addedLines(body.versions[0].prompt_ru, body.versions[1].prompt_ru)).toEqual(new Set([1]));
  });

  it("версии разных товаров не смешиваются", async () => {
    const { create, read } = studio();
    await create(POT.id, "Окно");
    await create(TEA.id, "Кухня");
    expect((await read("GET", `/api/studio/products/${POT.id}/versions`)).body.versions).toHaveLength(1);
    expect((await read("GET", `/api/studio/products/${TEA.id}/versions`)).body.versions).toHaveLength(1);
  });

  it(`не даёт создать больше ${MAX_VERSIONS_PER_PRODUCT} версий одного товара`, async () => {
    const store = new PhotoStore(kv);
    for (let i = 0; i < MAX_VERSIONS_PER_PRODUCT; i++) {
      await kv.put(`version:${POT.id}:${String(i).padStart(9, "0")}000000`, "{}");
    }
    expect((await store.listVersions(POT.id)).length).toBe(MAX_VERSIONS_PER_PRODUCT);
    const { status, body } = await studio().create(POT.id, "Окно");
    expect(status).toBe(409);
    expect(body.error).toContain("предел");
  });

  it("лимит частоты запросов срабатывает до вызова модели", async () => {
    const ai = fakeAi();
    const limited = studio(ai, { STUDIO_LIMIT: { limit: async () => ({ success: false }) } });
    expect((await limited.read("POST", "/api/studio/translate", { product_id: POT.id, prompt: "Окно" })).status).toBe(429);
    expect(ai.calls).toHaveLength(0);
  });
});

describe("скачивание", () => {
  it("отдаёт файл с названием товара и номером версии", async () => {
    const { create, call } = studio();
    await create(POT.id, "Окно");
    const second = await create(POT.id, "Кухня");
    const res = await call("GET", second.body.download_url);
    const disposition = res.headers.get("content-disposition")!;
    expect(disposition).toContain('filename="zerno-moka-pot-v2.jpg"');
    expect(decodeURIComponent(disposition.split("''")[1])).toBe("Зерно — Гейзерная кофеварка, версия 2.jpg");
    expect((await res.arrayBuffer()).byteLength).toBeGreaterThan(0);
  });

  it("исходное фото тоже можно скачать — сервер берёт его из каталога", async () => {
    const res = await studio().call("GET", `/api/studio/download/${POT.id}/original`);
    expect(res.headers.get("content-disposition")).toContain("zerno-moka-pot-original.jpg");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(SOURCE);
  });

  it("версию другого товара под чужим товаром не скачать", async () => {
    const { create, call } = studio();
    const tea = await create(TEA.id, "Кухня");
    expect((await call("GET", `/api/studio/download/${POT.id}/${tea.body.id}`)).status).toBe(404);
  });
});

describe("замена фото на сайте", () => {
  it("делает версию основной и сохраняет это на сервере", async () => {
    const { create, read } = studio();
    const v = await create(POT.id, "Окно");
    expect((await read("POST", `/api/studio/products/${POT.id}/main`, { version_id: v.body.id })).body).toEqual({
      product_id: POT.id,
      main_version_id: v.body.id,
    });
    // «Обновление страницы»: магазин заново спрашивает основные фото у сервера.
    expect((await read("GET", "/api/photos/main")).body).toEqual({ photos: { [POT.id]: `/api/photos/${v.body.id}` } });
    const history = await read("GET", `/api/studio/products/${POT.id}/versions`);
    expect(history.body.main_version_id).toBe(v.body.id);
    expect(history.body.versions[0].is_main).toBe(true);
  });

  it("возврат к исходному фото, при этом версии остаются в истории", async () => {
    const { create, read } = studio();
    const v = await create(POT.id, "Окно");
    await read("POST", `/api/studio/products/${POT.id}/main`, { version_id: v.body.id });
    expect((await read("POST", `/api/studio/products/${POT.id}/main`, { version_id: "original" })).body.main_version_id).toBeNull();
    expect((await read("GET", "/api/photos/main")).body.photos).toEqual({});
    expect((await read("GET", `/api/studio/products/${POT.id}/versions`)).body.versions).toHaveLength(1);
  });

  it("не даёт поставить фото другого товара", async () => {
    const { create, read } = studio();
    const tea = await create(TEA.id, "Кухня");
    const res = await read("POST", `/api/studio/products/${POT.id}/main`, { version_id: tea.body.id });
    expect(res.status).toBe(404);
    expect((await read("GET", "/api/photos/main")).body.photos).toEqual({});
  });

  it.each([
    ["несуществующий товар", "/api/studio/products/coffee-machine/main", { version_id: "original" }],
    ["id версии не того формата", `/api/studio/products/${POT.id}/main`, { version_id: "../image:1" }],
    ["несуществующая версия", `/api/studio/products/${POT.id}/main`, { version_id: "000000000000000" }],
    ["лишнее поле с адресом картинки", `/api/studio/products/${POT.id}/main`, { version_id: "original", url: "https://evil.test/a.jpg" }],
  ])("отклоняет: %s", async (_, path, body) => {
    expect((await studio().read("POST", path, body)).status).toBeGreaterThanOrEqual(400);
  });

  it("запрос с чужого сайта отклоняется", async () => {
    const res = await studio().call("POST", `/api/studio/products/${POT.id}/main`, { version_id: "original" }, { origin: "https://evil.test" });
    expect(res.status).toBe(403);
  });
});

describe("публичные фото для магазина", () => {
  it("отдаёт только версию, которая стоит на сайте; остальные — нет", async () => {
    const { create, read } = studio();
    const shown = await create(POT.id, "Окно");
    const hidden = await create(POT.id, "Кухня");
    await read("POST", `/api/studio/products/${POT.id}/main`, { version_id: shown.body.id });
    const env = { AI: fakeAi(), PHOTOS: kv } as unknown as Env;
    const get = (id: string) => handlePublicPhotos(new Request(`https://shop.test/api/photos/${id}`), env);
    expect((await get(shown.body.id)).status).toBe(200);
    expect((await get(hidden.body.id)).status).toBe(404);
    expect((await get("not-a-version")).status).toBe(404);
    const post = await handlePublicPhotos(new Request("https://shop.test/api/photos/main", { method: "POST" }), env);
    expect(post.status).toBe(405);
  });
});

describe("настоящий KV: list() отстаёт до 60 секунд", () => {
  // Как в Cloudflare: get() видит запись сразу, а list() — пока ничего нового.
  const laggingKv = (): KvStore => {
    const seenAtStart = new Set<string>();
    return {
      get: kv.get.bind(kv),
      getWithMetadata: kv.getWithMetadata.bind(kv),
      put: kv.put.bind(kv),
      delete: kv.delete.bind(kv),
      async list<M>(options: { prefix: string; limit?: number }) {
        const all = await kv.list<M>(options);
        return { keys: all.keys.filter((k) => seenAtStart.has(k.name)) };
      },
    } as KvStore;
  };

  it("новая версия сразу видна в истории, замена — сразу на сайте", async () => {
    const { create, read } = studio(fakeAi(), { PHOTOS: laggingKv() });
    const v = await create(KETTLE.id, "Кухня");
    expect(v.status).toBe(200);
    const history = await read("GET", `/api/studio/products/${KETTLE.id}/versions`);
    expect(history.body.versions.map((x: { id: string }) => x.id)).toContain(v.body.id);
    await read("POST", `/api/studio/products/${KETTLE.id}/main`, { version_id: v.body.id });
    expect((await read("GET", "/api/photos/main")).body.photos[KETTLE.id]).toBe(`/api/photos/${v.body.id}`);
    await read("POST", `/api/studio/products/${KETTLE.id}/main`, { version_id: "original" });
    expect((await read("GET", "/api/photos/main")).body.photos[KETTLE.id]).toBeUndefined();
  });
});

describe("сбои KV", () => {
  const broken: KvStore = new Proxy({} as KvStore, {
    get: () => () => Promise.reject(new Error("KV is down")),
  });

  it("недоступное хранилище — 503, а магазин просто показывает исходные фото", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { read } = studio(fakeAi(), { PHOTOS: broken });
    expect((await read("GET", `/api/studio/products/${POT.id}/versions`)).status).toBe(503);
    const created = await studio(fakeAi(), { PHOTOS: broken }).create(POT.id, "Окно");
    expect(created).toMatchObject({ status: 503, body: { error: expect.stringContaining("Хранилище") } });
    expect(JSON.stringify(log.mock.calls)).not.toContain("Окно");
    // Публичная часть: страница магазина не ломается, просто без замен.
    expect(await read("GET", "/api/photos/main")).toMatchObject({ status: 200, body: { photos: {} } });
    expect((await read("GET", "/api/photos/0my1nzomnbcd5cc")).status).toBe(503);
    log.mockRestore();

    const noKv = studio(fakeAi(), { PHOTOS: undefined });
    expect((await noKv.read("GET", "/api/photos/main")).body).toEqual({ photos: {} });
    expect((await noKv.read("GET", `/api/studio/products/${POT.id}/versions`)).status).toBe(503);
  });

  it("настоящий KV не принимает значение больше 25 МиБ, а наш код режет уже на 2 МБ", async () => {
    await expect(kv.put("too-big", new Uint8Array(25 * 1024 * 1024 + 1))).rejects.toThrow();
    const store = new PhotoStore(kv);
    await expect(store.saveVersion({ id: "x", image_key: "image:x" } as never, new Uint8Array(MAX_IMAGE_BYTES + 1))).rejects.toThrow(RangeError);
    expect(() => decodeImage(b64(jpeg(MAX_IMAGE_BYTES + 10)))).toThrow(/слишком большое/);
  });
});

describe("страница", () => {
  it("маршруты фотостудии", () => {
    expect(parseRoute("/studio")).toEqual({ page: "studio", productId: undefined });
    expect(parseRoute("/studio", "?product=moka-pot")).toEqual({ page: "studio", productId: "moka-pot" });
    expect(parseRoute("/studio", "?product=<script>")).toEqual({ page: "studio", productId: undefined });
    expect(parseRoute("/", "")).toEqual({ page: "shop" });
    expect(parseRoute("/studio-x")).toEqual({ page: "shop" });
  });

  it("проверка промпта и подсветка дописанных строк", () => {
    expect(validateStudioPrompt(" ")).toContain("Напишите");
    expect(addedLines("Зимняя комната", "Зимняя комната\nЧёткие границы")).toEqual(new Set([1]));
  });

  it("консультант и подтверждение заказа продолжают работать через тот же Worker", async () => {
    const env = { AI: fakeAi(), PHOTOS: kv, CONSULTANT_LIMIT: { limit: async () => ({ success: true }) } } as Env;
    const res = await worker.fetch(
      new Request("https://shop.test/api/orders/confirm", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ draft_id: "11111111-2222-4333-8444-555555555555", items: [{ name: POT.name, quantity: 1 }] }),
      }),
      env,
    );
    expect(await res.json()).toMatchObject({ status: "accepted" });
  });
});
