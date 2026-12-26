import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// cn, told Couch's own scales (index.css), so `text-meta` merges with sizes, not colours, and the shared controls' names,
// so that a class beside `buttonVariants()` wins.
const merge = extendTailwindMerge({
  extend: {
    theme: {
      spacing: [
        "control-xs",
        "control-sm",
        "control",
        "control-lg",
        "control-ends",
        "control-ends-sm",
        "control-ends-lg",
        "field",
        "caption",
        "stack",
        "item",
        "section",
      ],
      radius: ["control-xs", "control-sm"],
    },
    classGroups: {
      "font-size": [
        { text: ["control-sm", "caption", "meta", "body", "title", "heading", "page"] },
      ],
    },
  },
});

export const cn = (...inputs: ClassValue[]) => merge(clsx(inputs));
