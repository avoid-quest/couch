import format from "@avoid.quest/config/oxfmt";
import { defineConfig } from "oxfmt";

export default defineConfig({
  ...format,
  sortImports: false,
  sortTailwindcss: false,
});
