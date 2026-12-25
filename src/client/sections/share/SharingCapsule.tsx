import { useEffect, useState, useSyncExternalStore } from "react";
import { Link } from "@tanstack/react-router";
import { SlidersVertical, Square, Users, X } from "lucide-react";
import { Level } from "@/components/Level";
import {
  Button,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Sheet,
  SheetClose,
  SheetContent,
  SheetTitle,
  SheetTrigger,
  Switch,
} from "@avoid.quest/ui";
import { cn } from "@/lib/utils";
import type { LiveSharing } from "@/session/live";
import type { LiveRoute } from "@/session/live-route";
import { errorText, useSessionGate } from "@/session/session-context";
import { isDesktop, subscribeDesktop } from "@/sections/shell/Outputs";
import { LiveListeners, LiveSettings } from "./LiveOperator";
import { shareKindOf, viewerLine, type Viewer } from "./share";
import { PictureSelects } from "./ShareDialog";
import { liveTitle } from "../../../shared/live-input";
import { LiveClock } from "@/components/LiveClock";
import { LiveMetadataEditor } from "./LiveMetadata";
import { formatClock } from "@/time-format";

/** A silent picture of what goes out, from the capture the page already holds; a sound's kind where there is none. */
function Preview({ sharing, className }: { sharing: LiveSharing; className?: string }) {
  const kind = shareKindOf(
    sharing.source.kind === "airplay" ? "screen" : sharing.source.kind,
    sharing.surface,
    sharing.source.intent,
  );
  if (!sharing.stream.getVideoTracks().length)
    return (
      <span
        className={cn(
          "grid aspect-square place-items-center rounded-full bg-foreground text-background",
          className,
        )}
      >
        <kind.icon aria-hidden="true" className="size-1/2" />
      </span>
    );
  return (
    <video
      muted
      autoPlay
      playsInline
      aria-hidden="true"
      ref={(video) => {
        if (video && video.srcObject !== sharing.stream) video.srcObject = sharing.stream;
      }}
      className={cn("aspect-video rounded-sm bg-muted object-contain", className)}
    />
  );
}

/** What goes out while this device shares, who watches, and Stop sharing. */
export function SharingCapsule({
  sharing,
  viewers,
  stop,
  tv,
}: {
  sharing: LiveSharing;
  viewers: Viewer[];
  stop: { pending: boolean; run: () => Promise<void> };
  tv: boolean;
}) {
  const [open, setOpen] = useState(false);
  const desktop = useSyncExternalStore(subscribeDesktop, isDesktop, () => false);
  const label = `Sharing ${liveTitle(sharing.source)}`;
  const trigger = (
    <button
      type="button"
      aria-label={`${label}, show sharing controls`}
      title={label}
      className="flex min-w-0 items-center gap-2.5 rounded-full py-1 pr-3 pl-1 text-sm text-foreground/80 outline-none hover:text-foreground aria-expanded:text-foreground"
    >
      <Preview sharing={sharing} className="h-7 shrink-0" />
      <span role="status" aria-label={label} className="min-w-0 max-w-80 truncate">
        {liveTitle(sharing.source)}
      </span>
      {/* An empty audience reads 0 here too, not only in its toast. */}
      <span
        className="flex shrink-0 items-center gap-1 text-meta text-muted-foreground tabular-nums"
        aria-label={`${viewers.length} ${sharing.source.intent === "live" ? "listening" : "watching"}`}
      >
        <Users aria-hidden="true" className="size-3.5" />
        {viewers.length}
      </span>
    </button>
  );
  const panel = <SharingPanel sharing={sharing} viewers={viewers} onClose={() => setOpen(false)} />;
  // Toasts' floating surface, without the bar's filter: the bar's glass is a page's one backdrop filter (design.md, Glass).
  return (
    <div
      data-live-sharing
      data-tv-local-only
      className="flex w-fit min-w-0 max-w-full items-center gap-1 rounded-full bg-bar p-0.5 shadow-(--float-shadow)"
    >
      {desktop && !tv ? (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger render={trigger} />
          <PopoverContent
            data-tv-local-only
            collisionPadding={16}
            aria-label="Sharing"
            className="w-[min(26rem,calc(100vw-2rem))] gap-0 p-4"
          >
            {panel}
          </PopoverContent>
        </Popover>
      ) : (
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetTrigger render={trigger} />
          <SheetContent
            data-tv-local-only
            side="bottom"
            showCloseButton={false}
            className="items-center bg-background px-(--gutter) pt-4 pb-8"
          >
            <SheetTitle className="sr-only">Sharing</SheetTitle>
            <div className="grid w-full max-w-xl">
              <div className="flex justify-end">
                <SheetClose
                  render={<Button variant="ghost" size="icon-lg" className="-mr-2.5" />}
                  aria-label="Close"
                  title="Close"
                >
                  <X aria-hidden="true" />
                </SheetClose>
              </div>
              {panel}
            </div>
          </SheetContent>
        </Sheet>
      )}
      <Button
        variant="secondary"
        size="sm"
        aria-label={stop.pending ? "Stopping…" : "Stop sharing"}
        title="Stop sharing"
        disabled={stop.pending}
        onClick={() => void stop.run()}
      >
        <Square aria-hidden="true" />
        {stop.pending ? "Stopping…" : "Stop"}
      </Button>
    </div>
  );
}

/**
 * Who watches, how each gets it, the picture's quality or the microphone's mute, then Where it plays; Stop sharing stays
 * on the capsule.
 * Core's scheduled delivery names sync status; WebRTC names its selected candidate route.
 */
function SharingPanel({
  sharing: shown,
  viewers,
  onClose,
}: {
  sharing: LiveSharing;
  viewers: Viewer[];
  onClose: () => void;
}) {
  const { state, connected, liveSharing, openWhereItPlays, setError } = useSessionGate();
  // Read again on each render: quality and mute change the capture, not the session's state.
  const sharing = liveSharing.current() ?? shown;
  const [routes, setRoutes] = useState<Record<string, LiveRoute>>({});
  const [, refresh] = useState(0);
  useEffect(() => {
    if (sharing.source.audioDelivery === "pcm") return;
    let live = true;
    const read = () =>
      void liveSharing.routes().then((next) => {
        if (live) setRoutes(next);
      });
    read();
    const timer = setInterval(read, 2_000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [liveSharing, sharing.source.audioDelivery]);
  const kind = shareKindOf(
    sharing.source.kind === "airplay" ? "screen" : sharing.source.kind,
    sharing.surface,
    sharing.source.intent,
  );
  const what =
    kind.pictures && sharing.source.audio
      ? `${kind.label}, with this computer's sound`
      : kind.label;
  const since = formatClock(sharing.since);
  const viewing =
    state?.playbacks?.find((playback) => playback.id === state.playback)?.liveSourceId ===
    sharing.source.id;
  const relayed = viewers.some((viewer) => viewer.state === "relayed");
  return (
    <div className="grid gap-4">
      <div className="flex items-center gap-3">
        <Preview
          sharing={sharing}
          className={sharing.stream.getVideoTracks().length ? "w-36 shrink-0" : "size-12 shrink-0"}
        />
        <div className="grid min-w-0 gap-0.5">
          <p className="text-title font-medium break-words">{liveTitle(sharing.source)}</p>
          {/* The name already ends in a screen's kind ("Studio Mac · Screen"): say it again only to add to it. */}
          {sharing.source.intent !== "live" && !sharing.source.name.endsWith(` · ${what}`) && (
            <p className="text-meta text-muted-foreground">{what}</p>
          )}
          <p className="text-meta text-muted-foreground">
            {sharing.source.intent === "live" ? (
              <LiveClock startedAt={sharing.source.startedAt} />
            ) : (
              `Since ${since}`
            )}
          </p>
          {/* The Capture buffer control shows the request; the device's own size appears only when it differs. */}
          {sharing.source.intent === "live" && sharing.captureFormat && (
            <p className="text-meta text-muted-foreground">
              Capture: {sharing.captureFormat.sampleRate / 1000} kHz,{" "}
              {sharing.captureFormat.channels === 1
                ? "Mono"
                : `${sharing.captureFormat.channels} channels`}
              {sharing.captureFormat.native &&
              sharing.captureFormat.native.reportedFrames !==
                sharing.captureFormat.native.requestedFrames
                ? `, device buffer ${sharing.captureFormat.native.reportedFrames} frames`
                : ""}
            </p>
          )}
        </div>
      </div>
      {sharing.source.intent === "live" && (
        <LiveMetadataEditor key={sharing.source.id} source={sharing.source} />
      )}
      {/* Live audio's host sees each listener as Core measures it, and sets the stream below. */}
      {sharing.source.intent === "live" ? (
        <LiveListeners viewers={viewers} />
      ) : (
        <ul aria-label="Watching" className="grid">
          {viewers.map((viewer) => (
            <li key={viewer.device.id} className="flex items-center gap-3 border-t py-2.5">
              <div className="grid min-w-0 flex-1 gap-0.5">
                <span className="text-body break-words">{viewer.device.name}</span>
                <span
                  className={cn(
                    "text-meta",
                    viewer.error ? "text-destructive" : "text-muted-foreground",
                  )}
                >
                  {viewerLine(viewer, routes[viewer.device.id])}
                </span>
              </div>
              {viewer.sound && (
                <Level
                  moving={
                    viewer.playing &&
                    viewer.state !== "joining" &&
                    viewer.state !== "stalled" &&
                    !viewer.error &&
                    viewer.device.online &&
                    !viewer.device.muted &&
                    viewer.device.volume > 0
                  }
                  className="text-muted-foreground"
                />
              )}
            </li>
          ))}
          {!viewers.length && (
            <li className="border-t py-2.5 text-meta text-muted-foreground">
              Not playing anywhere yet.
            </li>
          )}
        </ul>
      )}
      {sharing.source.kind === "screen" && (
        <div className="flex items-center justify-between gap-4 border-t pt-3">
          <label className="text-body">Picture</label>
          <PictureSelects
            quality={sharing.quality}
            frameRate={sharing.frameRate}
            onQuality={(quality) =>
              void liveSharing.setQuality(quality).then(
                () => refresh((count) => count + 1),
                (reason) => setError(errorText(reason)),
              )
            }
            onFrameRate={(rate) =>
              void liveSharing.setFrameRate(rate).then(
                () => refresh((count) => count + 1),
                (reason) => setError(errorText(reason)),
              )
            }
          />
        </div>
      )}
      {sharing.source.kind === "microphone" && (
        <div className="flex items-center justify-between gap-4 border-t pt-3">
          <label htmlFor="live-mute" className="text-body">
            Mute audio input
          </label>
          <Switch
            size="sm"
            id="live-mute"
            checked={sharing.muted}
            disabled={!connected}
            onCheckedChange={(muted) => {
              liveSharing.setMuted(muted);
              refresh((count) => count + 1);
            }}
          />
        </div>
      )}
      {sharing.source.intent === "live" && (
        <LiveSettings sharing={sharing} onCaptureChange={() => refresh((count) => count + 1)} />
      )}
      {relayed && (
        <p className="text-meta text-muted-foreground">
          {sharing.relay ? (
            "A device playing through Couch couldn't connect directly, even through the relay."
          ) : (
            <>
              A device playing through Couch couldn't connect directly. A relay can fix that, in{" "}
              <Link
                to="/settings/couch/devices"
                className="text-foreground underline underline-offset-4"
                onClick={onClose}
              >
                Devices &amp; network
              </Link>
              .
            </>
          )}
        </p>
      )}
      {viewing && sharing.source.intent !== "live" && (
        <Button
          variant="ghost"
          className="-ml-2.5 justify-self-start"
          onClick={() => {
            onClose();
            openWhereItPlays();
          }}
        >
          <SlidersVertical aria-hidden="true" />
          Where it plays
        </Button>
      )}
    </div>
  );
}
