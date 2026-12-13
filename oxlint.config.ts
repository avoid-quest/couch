import effect from "@avoid.quest/config/oxlint/effect";
import { defineConfig } from "oxlint";

export default defineConfig({
  extends: [effect],
  ignorePatterns: ["src/client/routeTree.gen.ts", "vendor/**"],
  rules: {
    "no-control-regex": "off",
    "unicorn/no-useless-spread": "off",
    "oxc/only-used-in-recursion": "off",
  },
  overrides: [
    {
      files: ["tests/**"],
      rules: { "typescript/no-this-alias": "off" },
    },
  ],
});
