import { bindings, defineConfig } from "cf/config";

// Конфигурация Cloudflare для Vite Plugin v2 (заменила wrangler.jsonc).
// Сборка: `npm run build` → .cloudflare/output, деплой: `npx cf deploy --prebuilt`.
export default defineConfig({
  worker: {
    // Имя должно совпадать с именем Worker в Cloudflare Dashboard.
    name: "modern-ecommerce-store",
    compatibilityDate: "2026-12-01",
    entrypoint: "./worker/index.ts",
    assets: {
      // SPA: неизвестные пути отдают index.html, а /api/* всегда идёт в Worker.
      notFoundHandling: "single-page-application",
      runWorkerFirst: ["/api/*"],
    },
    env: {
      // Локальной версии моделей нет, поэтому в dev запросы идут в Workers AI удалённо.
      AI: bindings.ai({ dev: { remote: true } }),
      // Не больше 10 вопросов в минуту с одного адреса: API публичный, лимит модели общий.
      CONSULTANT_LIMIT: bindings.rateLimit({ namespace: "1001", simple: { limit: 10, period: 60 } }),
    },
  },
});
