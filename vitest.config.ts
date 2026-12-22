import { defineConfig } from "vitest/config";

// Отдельный конфиг для тестов: чистая логика (корзина, каталог, функции
// консультанта с подставной моделью) не требует окружения Cloudflare, поэтому плагин здесь не подключается.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "worker/**/*.test.ts"],
  },
});
