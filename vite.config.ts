import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { cloudflare } from "@cloudflare/vite-plugin";

// Cloudflare Vite Plugin запускает dev-сервер в среде workerd и при сборке
// пишет готовый результат в .cloudflare/output для `cf deploy --prebuilt`.
// Настройки Worker и binding AI — в cloudflare.config.ts.
export default defineConfig({
  plugins: [react(), cloudflare()],
});
