/**
 * Общие правила фотостудии для любого товара. Сервер добавляет их к каждому
 * промпту для Flux (обычная генерация и обе ветки турнира), а Gemma и модели
 * голосования проверяют картинки по этим же правилам.
 *
 * Правила намеренно общие: они говорят «сохрани товар таким, какой он есть»,
 * а не описывают конкретную кружку или пачку кофе. Сцену, реквизит и свет
 * выбирает промпт человека.
 */
export interface StudioRule {
  /** Короткое имя для интерфейса. */
  title: string;
  /** Текст для моделей (английский: так их лучше понимает Flux). */
  en: string;
  /** Тот же смысл по-русски — для человека. */
  ru: string;
}

export const STUDIO_RULES: readonly StudioRule[] = [
  {
    title: "Тот же товар",
    en: "The product from the input image must stay exactly the same item: same type, model and construction. Do not replace it with a similar product.",
    ru: "Товар — тот же самый, что на исходном фото: тот же тип, модель и конструкция, без замены на похожий.",
  },
  {
    title: "Пропорции и габариты",
    en: "Keep its real proportions and a realistic size relative to the scene. Do not stretch, shrink or exaggerate any part of it.",
    ru: "Реальные пропорции и правдоподобный размер относительно сцены: ничего не растянуто, не сжато и не преувеличено.",
  },
  {
    title: "Форма, цвет, материал",
    en: "Keep the same shape, colors, materials, packaging, label and logo. Do not redraw or recolor the product.",
    ru: "Та же форма, цвет, материалы, упаковка, этикетка и логотип: товар не перерисован и не перекрашен.",
  },
  {
    title: "Детали",
    en: "Keep every important detail of the product, such as handles, lids, spouts, buttons, seams and printed text, in the same number and place.",
    ru: "Все важные детали — ручки, крышки, носики, кнопки, швы, надписи — на месте и в том же количестве.",
  },
  {
    title: "Свет и экспозиция",
    en: "Use correct exposure and natural lighting: the product is neither overexposed nor too dark, and its colors look true.",
    ru: "Правильная экспозиция и естественный свет: товар не пересвечен и не тёмный, цвета правдивые.",
  },
  {
    title: "Товар виден целиком",
    en: "Show the whole product in the frame: not cropped and not hidden behind other objects.",
    ru: "Товар виден целиком: не обрезан краем кадра и не закрыт другими предметами.",
  },
  {
    title: "Без дублей и лишнего",
    en: "Show exactly one product with no duplicates or copies. Do not add objects the request did not ask for, and do not add new text or logos.",
    ru: "Ровно один товар, без копий и дублей. Без предметов, которых не просили, и без нового текста или логотипов.",
  },
  {
    title: "Соответствие запросу",
    en: "Change only the scene around the product, as the request describes, and make the result match the request.",
    ru: "Меняется только сцена вокруг товара — так, как написано в запросе, и результат соответствует запросу.",
  },
];

/** Правила одним абзацем: так они добавляются к промпту для Flux. */
export const PRODUCT_GUARD = STUDIO_RULES.map((r) => r.en).join(" ");

/** Правила списком — для промптов моделей, которые проверяют картинки. */
export const RULES_LIST_EN = STUDIO_RULES.map((r, i) => `${i + 1}. ${r.en}`).join("\n");
