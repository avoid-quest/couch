import cloudflare from "@astrojs/cloudflare";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";

export default defineConfig({
  site: "https://couch.avoid.quest",
  adapter: cloudflare(),
  session: false,
  build: { format: "file" },
  vite: { plugins: [tailwindcss()] },
});
