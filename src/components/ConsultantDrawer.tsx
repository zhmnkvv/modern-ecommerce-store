import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useDialog } from "../hooks/useDialog";
import {
  MAX_HISTORY_MESSAGES,
  MAX_QUESTION_LENGTH,
  validateQuestion,
  type ChatMessage,
  type ConsultantError,
  type ConsultantReply,
  type ToolLogEntry,
} from "../lib/consultant";
import { pluralize } from "../lib/format";
import type { OrderDraft } from "../lib/order";
import { ChatIcon, CloseIcon, SendIcon } from "./Icons";
import { OrderDraftCard, OrderLines } from "./OrderDraftCard";

interface Turn {
  id: number;
  question: string;
  answer?: string;
  error?: string;
  /** undefined — сервер ещё не прислал журнал. */
  log?: ToolLogEntry[];
  draft?: OrderDraft;
  corrected?: true;
}

const examples = ["Что подарить любителю кофе до 10 000 ₸?", "Какой чай у вас есть?", "Собери заказ: 2 зелёных листовых чая и френч-пресс 800 мл"];

const REQUEST_TIMEOUT = 90_000;

/** Вопрос серверу. Сетевые сбои превращаются в понятный текст ошибки. */
async function ask(question: string, history: ChatMessage[]): Promise<Omit<Turn, "id" | "question">> {
  try {
    const res = await fetch("/api/consultant", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ question, history }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT),
    });
    const data = (await res.json()) as ConsultantReply | ConsultantError;
    return data;
  } catch (e) {
    const timedOut = e instanceof DOMException && e.name === "TimeoutError";
    return { error: timedOut ? "Консультант не ответил вовремя. Попробуйте ещё раз" : "Нет связи с консультантом. Проверьте интернет и попробуйте ещё раз" };
  }
}

function LogEntry({ entry }: { entry: ToolLogEntry }) {
  return (
    <li>
      <code className="log-name">{entry.name || "(без названия)"}</code>
      <code className="log-args">{JSON.stringify(entry.args)}</code>
      {entry.count !== undefined && (
        <p>
          Код вернул: {entry.count} {pluralize(entry.count, ["товар", "товара", "товаров"])}
        </p>
      )}
      {entry.check && (
        <p>
          Найдено в каталоге: {entry.check.found} из {entry.check.requested}
        </p>
      )}
      {entry.order && <OrderLines order={entry.order} />}
      {entry.name === "prepare_order" && entry.order && <p>Черновик подготовлен</p>}
      {entry.error && <p className="log-error">Не выполнено: {entry.error}</p>}
    </li>
  );
}

function ToolLog({ log }: { log: ToolLogEntry[] }) {
  return (
    <section className="tool-log" aria-label="Журнал вызовов функций">
      <h3 className="caption">Журнал вызовов</h3>
      {log.length === 0 ? (
        <p>без функции</p>
      ) : (
        <ol>
          {log.map((entry, i) => (
            <LogEntry key={i} entry={entry} />
          ))}
        </ol>
      )}
    </section>
  );
}

export function ConsultantDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { ref, onBackdropClick } = useDialog(open, onClose);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const chatRef = useRef<HTMLOListElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // Новый вопрос или ответ — показываем начало последней реплики. Прокручиваем
  // только список: scrollIntoView сдвинул бы и саму панель.
  useEffect(() => {
    const chat = chatRef.current;
    const last = chat?.lastElementChild;
    if (chat && last instanceof HTMLElement) chat.scrollTo({ top: last.offsetTop - 16 });
  }, [turns]);

  const send = async (text: string) => {
    const question = text.trim();
    if (pending || validateQuestion(question)) return;

    const history = turns
      .filter((t) => t.answer)
      .flatMap((t): ChatMessage[] => [
        { role: "user", content: t.question },
        { role: "assistant", content: t.answer! },
      ])
      .slice(-MAX_HISTORY_MESSAGES);

    const id = Date.now();
    setTurns((prev) => [...prev, { id, question }]);
    setDraft("");
    setPending(true);
    inputRef.current?.focus();

    const reply = await ask(question, history);
    setTurns((prev) => prev.map((t) => (t.id === id ? { ...t, ...reply } : t)));
    // После ошибки возвращаем вопрос в поле, если покупатель не начал новый.
    if (reply.error) setDraft((d) => d || question);
    setPending(false);
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void send(draft);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    void send(draft);
  };

  const lastDraftId = turns.filter((t) => t.draft).at(-1)?.id;

  return (
    <dialog ref={ref} className="drawer" onClick={onBackdropClick} aria-labelledby="consultant-title">
      <div className="drawer-panel">
        <header className="drawer-head">
          <h2 id="consultant-title">ИИ-консультант</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Закрыть консультанта">
            <CloseIcon />
          </button>
        </header>

        {turns.length === 0 ? (
          <div className="chat chat-empty">
            <span className="empty-icon">
              <ChatIcon width={30} height={30} />
            </span>
            <p className="muted">Подберу кофе, чай или оборудование и соберу черновик заказа.</p>
            <ul>
              {examples.map((q) => (
                <li key={q}>
                  <button type="button" className="chip" onClick={() => void send(q)}>
                    {q}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <ol className="chat" ref={chatRef} aria-live="polite">
            {turns.map((t) => (
              <li key={t.id} className="chat-turn">
                <p className="chat-question">
                  <span className="visually-hidden">Ваш вопрос: </span>
                  {t.question}
                </p>
                {t.answer && <p className="chat-answer">{t.answer}</p>}
                {t.corrected && (
                  <p className="order-note">Ответ модели заменён кодом: из него можно было понять, что заказ уже принят.</p>
                )}
                {t.draft && (
                  <OrderDraftCard
                    draft={t.draft}
                    replaced={t.id !== lastDraftId}
                    onBackToChat={() => inputRef.current?.focus()}
                  />
                )}
                {t.error && (
                  <p className="chat-error" role="alert">
                    {t.error}
                  </p>
                )}
                {!t.answer && !t.error && (
                  <p className="chat-loading" role="status">
                    <span className="chat-dots" aria-hidden="true">
                      <i />
                      <i />
                      <i />
                    </span>
                    Консультант думает…
                  </p>
                )}
                {t.log && (t.answer || t.log.length > 0) && <ToolLog log={t.log} />}
              </li>
            ))}
          </ol>
        )}

        <form className="chat-form" onSubmit={onSubmit}>
          <label className="visually-hidden" htmlFor="consultant-question">
            Ваш вопрос
          </label>
          <textarea
            id="consultant-question"
            ref={inputRef}
            rows={2}
            maxLength={MAX_QUESTION_LENGTH}
            placeholder="Спросите о товарах или стоимости"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
          />
          <button type="submit" className="btn btn-primary" disabled={pending || validateQuestion(draft) !== null} aria-label="Отправить вопрос">
            <SendIcon />
          </button>
          <p className="muted tabular">
            ИИ может ошибаться
            <span>
              {draft.length} / {MAX_QUESTION_LENGTH}
            </span>
          </p>
        </form>
      </div>
    </dialog>
  );
}
