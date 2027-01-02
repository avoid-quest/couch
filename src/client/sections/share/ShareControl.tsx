import { Button, useIsDesktop } from "@avoid.quest/ui";
import { useMutation } from "@tanstack/react-query";
import { MonitorUp } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  useEffectEvent,
} from "react";

import { Pane } from "@/components/Pane";
import { loadShare, usePart } from "@/session/parts";
import { useSessionGate } from "@/session/session-context";
import { dismiss, failed, stillSharing } from "@/toasts";

import { viewersOf } from "./share";
import { useShowShare } from "./show-share";

function useSharing() {
  const { state, localLiveSourceId, liveSharing, endLive } = useSessionGate();
  const { mutate, isPending: isStopping } = useMutation({
    mutationFn: endLive,
    onError: (reason) => failed("Couldn't stop sharing", reason),
  });
  const source = state?.liveSources?.find(
    (item) => item.id === localLiveSourceId
  );
  const sharing = source ? liveSharing.current() : null;
  if (!source || !sharing) return null;
  const stop = () => {
    if (!isStopping) mutate();
  };
  return { sharing, viewers: viewersOf(state, source.id), stop, isStopping };
}
export type Sharing = NonNullable<ReturnType<typeof useSharing>>;

function useStillSharing(shared: Sharing | null) {
  const { liveSharing } = useSessionGate();
  const wasReceived = useRef(false);
  const count = shared?.viewers.length ?? 0;
  const id = shared?.sharing.source.id;
  const tell = useEffectEvent((receivers: number, sourceId?: string) => {
    if (shared && !receivers && wasReceived.current)
      stillSharing(() => {
        if (liveSharing.current()?.source.id === sourceId) shared.stop();
      }, shared.sharing.source.intent === "live");
    else dismiss("sharing");
    wasReceived.current = receivers > 0;
  });
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Core says that the last device stopped receiving what this one shares.
  useEffect(() => tell(count, id), [count, id]);
}

export const mayShare = () => !!navigator.mediaDevices?.getUserMedia;

const useIsInHeader = () => {
  const { tvPresentation } = useSessionGate();
  return useIsDesktop() || tvPresentation;
};

function Pill(props: {
  shared: Sharing;
  isWide?: boolean;
  className?: string;
}) {
  const [share, askForShare] = usePart(loadShare);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The part that shows a share loads once something is shared.
  useEffect(() => askForShare(), [askForShare]);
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
