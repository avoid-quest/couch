import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { ScreenShare } from "lucide-react";
import { Button } from "@avoid.quest/ui";
import { errorText, useSessionGate } from "@/session/session-context";
import { dismiss, stillSharing } from "@/toasts";
import { viewersOf } from "./share";
import { useShowShare } from "./show-share";

// Both come after the page around them, which they would only hold up.
const ShareDialog = lazy(() =>
  import("./ShareDialog").then(({ ShareDialog }) => ({ default: ShareDialog })),
);
const SharingCapsule = lazy(() =>
  import("./SharingCapsule").then(({ SharingCapsule }) => ({ default: SharingCapsule })),
);

/**
 * The header's Share (docs/live-inputs.md): a button that opens the Share dialog on a device that can capture, and,
 * while this device shares, a separate row showing what goes out, who watches, and Stop sharing. Both stay this
 * device's own: another device's Remote never reaches them on a TV. Settings can hide the button (a TV does by
 * default), never the capsule.
 */
export function ShareControl() {
  const { state, localLiveSourceId, liveSharing, tvPresentation } = useSessionGate();
  const source = state?.liveSources?.find((item) => item.id === localLiveSourceId);
  const sharing = source ? liveSharing.current() : null;
  const viewers = source ? viewersOf(state, source.id) : [];
  const stop = useStop();
  const { shown } = useShowShare();
  // The capture keeps running once nobody watches: one toast, each time the last viewer leaves, gone once a viewer
  // returns or the share ends; its Stop stops only the share it spoke of.
  const watched = useRef(false);
  useEffect(() => {
    if (viewers.length) {
      watched.current = true;
      dismiss("sharing");
    } else if (watched.current && sharing) {
      watched.current = false;
      const id = sharing.source.id;
      stillSharing(
        sharing.source.name,
        () => {
          if (liveSharing.current()?.source.id === id) void stop.run();
        },
        sharing.source.intent === "live",
      );
    }
    if (!sharing) {
      watched.current = false;
      dismiss("sharing");
    }
  }, [viewers.length, sharing?.source.id]);
  return (
    <>
      <div className="app-header-share-entry size-11">
        {!sharing && shown && !!navigator.mediaDevices?.getUserMedia && (
          <ShareButton className="size-11 px-0" tv={tvPresentation}>
            <ScreenShare aria-hidden="true" />
          </ShareButton>
        )}
      </div>
      {sharing && (
        <div className="app-header-sharing min-w-0">
          <Suspense fallback={null}>
            <SharingCapsule sharing={sharing} viewers={viewers} stop={stop} tv={tvPresentation} />
          </Suspense>
        </div>
      )}
    </>
  );
}

/** A button that opens the Share dialog: the header's, or Settings' while the header hides it. */
export function ShareButton({
  className,
  tv,
  children,
}: {
  className?: string;
  tv: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Button
        ref={opener}
        data-tv-local-only
        variant="secondary"
        className={className}
        aria-label="Share screen or sound"
        title="Share screen or sound"
        onClick={() => setOpen(true)}
      >
        {children}
      </Button>
      <Suspense fallback={null}>
        <ShareDialog open={open} onOpenChange={setOpen} tv={tv} openerRef={opener} />
      </Suspense>
    </>
  );
}

function useStop() {
  const { endLive, setError } = useSessionGate();
  const [pending, setPending] = useState(false);
  const run = async () => {
    if (pending) return;
    setPending(true);
    try {
      await endLive();
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setPending(false);
    }
  };
  return { pending, run };
}
