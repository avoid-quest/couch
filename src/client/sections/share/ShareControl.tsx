import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { Button } from "@avoid.quest/ui";
import { loadShare, usePart } from "@/session/parts";
import { useSessionGate } from "@/session/session-context";
import { dismiss, failed, stillSharing } from "@/toasts";
import { useDesktop } from "@/useDesktop";
import { SharePanel } from "./SharePanel";
import { shareTitle, viewersOf } from "./share";
import { useShowShare } from "./show-share";

/** What this device shares, who receives it, and Stop sharing; null while it shares nothing. */
function useSharing() {
  const { state, localLiveSourceId, liveSharing, endLive } = useSessionGate();
  const [isStopping, setIsStopping] = useState(false);
  const source = state?.liveSources?.find((item) => item.id === localLiveSourceId);
  const sharing = source ? liveSharing.current() : null;
  if (!source || !sharing) return null;
  const stop = async () => {
    if (isStopping) return;
    setIsStopping(true);
    try {
      await endLive();
    } catch (reason) {
      failed("Couldn't stop sharing", reason);
    } finally {
      setIsStopping(false);
    }
  };
  return { sharing, viewers: viewersOf(state, source.id), stop, isStopping };
}
export type Sharing = NonNullable<ReturnType<typeof useSharing>>;

/** The capture runs on once nobody receives it: one line, each time the last one leaves, gone once one is back or it ends. */
function useStillSharing(shared: Sharing | null) {
  const { liveSharing } = useSessionGate();
  const wasReceived = useRef(false);
  const count = shared?.viewers.length ?? 0;
  const id = shared?.sharing.source.id;
  useEffect(() => {
    if (shared && !count && wasReceived.current)
      stillSharing(
        shareTitle(shared.sharing),
        // It stops only the share it spoke of.
        () => {
          if (liveSharing.current()?.source.id === id) void shared.stop();
        },
        shared.sharing.source.intent === "live",
      );
    else dismiss("sharing");
    wasReceived.current = count > 0;
  }, [count, id]);
}

/** Whether this browser can take a picture or a sound to share. */
export const mayShare = () => !!navigator.mediaDevices?.getUserMedia;

/** On a phone what this device shares is a line above the bar; elsewhere it stands in the header. */
const useIsInHeader = () => {
  const { tvPresentation } = useSessionGate();
  return useDesktop() || tvPresentation;
};

/**
 * The header's Share (docs/live-inputs.md): a button on a device that can capture, and while it shares, what goes out,
 * who receives it, and Stop. Both stay this device's own: another device's Remote never reaches them on a TV. Settings
 * can hide the button (a TV does by default), never what goes out.
 */
export function ShareControl() {
  const { tvPresentation } = useSessionGate();
  const shared = useSharing();
  const isInHeader = useIsInHeader();
  const { shown } = useShowShare();
  useStillSharing(shared);
  if (shared)
    return isInHeader ? (
      <Pill shared={shared} className="@max-[70rem]/header:[&_[data-share-title]]:sr-only" />
    ) : null;
  if (!shown || !mayShare()) return null;
  return (
    <ShareButton tv={tvPresentation} className="text-foreground touch:hidden tv:inline-flex">
      Share
    </ShareButton>
  );
}

/** The same above the bar, on a phone. */
export function SharingLine({ className }: { className?: string }) {
  const shared = useSharing();
  const isInHeader = useIsInHeader();
  return shared && !isInHeader ? (
    <div className={className}>
      <Pill shared={shared} isWide />
    </div>
  ) : null;
}

/** The same in the player, which has neither of them; on a phone its top row has no room for the name. */
export function SharingInPlayer() {
  const shared = useSharing();
  return shared && <Pill shared={shared} className="max-sm:[&_[data-share-title]]:sr-only" />;
}

function Pill(props: { shared: Sharing; isWide?: boolean; className?: string }) {
  const { tvPresentation } = useSessionGate();
  const [share, askForShare] = usePart(loadShare);
  useEffect(askForShare, []);
  return share ? <share.SharingPill {...props} tv={tvPresentation} /> : null;
}

/** Share: the header's, or Settings' while the header hides it. */
export function ShareButton({
  className,
  tv,
  variant = "ghost",
  children,
}: {
  className?: string;
  variant?: ComponentProps<typeof Button>["variant"];
  tv: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [share, askForShare] = usePart(loadShare);
  return (
    <SharePanel
      label="Share screen or sound"
      tv={tv}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) askForShare();
      }}
      trigger={
        <Button
          data-tv-local-only
          variant={variant}
          className={className}
          aria-label="Share screen or sound"
          title="Share screen or sound"
        >
          {children}
        </Button>
      }
    >
      {open && share && <share.StartShare onDone={() => setOpen(false)} />}
    </SharePanel>
  );
}
