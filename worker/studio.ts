import { getProduct } from "../src/data/products";
import {
  MAX_VERSIONS_PER_PRODUCT,
  validateStudioPrompt,
  type MainPhotos,
  type StudioError,
  type StudioHistory,
  type StudioVersion,
  type TranslationReply,
} from "../src/lib/studio";
import type { Product } from "../src/types";
import { isPlainObject, unknownKeys } from "./args";
import type { AiBinding } from "./consultant";
import { editPhoto, modelPrompt, ModelError, translatePrompt } from "./studio-models";
import { newVersionId, PhotoStore, StorageError, type KvStore, type VersionRecord } from "./studio-store";

export interface StudioEnv {
  AI: AiBinding;
  PHOTOS?: KvStore;
  STUDIO_LIMIT?: { limit(options: { key: string }): Promise<{ success: boolean }> };
}

/** Чем загрузить исходное фото. В тестах подменяется, чтобы не ходить в сеть. */
export interface StudioDeps {
  fetchSource(url: string): Promise<Response>;
}

export const defaultDeps: StudioDeps = { fetchSource: (url) => fetch(url) };

const MAX_BODY = 4_000;
const MAX_SOURCE_BYTES = 1024 * 1024;
const TRANSLATION_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const PHOTO_ID = /^photo-[0-9]+-[0-9a-f]+$/;

type Body = StudioHistory | StudioVersion | TranslationReply | MainPhotos | StudioError | { product_id: string; main_version_id: string | null };

const json = (body: Body, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });
const fail = (error: string, status: number) => json({ error }, status);

/**
 * Фото, которое получает модель: то же фото каталога, обрезанное до 4:5 и не
 * больше 512 px — так требует Flux для входных изображений. Адрес строит сервер
 * по id из каталога; адресам из браузера он не верит.
 */
export function sourceUrl(product: Product): string {
  if (!PHOTO_ID.test(product.image)) throw new Error("bad catalog photo id");
  return `https://images.unsplash.com/${product.image}?auto=format&fit=crop&w=410&h=512&q=85&fm=jpg`;
}

export async function loadSource(product: Product, deps: StudioDeps): Promise<Uint8Array<ArrayBuffer>> {
  const res = await deps.fetchSource(sourceUrl(product));
  const type = res.headers.get("content-type") ?? "";
  if (!res.ok || !type.startsWith("image/jpeg")) throw new ModelError("Не удалось загрузить исходное фото товара");
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_SOURCE_BYTES) throw new ModelError("Исходное фото товара повреждено");
  return bytes;
}

const imageUrl = (versionId: string) => `/api/studio/images/${versionId}`;
const downloadUrl = (productId: string, versionId: string) => `/api/studio/download/${productId}/${versionId}`;

function view(record: VersionRecord, number: number, mainId: string | null): StudioVersion {
  return {
    id: record.id,
    product_id: record.product_id,
    number,
    prompt_ru: record.prompt_ru,
    prompt_en: record.prompt_en,
    created_at: record.created_at,
    status: record.status,
    is_main: record.id === mainId,
    image_url: imageUrl(record.id),
    download_url: downloadUrl(record.product_id, record.id),
    size: record.size,
  };
}

export async function readJson(request: Request): Promise<Record<string, unknown> | Response> {
  if (request.method !== "POST") return fail("Используйте POST", 405);
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return fail("Запрос отклонён", 403);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return fail("Ожидается JSON", 415);
  const raw = await request.text();
  if (raw.length > MAX_BODY) return fail("Слишком большой запрос", 413);
  try {
    const body: unknown = JSON.parse(raw);
    return isPlainObject(body) ? body : fail("Ожидается JSON-объект", 400);
  } catch {
    return fail("Некорректный JSON", 400);
  }
}

export async function underLimit(request: Request, env: StudioEnv): Promise<boolean> {
  if (!env.STUDIO_LIMIT) return true;
  const key = `studio:${request.headers.get("cf-connecting-ip") ?? "local"}`;
  return (await env.STUDIO_LIMIT.limit({ key })).success;
}

export function productFrom(id: unknown): Product | null {
  return typeof id === "string" && id.length <= 64 ? (getProduct(id) ?? null) : null;
}

async function history(store: PhotoStore, product: Product): Promise<StudioHistory> {
  const [records, mainId] = await Promise.all([store.listVersions(product.id), store.getMain(product.id)]);
  return {
    product_id: product.id,
    main_version_id: mainId,
    source_download_url: downloadUrl(product.id, "original"),
    versions: records.map((r, i) => view(r, i + 1, mainId)),
  };
}

function contentDisposition(product: Product, label: string, ext: string): string {
  const ascii = `zerno-${product.id}-${label}.${ext}`;
  const human = `Зерно — ${product.name}, ${label === "original" ? "исходное фото" : `версия ${label.slice(1)}`}.${ext}`;
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(human)}`;
}

const publicImageUrl = (versionId: string) => `/api/photos/${versionId}`;

/**
 * Публичная часть для покупателей: какие фото стоят на сайте и сами эти фото.
 * Другие версии здесь не отдаются — их видят только сотрудники в фотостудии.
 */
export async function handlePublicPhotos(request: Request, env: StudioEnv): Promise<Response> {
  if (request.method !== "GET") return fail("Используйте GET", 405);
  const parts = new URL(request.url).pathname.split("/").slice(3); // ["", "api", "photos", ...]
  // Без хранилища магазин просто показывает фото каталога.
  if (!env.PHOTOS) return parts[0] === "main" ? json({ photos: {} }) : fail("Изображение не найдено", 404);
  const store = new PhotoStore(env.PHOTOS);

  try {
    const main = await store.mainVersions();
    // GET /api/photos/main — фото, которые заменили исходные, для всего магазина.
    if (parts[0] === "main" && parts.length === 1) {
      const photos: Record<string, string> = {};
      for (const [productId, versionId] of Object.entries(main)) {
        if (getProduct(productId)) photos[productId] = publicImageUrl(versionId);
      }
      return json({ photos });
    }
    // GET /api/photos/:versionId — только версия, которая сейчас стоит на сайте.
    if (parts.length === 1 && Object.values(main).includes(parts[0])) {
      const image = await store.getImage(parts[0]);
      if (image) {
        return new Response(image.bytes, {
          headers: { "content-type": image.contentType, "cache-control": "public, max-age=300" },
        });
      }
    }
    return fail("Изображение не найдено", 404);
  } catch (e) {
    console.error("photos:", e instanceof Error ? e.name : "unknown");
    // Магазин не должен падать из-за хранилища: без него просто исходные фото.
    return parts[0] === "main" ? json({ photos: {} }) : fail("Изображение временно недоступно", 503);
  }
}

export async function handleStudio(request: Request, env: StudioEnv, deps: StudioDeps = defaultDeps): Promise<Response> {
  const { pathname } = new URL(request.url);
  const parts = pathname.split("/").slice(3); // ["", "api", "studio", ...]

  if (!env.PHOTOS) return fail("Хранилище фотографий не подключено", 503);
  const store = new PhotoStore(env.PHOTOS);

  try {
    // GET /api/studio/images/:versionId — любая версия, только для сотрудников.
    if (parts[0] === "images" && parts.length === 2) {
      if (request.method !== "GET") return fail("Используйте GET", 405);
      const image = await store.getImage(parts[1]);
      if (!image) return fail("Изображение не найдено", 404);
      return new Response(image.bytes, {
        headers: { "content-type": image.contentType, "cache-control": "private, max-age=3600" },
      });
    }

    // GET /api/studio/download/:productId/:versionId|original — файл с понятным именем.
    if (parts[0] === "download" && parts.length === 3) {
      const product = productFrom(parts[1]);
      if (!product) return fail("Товар не найден", 404);
      if (parts[2] === "original") {
        const bytes = await loadSource(product, deps);
        return new Response(bytes, {
          headers: { "content-type": "image/jpeg", "content-disposition": contentDisposition(product, "original", "jpg") },
        });
      }
      const records = await store.listVersions(product.id);
      const index = records.findIndex((r) => r.id === parts[2]);
      const image = index >= 0 ? await store.getImage(parts[2]) : null;
      if (!image) return fail("Версия этого товара не найдена", 404);
      const ext = image.contentType === "image/png" ? "png" : "jpg";
      return new Response(image.bytes, {
        headers: { "content-type": image.contentType, "content-disposition": contentDisposition(product, `v${index + 1}`, ext) },
      });
    }

    // GET /api/studio/products/:id/versions — история версий товара.
    if (parts[0] === "products" && parts[2] === "versions" && parts.length === 3) {
      const product = productFrom(parts[1]);
      if (!product) return fail("Товар не найден", 404);
      return json(await history(store, product));
    }

    // POST /api/studio/products/:id/main — заменить фото на сайте (или вернуть исходное).
    if (parts[0] === "products" && parts[2] === "main" && parts.length === 3) {
      const body = await readJson(request);
      if (body instanceof Response) return body;
      const product = productFrom(parts[1]);
      if (!product) return fail("Товар не найден", 404);
      if (unknownKeys(body, ["version_id"])) return fail("Лишние поля в запросе", 400);
      const { version_id: versionId } = body;
      if (versionId === "original") {
        await store.setMain(product.id, null);
        return json({ product_id: product.id, main_version_id: null });
      }
      // Версию ищем по ключу товара: версию другого товара сюда не подставить.
      const record = typeof versionId === "string" ? await store.getVersion(product.id, versionId) : null;
      if (!record) return fail("У этого товара нет такой версии", 404);
      await store.setMain(product.id, record.id);
      return json({ product_id: product.id, main_version_id: record.id });
    }

    // POST /api/studio/translate — перевод русского промпта, его видит человек до генерации.
    if (parts[0] === "translate" && parts.length === 1) {
      const body = await readJson(request);
      if (body instanceof Response) return body;
      if (unknownKeys(body, ["product_id", "prompt"])) return fail("Лишние поля в запросе", 400);
      const product = productFrom(body.product_id);
      if (!product) return fail("Товар не найден", 404);
      const invalid = validateStudioPrompt(body.prompt);
      if (invalid || typeof body.prompt !== "string") return fail(invalid ?? "Напишите промпт", 400);
      if (!(await underLimit(request, env))) return fail("Слишком много запросов. Подождите минуту", 429);

      const promptRu = body.prompt.trim();
      const promptEn = await translatePrompt(env.AI, promptRu);
      const id = crypto.randomUUID();
      await store.saveTranslation(id, { product_id: product.id, prompt_ru: promptRu, prompt_en: promptEn });
      return json({ translation_id: id, prompt_ru: promptRu, prompt_en: promptEn });
    }

    // POST /api/studio/generate — новая версия по исходному фото и сохранённому переводу.
    if (parts[0] === "generate" && parts.length === 1) {
      const body = await readJson(request);
      if (body instanceof Response) return body;
      if (unknownKeys(body, ["product_id", "translation_id"])) {
        return fail("Лишние поля в запросе: перевод берётся только с сервера", 400);
      }
      const product = productFrom(body.product_id);
      if (!product) return fail("Товар не найден", 404);
      const translationId = body.translation_id;
      if (typeof translationId !== "string" || !TRANSLATION_ID.test(translationId)) return fail("Нет перевода промпта", 400);
      const translation = await store.getTranslation(translationId);
      if (!translation || translation.product_id !== product.id) {
        return fail("Перевод не найден или устарел. Нажмите «Создать» ещё раз", 404);
      }
      const count = (await store.listVersions(product.id)).length;
      if (count >= MAX_VERSIONS_PER_PRODUCT) {
        return fail(`У товара уже ${MAX_VERSIONS_PER_PRODUCT} версий — это предел фотостудии`, 409);
      }
      if (!(await underLimit(request, env))) return fail("Слишком много запросов. Подождите минуту", 429);

      const source = await loadSource(product, deps);
      const image = await editPhoto(env.AI, source, translation.prompt_en);
      const record: VersionRecord = {
        id: newVersionId(),
        product_id: product.id,
        prompt_ru: translation.prompt_ru,
        prompt_en: translation.prompt_en,
        model_prompt: modelPrompt(translation.prompt_en),
        source: { kind: "catalog", photo_id: product.image },
        image_key: "",
        content_type: image.contentType,
        size: image.bytes.byteLength,
        created_at: new Date().toISOString(),
        status: "ready",
      };
      record.image_key = `image:${record.id}`;
      await store.saveVersion(record, image.bytes);
      return json(view(record, count + 1, await store.getMain(product.id)));
    }

    return fail("Не найдено", 404);
  } catch (e) {
    if (e instanceof ModelError) {
      console.error("studio model:", e.message, e.cause instanceof Error ? e.cause.message.slice(0, 200) : "");
      return fail(e.message, 502);
    }
    // В лог — только тип ошибки, без промптов и картинок.
    console.error("studio:", e instanceof Error ? `${e.name}: ${String(e.cause ?? e.message).slice(0, 200)}` : "unknown");
    if (e instanceof StorageError) return fail("Хранилище фотографий сейчас недоступно. Попробуйте позже", 503);
    if (e instanceof RangeError) return fail("Изображение слишком большое, не сохранено", 413);
    return fail("Фотостудия сейчас недоступна", 500);
  }
}
