import { Button, useIsDesktop } from "@avoid.quest/ui";
import { MonitorUp } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";

import { Pane } from "@/components/Pane";
import { loadShare, usePart } from "@/session/parts";
import { useSessionGate } from "@/session/session-context";
import { dismiss, failed, stillSharing } from "@/toasts";

import { viewersOf } from "./share";
import { useShowShare } from "./show-share";

function useSharing() {
  const { state, localLiveSourceId, liveSharing, endLive } = useSessionGate();
  const [isStopping, setIsStopping] = useState(false);
  const source = state?.liveSources?.find(
    (item) => item.id === localLiveSourceId
  );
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

function useStillSharing(shared: Sharing | null) {
  const { liveSharing } = useSessionGate();
  const wasReceived = useRef(false);
  const count = shared?.viewers.length ?? 0;
  const id = shared?.sharing.source.id;
  useEffect(() => {
    if (shared && !count && wasReceived.current)
      stillSharing(() => {
        if (liveSharing.current()?.source.id === id) void shared.stop();
      }, shared.sharing.source.intent === "live");
    else dismiss("sharing");
    wasReceived.current = count > 0;
  }, [count, id]);
}

export const mayShare = () => !!navigator.mediaDevices?.getUserMedia;

const useIsInHeader = () => {
  const { tvPresentation } = useSessionGate();
  return useIsDesktop() || tvPresentation;
};

export function ShareControl() {
  const shared = useSharing();
  const isInHeader = useIsInHeader();
  const { shown } = useShowShare();
  useStillSharing(shared);
  if (shared)
    return isInHeader ? (
      <Pill
        shared={shared}
        className="@max-[70rem]/header:[&_[data-share-title]]:sr-only"
      />
    ) : null;
  if (!shown || !mayShare()) return null;
  return (
    <ShareButton size="icon" className="touch:hidden tv:inline-flex -mr-3">
      <MonitorUp aria-hidden="true" />
    </ShareButton>
  );
}

export function SharingLine({ className }: { className?: string }) {
  const shared = useSharing();
  const isInHeader = useIsInHeader();
  return shared && !isInHeader ? (
    <div className={className}>
      <Pill shared={shared} isWide />
    </div>
  ) : null;
}

export function SharingInPlayer() {
  const shared = useSharing();
  return (
    shared && (
      <Pill shared={shared} className="max-sm:[&_[data-share-title]]:sr-only" />
    )
  );
}

function Pill(props: {
  shared: Sharing;
  isWide?: boolean;
  className?: string;
}) {
  const [share, askForShare] = usePart(loadShare);
  useEffect(askForShare, []);
  return share ? <share.SharingPill {...props} /> : null;
}

export function ShareButton({
  className,
  variant = "ghost",
  size,
  children,
}: {
  className?: string;
  size?: ComponentProps<typeof Button>["size"];
  variant?: ComponentProps<typeof Button>["variant"];
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [share, askForShare] = usePart(loadShare);
  return (
    <Pane
      data-tv-local-only
      title="Share screen or sound"
      head="own"
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) askForShare();
      }}
      trigger={
        <Button
          data-tv-local-only
          variant={variant}
          size={size}
          className={className}
          aria-label="Share screen or sound"
          title="Share screen or sound"
        >
          {children}
        </Button>
      }
    >
      {open && share && <share.StartShare onDone={() => setOpen(false)} />}
    </Pane>
  );
}
