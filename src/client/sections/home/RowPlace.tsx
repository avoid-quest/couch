import { useContext, useEffect, useRef, type ReactNode } from "react";

import type { ArtShape } from "@/art-shape";
import { MediaTilesSkeleton } from "@/components/LoadingMedia";
import { Problem } from "@/components/Problem";
import { Shelf } from "@/components/Shelf";
import { errorText } from "@/error-text";
import { storage } from "@/session/device-id";
import { useSessionGate } from "@/session/session-context";

import { LeadSkeleton } from "./Lead";
import { InPreview } from "./RowPreview";

export function useLastHeight(id: string, loading: boolean) {
  const root = useRef<HTMLDivElement>(null);
  const key = `couch.section-height:${id}`;
  const last = storage.getItem(key);
  const isPreview = useContext(InPreview);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The browser's storage keeps a row's height, so that the page doesn't jump next time.
  useEffect(() => {
    if (loading || isPreview || !root.current) return;
    const observer = new ResizeObserver(([entry]) =>
      storage.setItem(key, String(entry?.borderBoxSize[0]?.blockSize ?? 0))
    );
    observer.observe(root.current);
    return () => observer.disconnect();
  }, [loading, key, isPreview]);
  return {
    root,
    lastHeight: last === null || isPreview ? undefined : Number(last),
  };
}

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
  lead?: boolean;
  loading: boolean;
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
        <LeadSkeleton />
      ) : (
        <Shelf title={title} loading>
          <MediaTilesSkeleton shape={shape} />
        </Shelf>
      )}
      {!loading && connected && !isPreview && children && (
        <Problem
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- The tag is the component's own, and all of it is told.
          role="status"
          error={error && `This may be out of date. ${errorText(error)}`}
          onRetry={onRetry}
          className="text-muted-foreground mt-2"
        />
      )}
    </div>
  );
}
