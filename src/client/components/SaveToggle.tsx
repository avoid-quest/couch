import type { ComponentProps } from "react";
import { Bookmark } from "lucide-react";
import { Button } from "@avoid.quest/ui";
import { cn } from "@/lib/utils";

/** Save as a bookmark that fills once saved, so nothing beside it moves. */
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
