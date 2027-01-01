import { createCn } from "@avoid.quest/ui";

/** Knows Couch's own scales (index.css), so `text-meta` merges with sizes, not colours. */
export const cn = createCn({
  spacing: ["caption", "stack", "item", "section"],
  text: ["meta", "body", "heading", "page", "display"],
});
