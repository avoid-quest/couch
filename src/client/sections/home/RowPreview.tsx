import { createContext, type ReactNode } from "react";

import { cn } from "@/lib/utils";

export const InPreview = createContext(false);

export function RowPreview({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <InPreview value={true}>
      <div
        inert
        aria-hidden="true"
        data-row-preview
        className={cn("min-w-0 overflow-hidden", className)}
      >
        {/* oxlint-disable-next-line shadcn/no-arbitrary-values -- A row of Home, as small as its line here. */}
        <div className="[zoom:.36] py-1">{children}</div>
      </div>
    </InPreview>
  );
}
