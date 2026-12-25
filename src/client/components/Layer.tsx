import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** The title of a dialog and what it means, clear of the close button in its corner. */
export function LayerHeader({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("flex flex-col gap-1.5 pr-8", className)} {...props} />;
}

/** A dialog's verbs, at the end of its last line; on a phone one under the other, the main one first. */
export function LayerActions({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn("flex flex-col-reverse gap-2 sm:flex-row sm:justify-end", className)}
      {...props}
    />
  );
}
