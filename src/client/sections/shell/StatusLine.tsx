import { Spinner } from "@avoid.quest/ui";
import type { ReactNode } from "react";

export function StatusLine({
  busy = false,
  children,
}: {
  busy?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      role="status"
      data-status-line
      className="text-muted-foreground flex min-h-8 flex-wrap items-center gap-x-2 gap-y-1 text-sm"
    >
      {busy ? (
        <Spinner
          role="presentation"
          aria-hidden="true"
          aria-label={undefined}
          className="size-3.5"
        />
      ) : (
        <span
          aria-hidden="true"
          className="size-2 shrink-0 rounded-xs border border-current"
        />
      )}
      <span className="min-w-0">{children}</span>
    </div>
  );
}
