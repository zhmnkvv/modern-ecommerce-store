import { useCallback, useEffect, useRef, useState } from "react";
import { categories, products } from "../data/products";
import {
  addedLines,
  MAX_STUDIO_PROMPT_LENGTH,
  PRODUCT_GUARD,
  validateStudioPrompt,
  type StudioError,
  type StudioTab,
  type StudioHistory,
  type StudioVersion,
  type TranslationReply,
} from "../lib/studio";
import { selectStudioProduct, selectStudioTab } from "../hooks/useRoute";
import { usePhotos } from "../state/PhotoContext";
import type { Product } from "../types";
import { CheckIcon } from "./Icons";
import { ProductImage } from "./ProductImage";
import { TournamentPanel } from "./TournamentPanel";

/*
 * Фотостудия: выбрать товар, написать промпт по-русски, получить версию фото,
 * сравнить с исходным или предыдущим вариантом, скачать или поставить на сайт.
 * Каждая версия создаётся заново от исходного фото каталога и хранится в KV.
 */

const ORIGINAL = "original";
const TIMEOUT = 120_000;

type Run =
  | { stage: "idle" }
  | { stage: "translating"; prompt_ru: string }
  | { stage: "generating"; prompt_ru: string; prompt_en: string }
  | { stage: "done"; prompt_ru: string; prompt_en: string; number: number }
  | { stage: "error"; message: string; prompt_ru?: string; prompt_en?: string };

type History =
  | { status: "loading" }
  | { status: "ready"; data: StudioHistory }
  | { status: "error"; message: string }
  /** Сервер не пустил: нет входа через Cloudflare Access или он не настроен. */
  | { status: "locked"; message: string };

type Failure = StudioError & { status?: number };

async function api<T>(path: string, body?: unknown): Promise<T | Failure> {
  try {
    const res = await fetch(path, {
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT),
    });
    const data = (await res.json().catch(() => ({ error: `Сервер ответил с ошибкой ${res.status}` }))) as T | StudioError;
    return isError(data) ? { ...data, status: res.status } : data;
  } catch (e) {
    const timeout = e instanceof DOMException && e.name === "TimeoutError";
    return { error: timeout ? "Сервер не ответил вовремя. Попробуйте ещё раз" : "Нет связи с сервером" };
  }
}

function isError(value: unknown): value is Failure {
  return typeof value === "object" && value !== null && "error" in value;
}

/** 401 и 403 — нет входа или чужой вход, 503 — Access на сервере не настроен. */
const isLocked = (e: Failure) => e.status === 401 || e.status === 403 || (e.status === 503 && /Access/.test(e.error));

const dateFormat = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

const labelOf = (side: string, versions: StudioVersion[]) =>
  side === ORIGINAL ? "Исходное фото" : `Версия ${versions.find((v) => v.id === side)?.number ?? "?"}`;

function Prompt({ text, compareWith }: { text: string; compareWith?: string }) {
  const added = compareWith === undefined ? new Set<number>() : addedLines(compareWith, text);
  return (
    <p className="studio-prompt">
      {text.split("\n").map((line, i) => (
        <span key={i} className={added.has(i) ? "is-added" : undefined}>
          {added.has(i) && <span className="visually-hidden">Новая строка: </span>}
          {line}
        </span>
      ))}
    </p>
  );
}

function Side({
  product,
  side,
  other,
  versions,
  onChange,
  title,
}: {
  product: Product;
  side: string;
  other: string;
  versions: StudioVersion[];
  onChange: (value: string) => void;
  title: string;
}) {
  const version = versions.find((v) => v.id === side);
  const otherVersion = versions.find((v) => v.id === other);
  return (
    <figure className="studio-side">
      <label className="studio-side-pick">
        <span className="caption">{title}</span>
        <select value={side} onChange={(e) => onChange(e.target.value)}>
          <option value={ORIGINAL}>Исходное фото</option>
          {versions.map((v) => (
            <option key={v.id} value={v.id}>
              Версия {v.number}
            </option>
          ))}
        </select>
      </label>
      {version ? (
        <div className="img-frame is-loaded studio-frame">
          <img src={version.image_url} alt={`${product.name}, версия ${version.number}`} />
        </div>
      ) : (
        <ProductImage photoId={product.image} alt={product.imageAlt} sizes="(min-width: 960px) 360px, 45vw" className="studio-frame" />
      )}
      <figcaption>
        {version ? (
          <>
            <Prompt text={version.prompt_ru} compareWith={otherVersion?.prompt_ru} />
            <details>
              <summary>Перевод для модели</summary>
              <p className="studio-prompt is-en">{version.prompt_en}</p>
            </details>
          </>
        ) : (
          <p className="muted small">Фото из каталога, без изменений. Его получает модель при каждой генерации.</p>
        )}
      </figcaption>
    </figure>
  );
}

const TABS: { id: StudioTab; label: string }[] = [
  { id: "versions", label: "Фото товара" },
  { id: "tournament", label: "Турнир картинок" },
];

export function StudioPage({ product, tab = "versions" }: { product: Product; tab?: StudioTab }) {
  return (
    <section className="section container studio" aria-labelledby="studio-title">
      <div className="section-head">
        <h1 id="studio-title">Фотостудия</h1>
        <p className="muted">Новые фото товаров с помощью ИИ: товар остаётся тем же, меняется сцена</p>
      </div>
      <nav className="studio-tabs" aria-label="Разделы фотостудии">
        {TABS.map((t) => (
          <a
            key={t.id}
            href={t.id === "tournament" ? `/studio?product=${product.id}&tab=tournament` : `/studio?product=${product.id}`}
            className={`studio-tab ${t.id === tab ? "is-active" : ""}`}
            aria-current={t.id === tab ? "page" : undefined}
            onClick={(e) => {
              e.preventDefault();
              selectStudioTab(product.id, t.id);
            }}
          >
            {t.label}
          </a>
        ))}
      </nav>
      {tab === "tournament" ? <TournamentPanel product={product} /> : <VersionsPanel product={product} />}
    </section>
  );
}

function VersionsPanel({ product }: { product: Product }) {
  const { setPhoto } = usePhotos();
  const [history, setHistory] = useState<History>({ status: "loading" });
  const [prompt, setPrompt] = useState("");
  const [run, setRun] = useState<Run>({ stage: "idle" });
  const [compare, setCompare] = useState({ left: ORIGINAL, right: ORIGINAL });
  const [confirming, setConfirming] = useState<string | null>(null);
  const [replacing, setReplacing] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);

  const busy = run.stage === "translating" || run.stage === "generating";
  const versions = history.status === "ready" ? history.data.versions : [];
  const mainId = history.status === "ready" ? history.data.main_version_id : null;

  const load = useCallback(async () => {
    setHistory({ status: "loading" });
    const data = await api<StudioHistory>(`/api/studio/products/${product.id}/versions`);
    if (isError(data)) return setHistory({ status: isLocked(data) ? "locked" : "error", message: data.error });
    setHistory({ status: "ready", data });
    const last = data.versions.at(-1);
    const previous = data.versions.at(-2);
    setCompare({ left: previous?.id ?? ORIGINAL, right: last?.id ?? ORIGINAL });
  }, [product.id]);

  useEffect(() => {
    setRun({ stage: "idle" });
    setConfirming(null);
    setNotice(null);
    void load();
  }, [load]);

  const create = async () => {
    const invalid = validateStudioPrompt(prompt);
    if (invalid) return setRun({ stage: "error", message: invalid });
    const prompt_ru = prompt.trim();
    setNotice(null);
    setRun({ stage: "translating", prompt_ru });

    const translation = await api<TranslationReply>("/api/studio/translate", { product_id: product.id, prompt: prompt_ru });
    if (isError(translation)) return setRun({ stage: "error", message: translation.error, prompt_ru });
    const { prompt_en } = translation;
    setRun({ stage: "generating", prompt_ru, prompt_en });

    const version = await api<StudioVersion>("/api/studio/generate", {
      product_id: product.id,
      translation_id: translation.translation_id,
    });
    if (isError(version)) return setRun({ stage: "error", message: version.error, prompt_ru, prompt_en });

    setHistory((h) => (h.status === "ready" ? { ...h, data: { ...h.data, versions: [...h.data.versions, version] } } : h));
    setCompare((c) => ({ left: c.right === version.id ? ORIGINAL : c.right, right: version.id }));
    setRun({ stage: "done", prompt_ru, prompt_en, number: version.number });
  };

  const replace = async (target: string) => {
    setReplacing(true);
    const res = await api<{ product_id: string; main_version_id: string | null }>(`/api/studio/products/${product.id}/main`, {
      version_id: target,
    });
    setReplacing(false);
    setConfirming(null);
    if (isError(res)) return setNotice({ ok: false, text: res.error });
    const main = res.main_version_id;
    setHistory((h) =>
      h.status === "ready"
        ? { ...h, data: { ...h.data, main_version_id: main, versions: h.data.versions.map((v) => ({ ...v, is_main: v.id === main })) } }
        : h,
    );
    setPhoto(product.id, main ? `/api/photos/${main}` : null);
    setNotice({ ok: true, text: main ? `На сайте теперь ${labelOf(main, versions).toLowerCase()}` : "На сайте снова исходное фото" });
  };

  const takePrompt = (text: string) => {
    setPrompt(text);
    promptRef.current?.focus();
  };

  const confirmBox = (target: string) =>
    confirming === target && (
      <div className="studio-confirm" role="alertdialog" aria-label="Подтверждение замены">
        <p>
          {target === ORIGINAL
            ? `Вернуть «${product.name}» исходное фото? Его увидят все покупатели.`
            : `Сделать версию ${versions.find((v) => v.id === target)?.number ?? "?"} основным фото «${product.name}»? Его увидят все покупатели: в каталоге, карточке товара и корзине.`}
        </p>
        <div className="studio-actions">
          <button type="button" className="btn btn-primary btn-sm" disabled={replacing} onClick={() => void replace(target)}>
            {replacing ? "Сохраняем…" : "Да, заменить"}
          </button>
          <button type="button" className="btn btn-secondary btn-sm" disabled={replacing} onClick={() => setConfirming(null)}>
            Отмена
          </button>
        </div>
      </div>
    );

  return (
    <>
      <div className="studio-layout">
        <div className="studio-editor">
          <label className="studio-field">
            <span className="caption">Товар</span>
            <select
              value={product.id}
              disabled={busy}
              onChange={(e) => {
                selectStudioProduct(e.target.value);
              }}
            >
              {categories.map((c) => (
                <optgroup key={c.id} label={c.name}>
                  {products
                    .filter((p) => p.category === c.id)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
          </label>

          <label className="studio-field">
            <span className="caption">Промпт на русском</span>
            <textarea
              ref={promptRef}
              rows={5}
              maxLength={MAX_STUDIO_PROMPT_LENGTH}
              value={prompt}
              disabled={busy}
              placeholder="Например: поставь товар на деревянный стол у окна, мягкий утренний свет. Каждое исправление — новой строкой."
              onChange={(e) => setPrompt(e.target.value)}
            />
            <span className="muted small tabular studio-counter">
              {prompt.length} / {MAX_STUDIO_PROMPT_LENGTH}
            </span>
          </label>

          <button
            type="button"
            className="btn btn-primary btn-block"
            disabled={busy || history.status !== "ready" || validateStudioPrompt(prompt) !== null}
            onClick={() => void create()}
          >
            {run.stage === "translating" ? "Перевожу промпт…" : run.stage === "generating" ? "Создаю фото…" : "Создать"}
          </button>

          {run.stage !== "idle" && (
            <div className={`studio-status ${run.stage === "error" ? "is-error" : ""}`} role="status" aria-live="polite">
              {"prompt_ru" in run && run.prompt_ru && (
                <dl>
                  <div>
                    <dt className="caption">Ваш промпт</dt>
                    <dd>
                      <Prompt text={run.prompt_ru} />
                    </dd>
                  </div>
                  <div>
                    <dt className="caption">Перевод для модели</dt>
                    <dd>{"prompt_en" in run && run.prompt_en ? <Prompt text={run.prompt_en} /> : <span className="muted">Перевожу…</span>}</dd>
                  </div>
                </dl>
              )}
              {run.stage === "generating" && (
                <p className="chat-loading">
                  <span className="chat-dots" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </span>
                  Flux меняет сцену вокруг товара, обычно 5–20 секунд…
                </p>
              )}
              {run.stage === "done" && (
                <p className="studio-ok">
                  <CheckIcon width={16} height={16} /> Готова версия {run.number}. Чтобы исправить, допишите строку в промпт и нажмите «Создать» ещё раз.
                </p>
              )}
              {run.stage === "error" && <p className="order-error">{run.message}</p>}
            </div>
          )}

          <details className="studio-guard">
            <summary>Что сервер добавляет к каждому промпту</summary>
            <p className="studio-prompt is-en">{PRODUCT_GUARD}</p>
            <p className="muted small">
              Модель получает исходное фото товара и ваш перевод с этими правилами. Каждая версия создаётся от исходного фото, а не от предыдущей
              версии.
            </p>
          </details>
        </div>

        <div className="studio-result">
          {history.status === "loading" && <p className="muted">Загружаю версии…</p>}
          {history.status === "locked" && (
            <div className="studio-status is-error" role="alert">
              <h2 className="studio-locked-title">Нужен вход</h2>
              <p>{history.message}.</p>
              <p className="muted small">
                Фотостудия — инструмент для сотрудников магазина. На опубликованном сайте Cloudflare Access попросит войти, когда вы
                откроете страницу /studio. Каталог, корзина и консультант доступны всем без входа.
              </p>
              <a className="btn btn-secondary btn-sm" href="/studio">
                Открыть заново
              </a>
            </div>
          )}
          {history.status === "error" && (
            <div className="studio-status is-error" role="alert">
              <p className="order-error">{history.message}</p>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => void load()}>
                Повторить
              </button>
            </div>
          )}
          {history.status === "ready" && (
            <>
              <div className="studio-compare" aria-label="Сравнение">
                <Side
                  product={product}
                  side={compare.left}
                  other={compare.right}
                  versions={versions}
                  title="Было"
                  onChange={(left) => setCompare((c) => ({ ...c, left }))}
                />
                <Side
                  product={product}
                  side={compare.right}
                  other={compare.left}
                  versions={versions}
                  title="Стало"
                  onChange={(right) => setCompare((c) => ({ ...c, right }))}
                />
              </div>
              <p className="muted small">Дописанные строки промпта выделены цветом.</p>
            </>
          )}
        </div>
      </div>

      {notice && (
        <p className={notice.ok ? "studio-ok" : "order-error"} role="status">
          {notice.ok && <CheckIcon width={16} height={16} />} {notice.text}
        </p>
      )}

      {history.status === "ready" && (
        <div className="studio-history">
          <h2>Версии</h2>
          <ol className="studio-versions" reversed>
            {[...versions].reverse().map((v) => (
              <li key={v.id} className={`studio-version ${v.id === compare.right ? "is-current" : ""}`}>
                <button type="button" className="studio-thumb" onClick={() => setCompare({ left: versions[v.number - 2]?.id ?? ORIGINAL, right: v.id })}>
                  <img src={v.image_url} alt={`Версия ${v.number}`} loading="lazy" />
                </button>
                <div className="studio-version-body">
                  <p className="studio-version-head">
                    <strong>Версия {v.number}</strong>
                    <span className="muted small">{dateFormat.format(new Date(v.created_at))}</span>
                    {v.is_main && <span className="badge badge-accent">На сайте</span>}
                  </p>
                  <Prompt text={v.prompt_ru} />
                  <div className="studio-actions">
                    <button type="button" className="btn btn-text" onClick={() => takePrompt(v.prompt_ru)} disabled={busy}>
                      Взять промпт
                    </button>
                    <a className="btn btn-text" href={v.download_url} download>
                      Скачать
                    </a>
                    {!v.is_main && (
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setConfirming(v.id)} disabled={replacing}>
                        Заменить на сайте
                      </button>
                    )}
                  </div>
                  {confirmBox(v.id)}
                </div>
              </li>
            ))}
            <li className="studio-version">
              <div className="studio-thumb">
                <ProductImage photoId={product.image} alt="Исходное фото" sizes="96px" widths={[160, 240]} />
              </div>
              <div className="studio-version-body">
                <p className="studio-version-head">
                  <strong>Исходное фото</strong>
                  <span className="muted small">из каталога</span>
                  {mainId === null && <span className="badge badge-accent">На сайте</span>}
                </p>
                <div className="studio-actions">
                  <a className="btn btn-text" href={history.data.source_download_url} download>
                    Скачать
                  </a>
                  {mainId !== null && (
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setConfirming(ORIGINAL)} disabled={replacing}>
                      Вернуть на сайт
                    </button>
                  )}
                </div>
                {confirmBox(ORIGINAL)}
              </div>
            </li>
          </ol>
          {versions.length === 0 && <p className="muted">Версий пока нет: напишите промпт и нажмите «Создать».</p>}
        </div>
      )}
    </>
  );
}
