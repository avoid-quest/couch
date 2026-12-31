import { useContext, useEffect, useRef, type ReactNode } from "react";
import type { ArtShape } from "@/art-shape";
import { MediaTilesSkeleton } from "@/components/LoadingMedia";
import { Problem } from "@/components/Problem";
import { Shelf } from "@/components/Shelf";
import { errorText } from "@/error-text";
import { LeadSkeleton } from "./Lead";
import { InPreview } from "./RowPreview";
import { storage } from "@/session/device-id";
import { useSessionGate } from "@/session/session-context";

/**
 * How tall a row last stood on this device: its titles decide it, and they arrive after the rows below are drawn. While
 * it loads it keeps that height, so nothing moves when it's there; 0 where it was empty, undefined before the first time.
 */
export function useLastHeight(id: string, loading: boolean) {
  const root = useRef<HTMLDivElement>(null);
  const key = `couch.section-height:${id}`;
  const last = storage.getItem(key);
  const isPreview = useContext(InPreview);
  useEffect(() => {
    if (loading || isPreview || !root.current) return;
    const observer = new ResizeObserver(([entry]) =>
      storage.setItem(key, String(entry?.borderBoxSize[0]?.blockSize ?? 0)),
    );
    observer.observe(root.current);
    return () => observer.disconnect();
  }, [loading, key, isPreview]);
  return { root, lastHeight: last === null || isPreview ? undefined : Number(last) };
}

/**
 * A row in its place, with a shelf's skeleton while it loads. Empty it takes none, also while it loads again. What it
 * still has when it can't be read again stays, and says so under it; where Couch can't be reached, the bar's line does.
 */
export function RowPlace({
  id,
  title,
  shape = "square",
  lead = false,
  loading,
  error,
  onRetry,
  children,
}: {
  id: string;
  title: string;
  shape?: ArtShape;
  /** It leads Home, large. */
  lead?: boolean;
  loading: boolean;
  /** Why it couldn't be read again. */
  error?: unknown;
  onRetry?: () => unknown;
  children: ReactNode;
}) {
  const { connected } = useSessionGate();
  const isPreview = useContext(InPreview);
  const { root, lastHeight } = useLastHeight(lead ? `${id}:lead` : id, loading);
  return (
    <div
      ref={root}
      className="grid min-w-0 content-start empty:hidden"
      style={loading ? { minHeight: lastHeight } : undefined}
    >
      {!loading ? (
        children
      ) : lastHeight === 0 ? null : lead ? (
        <LeadSkeleton label={title} />
      ) : (
        <Shelf title={title} loading>
          <MediaTilesSkeleton shape={shape} />
        </Shelf>
      )}
      {!loading && connected && !isPreview && children && (
        <Problem
          role="status"
          error={error && `This may be out of date. ${errorText(error)}`}
          onRetry={onRetry}
          className="mt-2 text-muted-foreground"
        />
      )}
    </div>
  );
}
