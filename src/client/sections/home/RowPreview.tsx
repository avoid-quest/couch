import { createContext, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Whether a row stands small in the editor, where it keeps no place of its own (RowPlace). */
export const InPreview = createContext(false);

/** A row as Home shows it, small and without its name. Nothing in it can be pressed, focused or read out. */
export function RowPreview({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <InPreview value={true}>
      <div
        inert
        aria-hidden="true"
        data-row-preview
        className={cn("min-w-0 overflow-hidden", className)}
      >
        <div className="py-1 [zoom:.36]">{children}</div>
      </div>
    </InPreview>
  );
}
