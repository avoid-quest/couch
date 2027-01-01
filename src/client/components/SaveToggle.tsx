import { Button } from "@avoid.quest/ui";
import { Bookmark } from "lucide-react";
import type { ComponentProps } from "react";

import { cn } from "@/lib/utils";

export function SaveToggle({
  saved,
  ...props
}: { saved: boolean } & Omit<ComponentProps<typeof Button>, "children">) {
  return (
    <Button
      variant="secondary"
      size="icon"
      aria-label="Save"
      aria-pressed={saved}
      title={saved ? "Remove from Saved" : "Save"}
      {...props}
    >
      <Bookmark aria-hidden="true" className={cn(saved && "fill-current")} />
    </Button>
  );
}
