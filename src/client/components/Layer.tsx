import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** The title of a dialog and what it means, clear of the close button in its corner. */
export function LayerHeader({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("flex flex-col gap-1.5 pr-8", className)} {...props} />;
}
