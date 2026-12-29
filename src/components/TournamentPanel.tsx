import { useCallback, useEffect, useRef, useState } from "react";
import { categories, getProduct, products } from "../data/products";
import { selectStudioProduct } from "../hooks/useRoute";
import { MAX_STUDIO_PROMPT_LENGTH, validateStudioPrompt, type StudioError } from "../lib/studio";
import { STUDIO_RULES } from "../lib/studio-rules";
import {
  allSteps,
  BRANCH_TITLES,
  BRANCHES,
  candidateKey,
  candidateLabel,
  candidates,
  nextStep,
  stepId,
  stepLabel,
  tournamentTally,
  VOTERS,
  type Attempt,
  type BranchId,
  type PromptLine,
  type Tournament,
  type TournamentList,
  type TournamentSummary,
  type Vote,
} from "../lib/tournament";
import type { Product } from "../types";
import { CheckIcon } from "./Icons";
import { ProductImage } from "./ProductImage";

/*
 * Турнир картинок. Ветка А — мой промпт, ветка Б — промпт, улучшенный Gemma.
 * В каждой ветке Flux делает картинку, Gemma проверяет её и дописывает строки
 * с исправлениями, Flux делает следующую. Потом три Vision-модели выбирают
 * лучшую картинку. Каждый шаг — отдельный запрос по кнопке человека.
 */

/** Голос Llama 3.2 — пять запросов к модели подряд, поэтому запас по времени. */
const STEP_TIMEOUT = 240_000;

type Failure = StudioError & { status?: number; tournament_id?: string; step?: string };

/** Ошибка API — объект со строкой error. У самого турнира тоже есть поле error (объект или null). */
const isError = (value: unknown): value is Failure =>
  typeof value === "object" && value !== null && typeof (value as { error?: unknown }).error === "string";

async function api<T>(path: string, body?: unknown, timeout = 60_000): Promise<T | Failure> {
  try {
    const res = await fetch(path, {
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    });
    const data = (await res.json().catch(() => ({ error: `Сервер ответил с ошибкой ${res.status}` }))) as T | Failure;
    return isError(data) ? { ...data, status: res.status } : data;
  } catch (e) {
    const timedOut = e instanceof DOMException && e.name === "TimeoutError";
    return { error: timedOut ? "Сервер не ответил вовремя. Шаг мог завершиться — нажмите «Продолжить»" : "Нет связи с сервером" };
  }
}

/** 1 строка, 2 строки, 5 строк. */
function plural(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

const isLocked = (e: Failure) => e.status === 401 || e.status === 403 || (e.status === 503 && /Access/.test(e.error));

const dateFormat = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

const SOURCE_LABEL: Record<PromptLine["source"], string> = {
  user: "мой промпт",
  improved: "улучшение ИИ",
  fix: "исправление",
};

function PromptLines({ lines, highlightFrom }: { lines: PromptLine[]; highlightFrom?: number }) {
  return (
    <ol className="tour-lines">
      {lines.map((line, i) => {
        const added = highlightFrom !== undefined && line.attempt >= highlightFrom && line.source === "fix";
        return (
          <li key={i} className={added ? "is-added" : undefined}>
            <span className={`tour-tag is-${line.source}`}>
              {SOURCE_LABEL[line.source]}
              {line.source === "fix" ? ` → ${line.attempt}` : ""}
            </span>
            <span>{line.ru}</span>
            {line.ru !== line.en && <span className="tour-en">{line.en}</span>}
          </li>
        );
      })}
    </ol>
  );
}

function AttemptCard({ branch, attempt, total, votes }: { branch: BranchId; attempt: Attempt; total: number; votes: number }) {
  const key = candidateKey(branch, attempt.number);
  return (
    <article className="tour-attempt" aria-labelledby={`tour-${key}`}>
      <div className="tour-attempt-media">
        <a href={attempt.image_url} target="_blank" rel="noreferrer" className="img-frame is-loaded studio-frame">
          <img src={attempt.image_url} alt={`Картинка ${candidateLabel(key)}`} loading="lazy" />
        </a>
        {votes > 0 && (
          <span className="badge badge-accent tour-votes-badge">
            {votes} {plural(votes, "голос", "голоса", "голосов")}
          </span>
        )}
      </div>
      <div className="tour-attempt-body">
        <h4 id={`tour-${key}`} className="tour-attempt-title">
          Картинка {candidateLabel(key)} <span className="muted small">попытка {attempt.number} из {total}</span>
        </h4>

        {attempt.added.length > 0 ? (
          <div>
            <p className="caption">Добавлено после проверки попытки {attempt.number - 1}</p>
            <ul className="tour-fixes">
              {attempt.added.map((l, i) => (
                <li key={i}>{l.ru}</li>
              ))}
            </ul>
          </div>
        ) : attempt.number > 1 ? (
          <p className="muted small">Проверка не нашла, что дописать: та же подсказка, новая генерация.</p>
        ) : null}

        <details>
          <summary>Полный промпт попытки: {attempt.lines.length} {plural(attempt.lines.length, "строка", "строки", "строк")} и общие правила</summary>
          <PromptLines lines={attempt.lines} highlightFrom={attempt.number} />
          <p className="caption">Текст, который получил Flux</p>
          <p className="studio-prompt is-en tour-model-prompt">{attempt.model_prompt}</p>
        </details>

        {attempt.review ? (
          <div className="tour-review">
            <p className="caption">Проверка Gemma</p>
            {attempt.review.summary_ru && <p>{attempt.review.summary_ru}</p>}
            {attempt.review.problems.length > 0 ? (
              <ul className="tour-problems">
                {attempt.review.problems.map((p, i) => (
                  <li key={i}>{p}</li>
                ))}
              </ul>
            ) : (
              <p className="muted small">Проблем не найдено.</p>
            )}
            {attempt.review.fixes.length > 0 && (
              <>
                <p className="caption">{attempt.number < total ? `Строки для попытки ${attempt.number + 1}` : "Предложенные строки (попыток больше нет)"}</p>
                <ul className="tour-fixes">
                  {attempt.review.fixes.map((l, i) => (
                    <li key={i}>
                      {l.ru} <span className="tour-en">{l.en}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        ) : (
          <p className="muted small">Проверка ещё не выполнена.</p>
        )}
      </div>
    </article>
  );
}

function BranchColumn({ t, branch, activeStep }: { t: Tournament; branch: BranchId; activeStep: string | null }) {
  const b = t.branches[branch];
  const tally = tournamentTally(t);
  const placeholders = Array.from({ length: t.attempts_per_branch - b.attempts.length }, (_, i) => b.attempts.length + i + 1);
  return (
    <section className={`tour-branch is-${branch.toLowerCase()}`} aria-labelledby={`branch-${branch}`}>
      <header className="tour-branch-head">
        <h3 id={`branch-${branch}`}>{BRANCH_TITLES[branch]}</h3>
        <p className="muted small">
          {branch === "A"
            ? "Мой промпт без изменений: только перевод для Flux и общие правила."
            : "Gemma смотрит на исходное фото и данные товара и дописывает размеры, форму, композицию и свет."}
        </p>
      </header>
      {b.lines.length > 0 ? (
        <div className="tour-start-prompt">
          <p className="caption">{branch === "A" ? "Мой промпт (перевод для Flux)" : "Улучшенный промпт"}</p>
          <PromptLines lines={b.lines} />
          {b.note_ru && <p className="muted small">{b.note_ru}</p>}
        </div>
      ) : (
        <p className="muted small">{activeStep === `prepare-${branch}` ? "Готовлю промпт…" : "Промпт ещё не готов."}</p>
      )}
      {b.attempts.map((a) => (
        <AttemptCard key={a.number} branch={branch} attempt={a} total={t.attempts_per_branch} votes={tally.counts[candidateKey(branch, a.number)] ?? 0} />
      ))}
      {placeholders.map((n) => (
        <div key={n} className="tour-attempt is-pending" aria-hidden={activeStep !== `generate-${branch}${n}`}>
          <div className="tour-placeholder">
            {activeStep === `generate-${branch}${n}` ? (
              <span className="chat-loading">
                <span className="chat-dots" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                Flux создаёт картинку {candidateLabel(candidateKey(branch, n))}…
              </span>
            ) : (
              <span className="muted small">Картинка {candidateLabel(candidateKey(branch, n))} — ещё не создана</span>
            )}
          </div>
        </div>
      ))}
    </section>
  );
}

function VoteCard({ vote, voterName, method, t, onRetry, disabled }: { vote?: Vote; voterName: string; method: string; t: Tournament; onRetry: () => void; disabled: boolean }) {
  const chosen = vote?.choice ? candidates(t).find((c) => c.key === vote.choice) : undefined;
  return (
    <li className={`tour-vote ${vote?.status === "error" ? "is-error" : ""}`}>
      <div className="tour-vote-thumb">
        {chosen ? <img src={chosen.attempt.image_url} alt={`Выбор: ${candidateLabel(chosen.key)}`} loading="lazy" /> : <span aria-hidden="true">—</span>}
      </div>
      <div className="tour-vote-body">
        <p className="tour-vote-head">
          <strong>{voterName}</strong>
          {vote?.status === "done" && vote.choice && <span className="badge badge-accent">выбрала {candidateLabel(vote.choice)}</span>}
          {vote?.status === "abstain" && <span className="badge">голос не засчитан</span>}
        </p>
        <p className="muted small">{method}</p>
        {!vote && <p className="muted small">Ещё не голосовала.</p>}
        {vote?.reason && <p>{vote.reason}</p>}
        {vote?.scores && (
          <p className="muted small tabular">
            Оценки: {Object.entries(vote.scores)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([k, s]) => `${candidateLabel(k)} — ${s}`)
              .join(", ")}
          </p>
        )}
        {vote?.status === "error" && <p className="order-error">{vote.error}</p>}
        {(vote?.status === "error" || vote?.status === "abstain") && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry} disabled={disabled}>
            Повторить голос
          </button>
        )}
      </div>
    </li>
  );
}

function Scoreboard({ t }: { t: Tournament }) {
  const tally = tournamentTally(t);
  const list = candidates(t);
  const max = Math.max(1, ...Object.values(tally.counts));
  const votersDone = t.votes.length === VOTERS.length;
  return (
    <div className="tour-score">
      <ul className="tour-bars">
        {list.map((c) => (
          <li key={c.key} className={tally.leaders.includes(c.key) && tally.outcome !== "none" ? "is-leader" : undefined}>
            <span className="tour-bar-label">{candidateLabel(c.key)}</span>
            <span className="tour-bar-track">
              <span className="tour-bar-fill" style={{ width: `${(tally.counts[c.key] / max) * 100}%` }} />
            </span>
            <span className="tabular">{tally.counts[c.key]}</span>
          </li>
        ))}
      </ul>
      {votersDone && (
        <div className="tour-result" role="status">
          {tally.outcome === "winner" && (
            <>
              <CheckIcon width={18} height={18} />
              <p>
                Победитель — картинка <strong>{candidateLabel(tally.leaders[0])}</strong> ({tally.leaders[0].startsWith("A") ? "ветка А, мой промпт" : "ветка Б, улучшенный ИИ"}), {tally.counts[tally.leaders[0]]} из {tally.votes}{" "}
                засчитанных голосов.
              </p>
            </>
          )}
          {tally.outcome === "tie" && (
            <p>
              Ничья: по {tally.counts[tally.leaders[0]]} {plural(tally.counts[tally.leaders[0]], "голосу", "голоса", "голосов")} у картинок{" "}
              {tally.leaders.map(candidateLabel).join(", ")}. Победителя нет.
            </p>
          )}
          {tally.outcome === "none" && <p>Ни одного засчитанного голоса — победителя нет.</p>}
        </div>
      )}
    </div>
  );
}

function Progress({ t, activeStep }: { t: Tournament; activeStep: string | null }) {
  const steps = allSteps(t.attempts_per_branch);
  const next = stepId(nextStep(t));
  const order = steps.map(stepId);
  const nextIndex = order.indexOf(next);
  return (
    <ol className="tour-progress" aria-label="Ход турнира">
      {steps.map((step, i) => {
        const id = stepId(step);
        const vote = step.kind === "vote" ? t.votes.find((v) => v.voter === step.voter) : undefined;
        const state =
          id === activeStep
            ? "is-active"
            : t.error?.step === id
              ? "is-error"
              : vote?.status === "error"
                ? "is-error"
                : nextIndex === -1 || i < nextIndex || vote
                  ? "is-done"
                  : "is-pending";
        return (
          <li key={id} className={state}>
            <span className="tour-dot" aria-hidden="true" />
            <span>{stepLabel(step)}</span>
            <span className="visually-hidden">
              {state === "is-done" ? " — готово" : state === "is-active" ? " — выполняется" : state === "is-error" ? " — ошибка" : " — ждёт"}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function resultText(s: TournamentSummary): string {
  if (s.status === "running") return "не закончен";
  if (s.status === "error") return "остановлен с ошибкой";
  if (!s.result || s.result.outcome === "none") return "нет голосов";
  const score = s.result.leaders.map((k) => `${candidateLabel(k)}: ${s.result!.counts[k]}`).join(", ");
  return s.result.outcome === "tie" ? `ничья (${score})` : `${candidateLabel(s.result.leaders[0])}, ${s.result.counts[s.result.leaders[0]]} из ${s.result.votes}`;
}

export function TournamentPanel({ product }: { product: Product }) {
  const [list, setList] = useState<TournamentSummary[] | null>(null);
  const [t, setT] = useState<Tournament | null>(null);
  const [prompt, setPrompt] = useState("");
  const [running, setRunning] = useState(false);
  const [activeStep, setActiveStep] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [locked, setLocked] = useState<string | null>(null);
  /** Синхронная защита от двойного нажатия: state обновится только после отрисовки. */
  const busy = useRef(false);
  const wanted = useRef<string | null>(null);

  const open = useCallback(async (id: string) => {
    const data = await api<Tournament>(`/api/studio/tournaments/${id}`);
    if (isError(data)) return setProblem(data.error);
    setT(data);
    setPrompt(data.prompt_ru);
  }, []);

  const loadList = useCallback(async () => {
    const data = await api<TournamentList>("/api/studio/tournaments");
    if (isError(data)) {
      if (isLocked(data)) setLocked(data.error);
      else setProblem(data.error);
      return null;
    }
    setList(data.tournaments);
    return data.tournaments;
  }, []);

  useEffect(() => {
    let alive = true;
    setT(null);
    setProblem(null);
    void (async () => {
      const tournaments = await loadList();
      if (!alive || !tournaments) return;
      const id = wanted.current ?? tournaments.find((s) => s.product_id === product.id)?.id;
      wanted.current = null;
      if (id) await open(id);
      else setPrompt("");
    })();
    return () => {
      alive = false;
    };
  }, [product.id, loadList, open]);

  const upsertSummary = (next: Tournament) =>
    setList((l) => {
      const tally = next.status === "done" ? tournamentTally(next) : null;
      const winner = tally?.outcome === "winner" ? candidates(next).find((c) => c.key === tally.leaders[0]) : undefined;
      const summary: TournamentSummary = {
        id: next.id,
        product_id: next.product_id,
        prompt_ru: next.prompt_ru,
        status: next.status,
        created_at: next.created_at,
        result: tally,
        winner_image_url: winner?.attempt.image_url ?? null,
      };
      return [summary, ...(l ?? []).filter((s) => s.id !== next.id)];
    });

  /** Выполнять шаги по одному, пока турнир не закончится или шаг не упадёт. */
  const drive = async (start: Tournament, retryVote?: string) => {
    if (busy.current) return;
    busy.current = true;
    setRunning(true);
    setProblem(null);
    let current = start;
    let first = true;
    try {
      for (;;) {
        const step = nextStep(current);
        if (step.kind === "done" && current.status === "done" && !(first && retryVote)) break;
        setActiveStep(retryVote && first ? `vote-${retryVote}` : stepId(step));
        const res = await api<Tournament>(`/api/studio/tournaments/${current.id}/step`, first && retryVote ? { retry_vote: retryVote } : {}, STEP_TIMEOUT);
        first = false;
        if (isError(res)) {
          setProblem(res.status === 409 && res.step ? `${res.error}.` : res.error);
          break;
        }
        current = res;
        setT(res);
        upsertSummary(res);
        if (res.status !== "running") break;
      }
    } finally {
      busy.current = false;
      setRunning(false);
      setActiveStep(null);
    }
  };

  const start = async () => {
    if (busy.current) return;
    const invalid = validateStudioPrompt(prompt);
    if (invalid) return setProblem(invalid);
    busy.current = true;
    setRunning(true);
    setProblem(null);
    const created = await api<Tournament>("/api/studio/tournaments", { product_id: product.id, prompt: prompt.trim() });
    busy.current = false;
    setRunning(false);
    if (isError(created)) {
      if (created.tournament_id) await open(created.tournament_id);
      return setProblem(created.error);
    }
    setT(created);
    upsertSummary(created);
    await drive(created);
  };

  const pick = (s: TournamentSummary) => {
    if (busy.current) return;
    if (s.product_id === product.id) return void open(s.id);
    wanted.current = s.id;
    selectStudioProduct(s.product_id);
  };

  if (locked) {
    return (
      <div className="studio-status is-error" role="alert">
        <h2 className="studio-locked-title">Нужен вход</h2>
        <p>{locked}.</p>
        <a className="btn btn-secondary btn-sm" href="/studio?tab=tournament">
          Открыть заново
        </a>
      </div>
    );
  }

  const finished = t?.status === "done";
  const canContinue = t && !running && t.status !== "done";
  const isNewPrompt = !t || prompt.trim() !== t.prompt_ru;

  return (
    <div className="tour">
      <div className="tour-setup">
        <div className="tour-setup-fields">
          <label className="studio-field">
            <span className="caption">Товар</span>
            <select value={product.id} disabled={running} onChange={(e) => selectStudioProduct(e.target.value)}>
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
            <span className="caption">Исходный промпт на русском</span>
            <textarea
              rows={4}
              maxLength={MAX_STUDIO_PROMPT_LENGTH}
              value={prompt}
              disabled={running}
              placeholder="Например: поставь товар на деревянный стол у окна, мягкий утренний свет."
              onChange={(e) => setPrompt(e.target.value)}
            />
            <span className="muted small tabular studio-counter">
              {prompt.length} / {MAX_STUDIO_PROMPT_LENGTH}
            </span>
          </label>
          <div className="studio-actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={running || validateStudioPrompt(prompt) !== null || (!!t && t.status !== "done" && !isNewPrompt)}
              onClick={() => void start()}
            >
              {running && !t ? "Создаю турнир…" : "Начать турнир"}
            </button>
            {canContinue && (
              <button type="button" className="btn btn-secondary" onClick={() => void drive(t)}>
                {t.status === "error" ? "Повторить шаг" : "Продолжить турнир"}
              </button>
            )}
          </div>
          <p className="muted small">
            Один турнир — 4 картинки Flux и около 15 запросов к моделям, примерно 900 нейронов из дневных 10 000. Не больше 6 турниров в
            день. Модели работают только после нажатия кнопки; открыть страницу бесплатно.
          </p>
        </div>
        <div className="tour-source">
          <p className="caption">Исходное фото — его получает каждая модель</p>
          <ProductImage photoId={product.image} alt={product.imageAlt} sizes="200px" widths={[240, 400]} className="studio-frame" />
        </div>
      </div>

      <details className="studio-guard">
        <summary>Общие правила — добавляются к обеим веткам и учитываются при проверке и голосовании</summary>
        <ol className="tour-rules">
          {STUDIO_RULES.map((r) => (
            <li key={r.title}>
              <strong>{r.title}.</strong> {r.ru}
            </li>
          ))}
        </ol>
      </details>

      {problem && (
        <p className="order-error" role="alert">
          {problem}
        </p>
      )}

      {t && (
        <>
          <div className="tour-head">
            <h2>
              Турнир: {product.name}
              <span className="muted small"> · {dateFormat.format(new Date(t.created_at))}</span>
            </h2>
            <p className="tour-prompt-quote">«{t.prompt_ru}»</p>
            {t.neurons && (
              <p className="muted small tabular">
                Расход Workers AI: {Math.round(Object.values(t.neurons).reduce((sum, n) => sum + n, 0))} нейронов на перевод, улучшение, проверки и
                голоса (Flux своего расхода в ответе не сообщает).
              </p>
            )}
          </div>

          {t.status === "error" && t.error && (
            <div className="studio-status is-error" role="alert">
              <p className="order-error">{t.error.message}</p>
              <button type="button" className="btn btn-secondary btn-sm" disabled={running} onClick={() => void drive(t)}>
                Повторить шаг
              </button>
            </div>
          )}

          <Progress t={t} activeStep={activeStep} />

          <div className="tour-branches">
            {BRANCHES.map((b) => (
              <BranchColumn key={b} t={t} branch={b} activeStep={activeStep} />
            ))}
          </div>

          <section className="tour-voting" aria-labelledby="tour-voting-title">
            <h3 id="tour-voting-title">Голосование трёх Vision-моделей</h3>
            <p className="muted small">
              Каждая модель получает исходное фото, все картинки, мой промпт и общие правила. Картинки идут в перемешанном порядке под номерами, без
              названий веток.
            </p>
            <p className="small tabular">
              Номера на бюллетене этого турнира:{" "}
              {t.ballot
                .filter((k) => candidates(t).some((c) => c.key === k))
                .map((k, i) => `${i + 1} — ${candidateLabel(k)}`)
                .join(", ")}
              . Если модель пишет «кандидат 2», это вторая картинка из этого списка.
            </p>
            <ul className="tour-vote-list">
              {VOTERS.map((voter) => (
                <VoteCard
                  key={voter.id}
                  t={t}
                  vote={t.votes.find((v) => v.voter === voter.id)}
                  voterName={voter.name}
                  method={
                    voter.method === "together"
                      ? "Видит исходное фото и все картинки в одном запросе и выбирает одну."
                      : "Видит одну картинку за запрос: сначала описывает исходное фото, затем оценивает каждую картинку от 0 до 100."
                  }
                  disabled={running}
                  onRetry={() => void drive(t, voter.id)}
                />
              ))}
            </ul>
            <Scoreboard t={t} />
            {!finished && t.votes.length === 0 && <p className="muted small">Голосование начнётся, когда обе ветки сделают все картинки.</p>}
          </section>
        </>
      )}

      {list && list.length > 0 && (
        <section className="tour-history" aria-labelledby="tour-history-title">
          <h3 id="tour-history-title">Все турниры</h3>
          <div className="tour-table-wrap">
            <table className="tour-table">
              <thead>
                <tr>
                  <th scope="col">Товар</th>
                  <th scope="col">Промпт</th>
                  <th scope="col">Победитель</th>
                  <th scope="col">Когда</th>
                </tr>
              </thead>
              <tbody>
                {list.map((s) => (
                  <tr key={s.id} className={s.id === t?.id ? "is-current" : undefined}>
                    <td>
                      <button type="button" className="btn btn-text" onClick={() => pick(s)} disabled={running}>
                        {getProduct(s.product_id)?.name ?? s.product_id}
                      </button>
                    </td>
                    <td className="tour-table-prompt">{s.prompt_ru}</td>
                    <td>{resultText(s)}</td>
                    <td className="muted small">{dateFormat.format(new Date(s.created_at))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
