import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft } from "lucide-react";
import { cn } from "@/lib/utils";
import { lineStart } from "@/session/play-ways";
import { couchApp } from "@/session/native-context";
import { loadLive, prepare } from "@/session/parts";
import { thisDevice } from "@/session/presentation";
import { useSessionGate } from "@/session/session-context";
import { ShareForm } from "./ShareForm";
import { shareKinds, unavailable, type ShareKind } from "./share";

/** What to share, then which one and where it plays. What this device can't do keeps its place, and says why. */
export function StartShare({ onDone }: { onDone: () => void }) {
  // The browser's picker must open within the click on Start sharing, so what opens it is there by then.
  useEffect(() => prepare(loadLive), []);
  const [picked, setPicked] = useState<ShareKind | null>(null);
  const { localHost } = useSessionGate();
  const root = useRef<HTMLDivElement>(null);
  const before = useRef<ShareKind | null>(null);
  // A step starts on what leads back; back from one, the focus is on what opened it.
  useEffect(() => {
    const last = before.current;
    before.current = picked;
    if (last === picked) return;
    root.current
      ?.querySelector<HTMLElement>(picked ? "[data-share-back]" : `[data-opens="${last?.id}"]`)
      ?.focus({ preventScroll: true });
  }, [picked]);
  const can = {
    display: !!navigator.mediaDevices?.getDisplayMedia,
    systemAudio: couchApp?.systemAudioCapture !== false,
  };
  const reasons = new Set(shareKinds.map((kind) => unavailable(kind, can)).filter(Boolean));
  const labelOf = (kind: ShareKind) =>
    kind.capture === "system-audio" ? `${lineStart(thisDevice())}'s sound` : kind.label;
  return (
    <div
      ref={root}
      // Back leaves a step first, as in the mixer.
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
            <div data-share-head data-nav-row className="flex items-center justify-between">
              <button
                data-share-back
                type="button"
                aria-label={`Back from ${labelOf(picked)}`}
                className="flex min-h-11 cursor-pointer items-center gap-1 rounded-md pr-4 text-left text-body font-semibold"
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
          <h2 data-share-head className="flex min-h-11 items-center px-1 text-body font-semibold">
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
            <p key={reason} className="px-1 pt-2 text-meta text-muted-foreground">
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
        "flex min-h-11 w-full items-center gap-3 rounded-md px-1 text-left text-body disabled:opacity-50",
        !reason && "cursor-pointer hover:bg-secondary",
      )}
      onClick={onPick}
    >
      <kind.icon aria-hidden="true" className="size-5 shrink-0" />
      <span className="grid py-1">
        {label}
        {help && <span className="text-meta text-muted-foreground">{help}</span>}
      </span>
    </button>
  );
}
