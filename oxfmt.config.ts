import format from "@avoid.quest/config/oxfmt";
import { defineConfig } from "oxfmt";

export default defineConfig({
  ...format,
  printWidth: 100,
  trailingComma: "all",
  sortImports: false,
  sortPackageJson: false,
  sortTailwindcss: false,
  ignorePatterns: [
    ...(format.ignorePatterns ?? []),
    "**/*.md",
    "src/client/public/**",
    "tests/fixtures/**",
    "vendor/**",
    "packaging/**",
    "native/**",
  ],
});
