import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@avoid.quest/ui";

// The messages every Saved tab shows around its rows (docs/design.md "Messages").

/** An empty tab: what goes here and the next step. */
export function SavedEmpty({
  title,
  children,
  action,
}: {
  title?: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <Empty>
      <EmptyHeader>
        {title && (
          <EmptyTitle>
            <h2>{title}</h2>
          </EmptyTitle>
        )}
        <EmptyDescription>{children}</EmptyDescription>
      </EmptyHeader>
      {action && <EmptyContent>{action}</EmptyContent>}
    </Empty>
  );
}

/**
 * Keeps focus in a list when a row goes away: once the row is gone, focus the row that took its place, or the fallback.
 */
export function useRemovalFocus(
  ids: string[],
  list: RefObject<HTMLElement | null>,
  fallback: () => HTMLElement | null | undefined,
) {
  const removed = useRef<{ id: string; index: number } | null>(null);
  useEffect(() => {
    const target = removed.current;
    if (!target || ids.includes(target.id)) return;
    removed.current = null;
    const rows = list.current?.querySelectorAll("li");
    (
      rows?.[Math.min(target.index, rows.length - 1)]?.querySelector<HTMLElement>(
        "a[href], button:not(:disabled)",
      ) ?? fallback()
    )?.focus();
  });
  return (id: string, index: number) => {
    removed.current = { id, index };
  };
}
