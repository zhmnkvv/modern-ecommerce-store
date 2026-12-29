/**
 * Турнир картинок: общая для страницы и Worker форма данных и чистая логика —
 * порядок шагов, накопление строк промпта и подсчёт голосов.
 *
 * Турнир идёт шагами: каждый шаг — один отдельный запрос к серверу и одна
 * работа модели (перевод, улучшение, генерация, проверка, голос). Состояние
 * после каждого шага сохраняется в KV, поэтому прогресс виден, упавший шаг
 * можно повторить, а результат не пропадает при обновлении страницы.
 */

export type BranchId = "A" | "B";
export const BRANCHES: readonly BranchId[] = ["A", "B"];

export const BRANCH_TITLES: Record<BranchId, string> = {
  A: "Ветка А — мой промпт",
  B: "Ветка Б — промпт, улучшенный ИИ",
};

/** Сколько картинок делает каждая ветка. Сейчас 2; архитектура рассчитана до 5. */
export const DEFAULT_ATTEMPTS = 2;
export const MAX_ATTEMPTS = 5;
/** Больше исправлений за одну проверку не дописывается: промпт не разрастается. */
export const MAX_FIXES_PER_REVIEW = 3;

export type VoterId = "gemma" | "scout" | "llama32";

export interface Voter {
  id: VoterId;
  model: string;
  name: string;
  /** together — все картинки в одном запросе; one_by_one — модель видит одну картинку за раз. */
  method: "together" | "one_by_one";
}

export const VOTERS: readonly Voter[] = [
  { id: "gemma", model: "@cf/google/gemma-4-26b-a4b-it", name: "Gemma 4 26B", method: "together" },
  { id: "scout", model: "@cf/meta/llama-4-scout-17b-16e-instruct", name: "Llama 4 Scout 17B", method: "together" },
  // Llama 3.2 Vision принимает одну картинку на запрос (проверено на живой модели:
  // из нескольких она видит только первую), поэтому оценивает кандидатов по одному.
  { id: "llama32", model: "@cf/meta/llama-3.2-11b-vision-instruct", name: "Llama 3.2 11B Vision", method: "one_by_one" },
];

/** Строка промпта. Строки только добавляются: старые никогда не меняются и не удаляются. */
export interface PromptLine {
  /** Текст для Flux. */
  en: string;
  /** Тот же смысл по-русски — для человека. */
  ru: string;
  /** user — перевод моего промпта, improved — улучшение Gemma, fix — исправление после проверки. */
  source: "user" | "improved" | "fix";
  /** Перед какой попыткой строка появилась (1 — исходный промпт ветки). */
  attempt: number;
}

export interface Review {
  model: string;
  /** Что не так с картинкой, по-русски. */
  problems: string[];
  /** Строки, которые проверка предлагает дописать (уже без повторов). */
  fixes: PromptLine[];
  summary_ru: string;
  created_at: string;
}

export interface Attempt {
  /** С 1. */
  number: number;
  image_id: string;
  image_url: string;
  /** Все строки промпта этой попытки — без общих правил. */
  lines: PromptLine[];
  /** Полный текст, который получил Flux: строки и общие правила. */
  model_prompt: string;
  /** Строки, дописанные перед этой попыткой по итогам проверки предыдущей. */
  added: PromptLine[];
  /** Проверка Gemma этой картинки: из неё берутся исправления для следующей попытки. */
  review?: Review;
  created_at: string;
}

export interface Branch {
  id: BranchId;
  /** Начальные строки ветки: перевод моего промпта (А) или улучшенный промпт (Б). */
  lines: PromptLine[];
  /** Ветка Б: что Gemma поменяла и почему. */
  note_ru?: string;
  attempts: Attempt[];
}

export interface Vote {
  voter: VoterId;
  model: string;
  status: "done" | "error" | "abstain";
  /** Ключ выбранной картинки, например "B2". */
  choice?: string;
  /** Одно-два предложения от модели. */
  reason?: string;
  /** Оценки 0–100 по каждой картинке (только у моделей, которые видят по одной). */
  scores?: Record<string, number>;
  error?: string;
  created_at: string;
}

export type TournamentStatus = "running" | "done" | "error";

export interface Tournament {
  id: string;
  product_id: string;
  prompt_ru: string;
  attempts_per_branch: number;
  /** Правила, с которыми прошёл турнир (на случай, если общие правила потом поменяются). */
  rules_en: string;
  branches: Record<BranchId, Branch>;
  /**
   * Порядок картинок при голосовании. Перемешан при создании турнира: модели не
   * видят, где чья ветка, и не голосуют за «первую по порядку».
   */
  ballot: string[];
  votes: Vote[];
  status: TournamentStatus;
  /** Шаг, который упал, и понятная причина. Повтор запускает этот же шаг. */
  error: { step: string; message: string } | null;
  /** Сколько раз шаги падали: после предела турнир останавливается, чтобы не тратить лимит. */
  failures: number;
  /**
   * Нейроны Workers AI по шагам — из поля usage.neurons в ответах моделей.
   * Flux этого поля не возвращает, поэтому генерации здесь не учтены.
   */
  neurons?: Record<string, number>;
  /** Шаг, который сейчас выполняется: защита от повторного запуска. */
  lock: { step: string; at: string } | null;
  created_at: string;
  updated_at: string;
}

export interface TournamentSummary {
  id: string;
  product_id: string;
  prompt_ru: string;
  status: TournamentStatus;
  created_at: string;
  /** Победитель, если турнир закончен: ключ картинки, ничья или нет голосов. */
  result: TallyResult | null;
  winner_image_url: string | null;
}

export interface TournamentList {
  tournaments: TournamentSummary[];
}

export type Step =
  | { kind: "prepare"; branch: BranchId }
  | { kind: "generate"; branch: BranchId; attempt: number }
  | { kind: "review"; branch: BranchId; attempt: number }
  | { kind: "vote"; voter: VoterId }
  | { kind: "done" };

export const candidateKey = (branch: BranchId, attempt: number) => `${branch}${attempt}`;

export function parseCandidate(key: string): { branch: BranchId; attempt: number } | null {
  const m = /^([AB])([1-9])$/.exec(key);
  return m ? { branch: m[1] as BranchId, attempt: Number(m[2]) } : null;
}

export const candidateLabel = (key: string) => {
  const c = parseCandidate(key);
  return c ? `${c.branch === "A" ? "А" : "Б"}${c.attempt}` : key;
};

/** Все картинки турнира в обычном порядке: А1, А2, …, Б1, Б2, … */
export function candidates(t: Pick<Tournament, "branches">): { key: string; attempt: Attempt; branch: BranchId }[] {
  return BRANCHES.flatMap((branch) => t.branches[branch].attempts.map((attempt) => ({ key: candidateKey(branch, attempt.number), attempt, branch })));
}

/**
 * Следующий шаг турнира. Порядок: подготовить обе ветки; затем по кругу
 * сгенерировать попытку и проверить её, пока у каждой ветки не будет нужного
 * числа картинок; затем голоса моделей по одной.
 */
export function nextStep(t: Pick<Tournament, "branches" | "attempts_per_branch" | "votes">): Step {
  for (const branch of BRANCHES) {
    if (t.branches[branch].lines.length === 0) return { kind: "prepare", branch };
  }
  for (let n = 1; n <= t.attempts_per_branch; n++) {
    for (const branch of BRANCHES) {
      const { attempts } = t.branches[branch];
      const current = attempts.find((a) => a.number === n);
      if (!current) {
        const previous = attempts.find((a) => a.number === n - 1);
        return n > 1 && !previous?.review ? { kind: "review", branch, attempt: n - 1 } : { kind: "generate", branch, attempt: n };
      }
    }
  }
  // Последние картинки тоже проверяются: у каждого варианта есть ответ проверки.
  for (const branch of BRANCHES) {
    const last = t.branches[branch].attempts.find((a) => a.number === t.attempts_per_branch);
    if (last && !last.review) return { kind: "review", branch, attempt: last.number };
  }
  for (const voter of VOTERS) {
    if (!t.votes.some((v) => v.voter === voter.id)) return { kind: "vote", voter: voter.id };
  }
  return { kind: "done" };
}

/** Все шаги турнира по порядку — для шкалы прогресса. */
export function allSteps(attempts: number): Step[] {
  const steps: Step[] = BRANCHES.map((branch) => ({ kind: "prepare", branch }) as Step);
  // Тот же порядок, что у nextStep: сначала первые картинки обеих веток, потом
  // в каждой ветке «проверить предыдущую → создать следующую».
  for (let n = 1; n <= attempts; n++) {
    for (const branch of BRANCHES) {
      if (n > 1) steps.push({ kind: "review", branch, attempt: n - 1 });
      steps.push({ kind: "generate", branch, attempt: n });
    }
  }
  for (const branch of BRANCHES) steps.push({ kind: "review", branch, attempt: attempts });
  for (const voter of VOTERS) steps.push({ kind: "vote", voter: voter.id });
  return steps;
}

export function stepId(step: Step): string {
  switch (step.kind) {
    case "prepare":
      return `prepare-${step.branch}`;
    case "generate":
    case "review":
      return `${step.kind}-${step.branch}${step.attempt}`;
    case "vote":
      return `vote-${step.voter}`;
    case "done":
      return "done";
  }
}

const branchName = (b: BranchId) => (b === "A" ? "А" : "Б");

export function stepLabel(step: Step): string {
  switch (step.kind) {
    case "prepare":
      return step.branch === "A" ? "Ветка А: перевод моего промпта" : "Ветка Б: Gemma улучшает промпт";
    case "generate":
      return `Ветка ${branchName(step.branch)}: Flux создаёт картинку ${step.attempt}`;
    case "review":
      return `Ветка ${branchName(step.branch)}: Gemma проверяет картинку ${step.attempt}`;
    case "vote":
      return `Голос: ${VOTERS.find((v) => v.id === step.voter)?.name ?? step.voter}`;
    case "done":
      return "Турнир завершён";
  }
}

/**
 * Новые строки дописываются в конец; старые не меняются и не удаляются.
 * Повтор уже существующей строки не добавляется второй раз.
 */
export function appendLines(previous: readonly PromptLine[], added: readonly PromptLine[]): PromptLine[] {
  const seen = new Set(previous.map((l) => normalize(l.en)));
  const result = [...previous];
  for (const line of added) {
    const key = normalize(line.en);
    if (key === "" || seen.has(key)) continue;
    seen.add(key);
    result.push(line);
  }
  return result;
}

const normalize = (text: string) => text.trim().toLowerCase().replace(/\s+/g, " ").replace(/[.!]+$/, "");

/** Текст для Flux: строки промпта, пустая строка, общие правила. */
export const fluxPrompt = (lines: readonly PromptLine[], rules: string) => `${lines.map((l) => l.en).join("\n")}\n\n${rules}`;

export interface TallyResult {
  /** Сколько голосов у каждой картинки (у всех картинок, даже с нулём). */
  counts: Record<string, number>;
  /** Сколько моделей проголосовало. */
  votes: number;
  /** winner — один лидер; tie — несколько с одинаковым числом; none — голосов нет. */
  outcome: "winner" | "tie" | "none";
  /** Лидеры: один ключ у победителя, несколько при ничьей. */
  leaders: string[];
}

export function tally(keys: readonly string[], votes: readonly Vote[]): TallyResult {
  const counts: Record<string, number> = Object.fromEntries(keys.map((k) => [k, 0]));
  let total = 0;
  for (const vote of votes) {
    if (vote.status !== "done" || !vote.choice || !(vote.choice in counts)) continue;
    counts[vote.choice] += 1;
    total += 1;
  }
  if (total === 0) return { counts, votes: 0, outcome: "none", leaders: [] };
  const max = Math.max(...Object.values(counts));
  const leaders = keys.filter((k) => counts[k] === max);
  return { counts, votes: total, outcome: leaders.length === 1 ? "winner" : "tie", leaders };
}

export const tournamentTally = (t: Pick<Tournament, "branches" | "votes">) =>
  tally(
    candidates(t).map((c) => c.key),
    t.votes,
  );

/** Перемешивание Фишера — Йейтса; random подменяется в тестах. */
export function shuffle<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function validateAttempts(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MAX_ATTEMPTS ? value : DEFAULT_ATTEMPTS;
}
