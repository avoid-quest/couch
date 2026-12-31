import { AudioLines } from "lucide-react";
import { cn } from "@/lib/utils";

/** A Live has no picture. It stands still: what moves would cost a phone the time its sound needs. */
export function LiveMark({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn("grid aspect-square place-items-center bg-secondary", className)}
    >
      <AudioLines className="size-2/5" />
    </span>
  );
}
