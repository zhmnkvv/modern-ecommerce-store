import { bindings, defineConfig } from "cf/config";

// Конфигурация Cloudflare для Vite Plugin v2 (заменила wrangler.jsonc).
// Сборка: `npm run build` → .cloudflare/output, деплой: `npx cf deploy --prebuilt`.

/*
 * Заполнить перед публикацией фотостудии (README → «Публикация фотостудии»).
 * Это не секреты: адрес команды и AUD-тег видны в каждом токене Access.
 * Если поля пустые, API фотостудии на сайте отвечает 503 — она закрыта целиком.
 */
/** Адрес команды Zero Trust: https://<команда>.cloudflareaccess.com */
const ACCESS_TEAM_DOMAIN = "https://green-sky-79a5.cloudflareaccess.com";
/** Application Audience (AUD) Tag приложения Access для /studio и /api/studio/*. */
const ACCESS_AUD = "52b154a1097913808b65790c9bc2190a7259777067a9f9bb82214d230459ff4d";
/** Id KV namespace для фото на сайте (например, «zerno-photos»). */
const PHOTOS_KV_ID = "ddebebaaadb348f5a46ba1ba4c3237f7";

/** Только для `npm run dev`: имитация входа через Access, как описано в документации. */
const LOCAL_ACCESS_AUD = "zerno-local-dev";

export default defineConfig(({ mode }) => {
  const dev = mode === "development";
  // `PHOTOS_REMOTE_KV_ID=<id> npm run dev` — проверка на настоящем KV (лучше тестовом),
  // а не на локальной копии. Значение не попадает в репозиторий.
  const remoteKvId = dev ? process.env.PHOTOS_REMOTE_KV_ID : undefined;

  return {
    worker: {
      // Имя должно совпадать с именем Worker в Cloudflare Dashboard.
      name: "modern-ecommerce-store",
      compatibilityDate: "2026-12-01",
      entrypoint: "./worker/index.ts",
      assets: {
        // SPA: неизвестные пути (и /studio) отдают index.html, а /api/* всегда идёт в Worker.
        notFoundHandling: "single-page-application",
        runWorkerFirst: ["/api/*"],
      },
      // В dev платформа выставляет ctx.access так, будто вход через Access уже выполнен.
      // В сборке для сайта этого блока нет: там нужен настоящий токен Access.
      ...(dev ? { access: { dev: { aud: LOCAL_ACCESS_AUD, identity: { email: "dev@localhost" } } } } : {}),
      env: {
        // Локальной версии моделей нет, поэтому в dev запросы идут в Workers AI удалённо.
        AI: bindings.ai({ dev: { remote: true } }),
        // Не больше 10 вопросов в минуту с одного адреса: API публичный, лимит модели общий.
        CONSULTANT_LIMIT: bindings.rateLimit({ namespace: "1001", simple: { limit: 10, period: 60 } }),
        // Фотостудия: версии фото и какая из них стоит на сайте. Только KV, без R2.
        // В dev — локальная копия KV в .cloudflare/state, она переживает перезапуск сервера.
        PHOTOS: remoteKvId
          ? bindings.kv({ id: remoteKvId, dev: { remote: true } })
          : bindings.kv(PHOTOS_KV_ID ? { id: PHOTOS_KV_ID } : {}),
        // Перевод и генерация вместе: не больше 6 запросов в минуту с одного адреса.
        STUDIO_LIMIT: bindings.rateLimit({ namespace: "1002", simple: { limit: 6, period: 60 } }),
        ACCESS_TEAM_DOMAIN: dev ? bindings.text("https://local-dev.cloudflareaccess.com") : ACCESS_TEAM_DOMAIN ? bindings.text(ACCESS_TEAM_DOMAIN) : undefined,
        ACCESS_AUD: dev ? bindings.text(LOCAL_ACCESS_AUD) : ACCESS_AUD ? bindings.text(ACCESS_AUD) : undefined,
      },
    },
  };
});
