import { products } from "../src/data/products";
import type { ChatMessage } from "../src/lib/consultant";
import { buildOrder, normalizeName } from "./order";

/*
 * Память разговора. Историю присылает браузер, поэтому она помогает только
 * понять, о чём речь: цены из неё вырезаются, а справка о товарах строится
 * по каталогу. Ни одно слово из истории в системные правила не попадает.
 */

/** Товары каталога, названные в тексте, в порядке появления. */
export function mentionedProducts(text: string): string[] {
  const haystack = normalizeName(text);
  return products
    .map((p) => ({ name: p.name, at: haystack.indexOf(normalizeName(p.name)) }))
    .filter((m) => m.at >= 0)
    .sort((a, b) => a.at - b.at)
    .map((m) => m.name);
}

/** Суммы в ответах консультанта: «8 900 ₸», «8900 тенге», «Итого: 14 300». */
const PRICE = /(?<![\d.,])(?:\d{1,3}(?:[ \u00a0\u202f]\d{3})+|\d{4,})(?!\d)(?:[ \u00a0\u202f]?(?:₸|тенге|тг|KZT))?|(?<!\d)\d+[ \u00a0\u202f]?(?:₸|тенге|тг|KZT)/gi;

/** Старая цена могла измениться, поэтому модель её просто не видит. */
export const withoutPrices = (text: string) => text.replace(PRICE, "(цену узнай функцией)");

/** История в формате модели: роли и порядок сохраняются, цены из ответов убраны. */
export function historyMessages(history: ChatMessage[]): { role: ChatMessage["role"]; content: string }[] {
  return history.map(({ role, content }) => ({ role, content: role === "assistant" ? withoutPrices(content) : content }));
}

/** Справка для порядковых номеров и правок заказа. Названия — только из каталога. */
export function conversationNote(history: ChatMessage[]): string {
  if (history.length === 0) return "Это начало разговора: ранее упомянутых товаров нет.";

  const answers = history.filter((m) => m.role === "assistant");
  const list = answers
    .filter((m) => !m.draft)
    .map((m) => mentionedProducts(m.content))
    .filter((names) => names.length > 1)
    .at(-1);
  const last = mentionedProducts(answers.at(-1)?.content ?? "");
  const items = answers.filter((m) => m.draft).at(-1)?.draft;
  // Количество и названия перепроверяются: черновик тоже пришёл из браузера.
  const order = items ? buildOrder(items) : undefined;

  const lines = [
    list
      ? `Последний показанный список: ${list.map((name, i) => `${i + 1}) ${name}`).join("; ")}. Последний в списке: ${list.at(-1)}.`
      : "Списка товаров в последних сообщениях нет: порядковый номер («второй») понять нельзя, спроси, какой товар нужен.",
  ];
  if (last.length === 1) lines.push(`Товар из последнего ответа («этот»): ${last[0]}.`);
  lines.push(
    order?.ok
      ? `Текущий черновик, ещё не подтверждён: ${order.items.map((i) => `${i.name} × ${i.quantity}`).join("; ")}.`
      : "Текущего черновика заказа нет.",
  );
  return lines.join("\n");
}
