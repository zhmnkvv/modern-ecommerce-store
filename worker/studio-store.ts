import { MAX_IMAGE_BYTES, VERSION_ID } from "../src/lib/studio";
import type { Tournament, TournamentSummary } from "../src/lib/tournament";

/*
 * Хранение фотостудии в Cloudflare KV. Ключи:
 *   image:<versionId>               — сама картинка, двоичные данные JPEG/PNG
 *   version:<productId>:<versionId> — описание версии (JSON)
 *   index:<productId>               — список id версий товара (JSON)
 *   main:<productId>                — какая версия стоит на сайте; нет ключа — исходное фото
 *   site:main                       — все заменённые фото одним ключом {productId: versionId}
 *   translation:<uuid>              — перевод промпта, живёт 10 минут до генерации
 *   tournament:<id>                 — турнир картинок целиком: ветки, промпты, проверки, голоса (JSON)
 *   tournaments                     — список турниров, новые первыми (JSON)
 *   tournaments:day:<YYYY-MM-DD>    — сколько турниров начато за день (лимит нейронов)
 *
 * Картинки турнира лежат под теми же ключами image:<id>, что и версии, но в
 * историю версий товара не попадают: это черновики для сравнения.
 *
 * Зачем index и site:main, если есть list(): в настоящем KV list() видит новые
 * ключи с задержкой до 60 секунд, а get() по известному ключу — сразу. Без индекса
 * только что созданная версия не появлялась в истории (проверено на настоящем KV).
 * list() остаётся запасным путём: он со временем подхватит то, чего нет в индексе.
 *
 * Картинка хранится двоично, а не в Base64: Base64 на треть больше. Исходные фото
 * каталога в KV не копируются — версия ссылается на них по id фотографии.
 * Id версии начинается со времени, поэтому list() отдаёт версии по порядку.
 */

/** Нужная часть API KV: такой же интерфейс у настоящего binding и у Miniflare. */
export interface KvStore {
  get(key: string, type: "text"): Promise<string | null>;
  get(key: string, type: "arrayBuffer"): Promise<ArrayBuffer | null>;
  getWithMetadata<M>(key: string, type: "arrayBuffer"): Promise<{ value: ArrayBuffer | null; metadata: M | null }>;
  put(
    key: string,
    value: string | ArrayBuffer | ArrayBufferView,
    options?: { expirationTtl?: number; metadata?: unknown },
  ): Promise<void>;
  delete(key: string): Promise<void>;
  list<M = unknown>(options: { prefix: string; limit?: number }): Promise<{ keys: { name: string; metadata?: M }[] }>;
}

export interface VersionRecord {
  id: string;
  product_id: string;
  prompt_ru: string;
  prompt_en: string;
  /** Полный текст, который получил Flux: перевод и правила сохранения товара. */
  model_prompt: string;
  source: { kind: "catalog"; photo_id: string };
  image_key: string;
  content_type: "image/jpeg" | "image/png";
  size: number;
  created_at: string;
  status: "ready";
}

export interface PendingTranslation {
  product_id: string;
  prompt_ru: string;
  prompt_en: string;
}

/** KV недоступен или отказал. Наружу уходит общий текст, без подробностей. */
export class StorageError extends Error {
  constructor(cause: unknown) {
    super("photo storage failed", { cause });
    this.name = "StorageError";
  }
}

const TRANSLATION_TTL = 600;

async function guard<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (e) {
    throw new StorageError(e);
  }
}

export function newVersionId(now = Date.now()): string {
  const random = crypto.getRandomValues(new Uint8Array(3));
  return now.toString(36).padStart(9, "0") + [...random].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export class PhotoStore {
  constructor(private readonly kv: KvStore) {}

  saveTranslation(id: string, value: PendingTranslation): Promise<void> {
    return guard(() => this.kv.put(`translation:${id}`, JSON.stringify(value), { expirationTtl: TRANSLATION_TTL }));
  }

  async getTranslation(id: string): Promise<PendingTranslation | null> {
    const raw = await guard(() => this.kv.get(`translation:${id}`, "text"));
    return raw ? (JSON.parse(raw) as PendingTranslation) : null;
  }

  /** Сначала картинка, потом описание: описание никогда не ссылается на пустоту. */
  async saveVersion(record: VersionRecord, image: Uint8Array): Promise<void> {
    if (image.byteLength > MAX_IMAGE_BYTES) throw new RangeError("image too large");
    await guard(() =>
      this.kv.put(record.image_key, image, {
        metadata: { product_id: record.product_id, content_type: record.content_type },
      }),
    );
    try {
      await this.kv.put(`version:${record.product_id}:${record.id}`, JSON.stringify(record));
    } catch (e) {
      await this.kv.delete(record.image_key).catch(() => {});
      throw new StorageError(e);
    }
    const ids = await this.indexIds(record.product_id);
    if (!ids.includes(record.id)) await guard(() => this.kv.put(`index:${record.product_id}`, JSON.stringify([...ids, record.id])));
  }

  private async indexIds(productId: string): Promise<string[]> {
    const raw = await guard(() => this.kv.get(`index:${productId}`, "text"));
    const ids: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string" && VERSION_ID.test(id)) : [];
  }

  async listVersions(productId: string): Promise<VersionRecord[]> {
    const prefix = `version:${productId}:`;
    const [indexed, { keys }] = await Promise.all([
      this.indexIds(productId),
      guard(() => this.kv.list({ prefix, limit: 1000 })),
    ]);
    // Индекс и list() вместе: свежие версии из индекса, старые и пропущенные — из list().
    const ids = [...new Set([...indexed, ...keys.map((k) => k.name.slice(prefix.length))])].sort();
    const records = await Promise.all(ids.map((id) => guard(() => this.kv.get(prefix + id, "text"))));
    return records.flatMap((raw) => (raw ? [JSON.parse(raw) as VersionRecord] : []));
  }

  async getVersion(productId: string, versionId: string): Promise<VersionRecord | null> {
    if (!VERSION_ID.test(versionId)) return null;
    const raw = await guard(() => this.kv.get(`version:${productId}:${versionId}`, "text"));
    return raw ? (JSON.parse(raw) as VersionRecord) : null;
  }

  async getImage(versionId: string): Promise<{ bytes: ArrayBuffer; contentType: string } | null> {
    if (!VERSION_ID.test(versionId)) return null;
    const { value, metadata } = await guard(() =>
      this.kv.getWithMetadata<{ content_type?: string }>(`image:${versionId}`, "arrayBuffer"),
    );
    return value ? { bytes: value, contentType: metadata?.content_type ?? "image/jpeg" } : null;
  }

  async getMain(productId: string): Promise<string | null> {
    const raw = await guard(() => this.kv.get(`main:${productId}`, "text"));
    return raw ? (JSON.parse(raw) as { version_id: string }).version_id : null;
  }

  /** null — вернуть исходное фото каталога. */
  async setMain(productId: string, versionId: string | null): Promise<void> {
    const site = { ...(await this.mainVersions()) };
    if (versionId === null) {
      delete site[productId];
      await guard(() => this.kv.delete(`main:${productId}`));
    } else {
      site[productId] = versionId;
      const value = JSON.stringify({ version_id: versionId, set_at: new Date().toISOString() });
      await guard(() => this.kv.put(`main:${productId}`, value, { metadata: { version_id: versionId } }));
    }
    await guard(() => this.kv.put("site:main", JSON.stringify(site)));
  }

  /** Все заменённые фото одним чтением — его делает каждая страница магазина. */
  async mainVersions(): Promise<Record<string, string>> {
    const raw = await guard(() => this.kv.get("site:main", "text"));
    if (raw) {
      const site = JSON.parse(raw) as Record<string, unknown>;
      return Object.fromEntries(
        Object.entries(site).filter((e): e is [string, string] => typeof e[1] === "string" && VERSION_ID.test(e[1])),
      );
    }
    // Данные, сохранённые до появления site:main: собрать по ключам main:*.
    const { keys } = await guard(() => this.kv.list<{ version_id?: string }>({ prefix: "main:", limit: 1000 }));
    const result: Record<string, string> = {};
    for (const key of keys) {
      const versionId = key.metadata?.version_id;
      if (versionId && VERSION_ID.test(versionId)) result[key.name.slice("main:".length)] = versionId;
    }
    return result;
  }

  /** Картинка без версии — для турнира. */
  async saveImage(id: string, productId: string, image: Uint8Array, contentType: string): Promise<void> {
    if (!VERSION_ID.test(id)) throw new Error("bad image id");
    if (image.byteLength > MAX_IMAGE_BYTES) throw new RangeError("image too large");
    await guard(() => this.kv.put(`image:${id}`, image, { metadata: { product_id: productId, content_type: contentType, kind: "tournament" } }));
  }

  async getTournament(id: string): Promise<Tournament | null> {
    if (!TOURNAMENT_ID.test(id)) return null;
    const raw = await guard(() => this.kv.get(`tournament:${id}`, "text"));
    return raw ? (JSON.parse(raw) as Tournament) : null;
  }

  saveTournament(t: Tournament): Promise<void> {
    return guard(() => this.kv.put(`tournament:${t.id}`, JSON.stringify(t)));
  }

  async listTournaments(): Promise<TournamentSummary[]> {
    const raw = await guard(() => this.kv.get("tournaments", "text"));
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? (list as TournamentSummary[]) : [];
  }

  /** Обновить строку турнира в списке (или добавить новую в начало). */
  async putSummary(summary: TournamentSummary): Promise<void> {
    const list = (await this.listTournaments()).filter((t) => t.id !== summary.id);
    await guard(() => this.kv.put("tournaments", JSON.stringify([summary, ...list].slice(0, MAX_TOURNAMENTS_LISTED))));
  }

  /** Счётчик турниров за день. Возвращает новое значение. */
  async countTournamentToday(day: string): Promise<number> {
    const key = `tournaments:day:${day}`;
    const count = Number((await guard(() => this.kv.get(key, "text"))) ?? 0) + 1;
    await guard(() => this.kv.put(key, String(count), { expirationTtl: 2 * 24 * 3600 }));
    return count;
  }
}

export const TOURNAMENT_ID = /^t[0-9a-z]{9}[0-9a-f]{6}$/;
const MAX_TOURNAMENTS_LISTED = 60;
