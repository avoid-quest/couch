import { MediaRowsSkeleton } from "@/components/LoadingMedia";
import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { TryAgain } from "@/components/TryAgain";
import { Search, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";

// The messages every Saved tab shows around its rows (docs/design.md "Messages").

/** Rows waiting to load. */
export function SavedStatus({ connected, loading }: { connected: boolean; loading: boolean }) {
  // Out of reach, the header says so (docs/design.md, Problems); the page keeps what it showed.
  return connected && loading ? <MediaRowsSkeleton /> : null;
}

/** A load or action error, with Try again when the page can retry. */
export function SavedError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <Alert variant="destructive" className="mb-4">
      <AlertDescription>{message}</AlertDescription>
      {onRetry && (
        <AlertAction>
          <TryAgain onClick={onRetry} />
        </AlertAction>
      )}
    </Alert>
  );
}

/** An empty tab: its mark, what goes here, and Search as the way to find something to put there. */
export function SavedEmpty({
  icon: Icon,
  title,
  children,
  onFind,
}: {
  icon?: LucideIcon;
  title?: string;
  children: ReactNode;
  onFind?: () => void;
}) {
  return (
    <Empty className="gap-5 py-0">
      <EmptyHeader className="gap-2">
        {Icon && (
          <EmptyMedia className="mb-2 size-12 rounded-full bg-secondary text-muted-foreground">
            <Icon aria-hidden="true" className="size-5" />
          </EmptyMedia>
        )}
        {title && (
          <EmptyTitle>
            <h2 className="font-heading text-title font-semibold">{title}</h2>
          </EmptyTitle>
        )}
        <EmptyDescription className="text-body text-pretty">{children}</EmptyDescription>
      </EmptyHeader>
      {onFind && (
        <EmptyContent>
          <Button variant="secondary" onClick={onFind}>
            <Search aria-hidden="true" />
            Search
          </Button>
        </EmptyContent>
      )}
    </Empty>
  );
}

/**
 * Keeps focus in a list when a row goes away: once the row is gone and the
 * list is idle, focus the row that took its place, or the fallback.
 */
export function useRemovalFocus(
  ids: string[],
  ready: boolean,
  list: RefObject<HTMLElement | null>,
  fallback: () => HTMLElement | null | undefined,
) {
  const removed = useRef<{ id: string; index: number } | null>(null);
  useEffect(() => {
    const target = removed.current;
    if (!target || !ready || ids.includes(target.id)) return;
    removed.current = null;
    const rows = list.current?.children;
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
