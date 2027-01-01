import { AudioLines } from "lucide-react";

import { cn } from "@/lib/utils";

export function LiveMark({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "bg-secondary grid aspect-square place-items-center",
        className
      )}
    >
      <AudioLines className="size-2/5" />
    </span>
  );
}
