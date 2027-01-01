import { ChevronLeft } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { cn } from "@/lib/utils";
import { couchApp } from "@/session/native-context";
import { loadLive, prepare } from "@/session/parts";
import { lineStart } from "@/session/play-ways";
import { thisDevice } from "@/session/presentation";
import { useSessionGate } from "@/session/session-context";

import { shareKinds, unavailable, type ShareKind } from "./share";
import { ShareForm } from "./ShareForm";

export function StartShare({ onDone }: { onDone: () => void }) {
  useEffect(() => prepare(loadLive), []);
  const [picked, setPicked] = useState<ShareKind | null>(null);
  const { localHost } = useSessionGate();
  const root = useRef<HTMLDivElement>(null);
  const before = useRef<ShareKind | null>(null);
  useEffect(() => {
    const last = before.current;
    before.current = picked;
    if (last === picked) return;
    root.current
      ?.querySelector<HTMLElement>(
        picked ? "[data-share-back]" : `[data-opens="${last?.id}"]`
      )
      ?.focus({ preventScroll: true });
  }, [picked]);
  const can = {
    display: !!navigator.mediaDevices?.getDisplayMedia,
    systemAudio: couchApp?.systemAudioCapture !== false,
  };
  const reasons = new Set(
    shareKinds.map((kind) => unavailable(kind, can)).filter(Boolean)
  );
  const labelOf = (kind: ShareKind) =>
    kind.capture === "system-audio"
      ? `${lineStart(thisDevice())}'s sound`
      : kind.label;
  return (
    <div
      ref={root}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !picked) return;
        event.preventDefault();
        event.stopPropagation();
        setPicked(null);
      }}
    >
      {picked ? (
        <ShareForm
          kind={picked}
          canShareSound={can.systemAudio}
          head={(action) => (
            <div
              data-share-head
              data-nav-row
              className="flex items-center justify-between"
            >
              <button
                data-share-back
                type="button"
                aria-label={`Back from ${labelOf(picked)}`}
                className="text-body flex min-h-11 cursor-pointer items-center gap-1 rounded-md pr-4 text-left font-semibold"
                onClick={() => setPicked(null)}
              >
                <ChevronLeft aria-hidden="true" className="size-5 shrink-0" />
                {labelOf(picked)}
              </button>
              {action}
            </div>
          )}
          onDone={onDone}
        />
      ) : (
        <>
          <h2
            data-share-head
            className="text-body flex min-h-11 items-center px-1 font-semibold"
          >
            Share
          </h2>
          {shareKinds.map((kind) => (
            <KindRow
              key={kind.id}
              kind={kind}
              label={labelOf(kind)}
              help={(localHost && kind.live) || kind.help}
              reason={unavailable(kind, can)}
              onPick={() => setPicked(kind)}
            />
          ))}
          {[...reasons].map((reason) => (
            <p
              key={reason}
              className="text-meta text-muted-foreground px-1 pt-2"
            >
              {reason}
            </p>
          ))}
        </>
      )}
    </div>
  );
}

function KindRow({
  kind,
  label,
  help,
  reason,
  onPick,
}: {
  kind: ShareKind;
  label: ReactNode;
  help?: string;
  reason?: string;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      data-opens={kind.id}
      disabled={!!reason}
      title={reason}
      className={cn(
        "text-body flex min-h-11 w-full items-center gap-3 rounded-md px-1 text-left disabled:opacity-50",
        !reason && "hover:bg-secondary cursor-pointer"
      )}
      onClick={onPick}
    >
      <kind.icon aria-hidden="true" className="size-5 shrink-0" />
      <span className="grid py-1">
        {label}
        {help && (
          <span className="text-meta text-muted-foreground">{help}</span>
        )}
      </span>
    </button>
  );
}
