import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { cloudflare } from "@cloudflare/vite-plugin";

// Cloudflare Vite Plugin запускает dev-сервер в среде workerd и при сборке
// генерирует конфигурацию для `wrangler deploy` (dist/ + .wrangler/deploy).
export default defineConfig({
  plugins: [react(), cloudflare()],
});
