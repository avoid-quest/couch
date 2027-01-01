import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@avoid.quest/ui";
import { useEffect, useRef, type ReactNode, type RefObject } from "react";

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

export function useRemovalFocus(
  ids: string[],
  list: RefObject<HTMLElement | null>,
  fallback: () => HTMLElement | null | undefined
) {
  const removed = useRef<{ id: string; index: number } | null>(null);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The focus goes to the next row once the page has lost the one that was removed.
  useEffect(() => {
    const target = removed.current;
    if (!target || ids.includes(target.id)) return;
    removed.current = null;
    const rows = list.current?.querySelectorAll("li");
    (
      rows?.[
        Math.min(target.index, rows.length - 1)
      ]?.querySelector<HTMLElement>("a[href], button:not(:disabled)") ??
      fallback()
    )?.focus();
  });
  return (id: string, index: number) => {
    removed.current = { id, index };
  };
}
