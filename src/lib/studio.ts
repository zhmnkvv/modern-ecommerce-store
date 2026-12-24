/** Фотостудия: общие для страницы и Worker лимиты, правила и форма ответов API. */

export const MAX_STUDIO_PROMPT_LENGTH = 500;
/** Больше версий у одного товара не создаётся: так KV не переполнится (см. README). */
export const MAX_VERSIONS_PER_PRODUCT = 20;
/** Результат Flux 768×960 весит около 0,5 МБ; всё, что больше 2 МБ, не сохраняется. */
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

/** Размер картинки, которую возвращает Flux: 4:5, как карточки каталога. */
export const OUTPUT_WIDTH = 768;
export const OUTPUT_HEIGHT = 960;

/**
 * Правила, которые сервер добавляет к каждому английскому промпту. Их показывает
 * и страница, чтобы было видно, что именно получает модель.
 */
export const PRODUCT_GUARD = [
  "The product from the input image must stay exactly the same: the same shape, proportions, colors, materials, packaging, label and logo.",
  "Do not redraw, recolor, distort or crop the product; keep the whole product fully visible.",
  "Do not add new text or logos.",
  "Change only the scene around the product as described above.",
].join(" ");

export const VERSION_ID = /^[0-9a-z]{9}[0-9a-f]{6}$/;

export interface StudioVersion {
  id: string;
  product_id: string;
  /** Порядковый номер у этого товара, с 1. */
  number: number;
  prompt_ru: string;
  prompt_en: string;
  created_at: string;
  status: "ready";
  is_main: boolean;
  image_url: string;
  download_url: string;
  size: number;
}

export interface StudioHistory {
  product_id: string;
  /** null — на сайте исходное фото из каталога. */
  main_version_id: string | null;
  source_download_url: string;
  versions: StudioVersion[];
}

export interface TranslationReply {
  translation_id: string;
  prompt_ru: string;
  prompt_en: string;
}

export interface MainPhotos {
  /** id товара → адрес фото, заменившего исходное. */
  photos: Record<string, string>;
}

export interface StudioError {
  error: string;
}

export function validateStudioPrompt(prompt: unknown): string | null {
  if (typeof prompt !== "string" || prompt.trim() === "") return "Напишите, что изменить на фото";
  if (prompt.trim().length > MAX_STUDIO_PROMPT_LENGTH) {
    return `Промпт слишком длинный: максимум ${MAX_STUDIO_PROMPT_LENGTH} символов`;
  }
  return null;
}

/** Строки нового промпта, которых не было в предыдущем: так видно, что дописано. */
export function addedLines(previous: string, next: string): Set<number> {
  const before = new Set(previous.split("\n").map((l) => l.trim()).filter(Boolean));
  const added = new Set<number>();
  next.split("\n").forEach((line, i) => {
    if (line.trim() && !before.has(line.trim())) added.add(i);
  });
  return added;
}

export type Route = { page: "shop" } | { page: "studio"; productId?: string };

/**
 * Фотостудия живёт по настоящему адресу /studio, а не после #: Cloudflare Access
 * проверяет только путь, а часть после # до сервера не доходит.
 */
export function parseRoute(pathname: string, search = ""): Route {
  if (pathname.replace(/\/+$/, "") !== "/studio") return { page: "shop" };
  const product = new URLSearchParams(search).get("product");
  return { page: "studio", productId: product && /^[a-z0-9-]{1,64}$/.test(product) ? product : undefined };
}

export const studioUrl = (productId?: string) => (productId ? `/studio?product=${productId}` : "/studio");
