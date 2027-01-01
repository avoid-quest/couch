import { Button, Switch } from "@avoid.quest/ui";
import { Link } from "@tanstack/react-router";
import { Square } from "lucide-react";
import { useEffect, useId, useState } from "react";

import { DeviceName } from "@/components/DeviceName";
import { metaLine } from "@/media-caption";
import { DeviceList } from "@/sections/mixer/DeviceList";
import { InSync } from "@/sections/mixer/DeviceRow";
import { nameOf, rowName } from "@/sections/mixer/parts";
import { deviceId } from "@/session/device-id";
import type { LiveRoute } from "@/session/live-route";
import { useSessionGate } from "@/session/session-context";
import type { Row } from "@/session/where-it-plays";
import { formatClock } from "@/time-format";
import { failed } from "@/toasts";

import { Quality } from "./Fold";
import { LivePanel } from "./LivePanel";
import { Mute } from "./Mute";
import { Preview } from "./Preview";
import { shareRows, shareTitle, switchActions, viewerLine } from "./share";
import type { Sharing } from "./ShareControl";

export function RunningShare({
  shared,
  onClose,
}: {
  shared: Sharing;
  onClose: () => void;
}) {
  return (
    <div className="grid gap-3">
      {shared.sharing.source.intent === "live" ? (
        <LivePanel shared={shared} />
      ) : (
        <SharedNow shared={shared} onClose={onClose} />
      )}
      <Button
        variant="secondary"
        className="w-full"
        disabled={shared.isStopping}
        onClick={shared.stop}
      >
        <Square aria-hidden="true" className="fill-current" />
        {shared.isStopping ? "Stopping…" : "Stop sharing"}
      </Button>
    </div>
  );
}

function useRoutes(isDirect: boolean) {
  const { liveSharing } = useSessionGate();
  const [routes, setRoutes] = useState<Record<string, LiveRoute>>({});
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- A timer asks the connection how the picture reaches each device.
  useEffect(() => {
    if (!isDirect) return;
    let isOpen = true;
    const read = () =>
      void liveSharing.routes().then((found) => {
        if (isOpen) setRoutes(found);
      });
    read();
    const timer = setInterval(read, 2_000);
    return () => {
      isOpen = false;
      clearInterval(timer);
    };
  }, [liveSharing, isDirect]);
  return routes;
}

function SharedNow({
  shared,
  onClose,
}: {
  shared: Sharing;
  onClose: () => void;
}) {
  const { state, connected, liveSharing, run } = useSessionGate();
  const [, refresh] = useState(0);
  const refreshed = () => refresh((count) => count + 1);
  const { viewers } = shared;
  const sharing = liveSharing.current() ?? shared.sharing;
  const { source } = sharing;
  const routes = useRoutes(source.audioDelivery !== "pcm");
  const { rows, inSync, main, playbacks } = shareRows(
    state,
    source,
    deviceId()
  );
  const turn = async (row: Row) => {
    const actions = switchActions(row, playbacks.get(row.device.id), source);
    for (const action of actions) if (!(await run(action))) return;
  };
  const wasRelayed = viewers.some((viewer) => viewer.state === "relayed");
  const cantChange = (reason: unknown) =>
    failed("Couldn't change the picture", reason);
  return (
    <>
      {source.video && (
        <Preview sharing={sharing} className="w-full rounded-md" />
      )}
      <div className="grid px-1">
        <h2 data-share-head className="text-body font-semibold">
          {shareTitle(sharing)}
        </h2>
        <p className="text-meta text-muted-foreground">
          {metaLine(
            source.video && source.audio && "With sound",
            `${source.video && source.audio ? "since" : "Since"} ${formatClock(sharing.since)}`
          )}
        </p>
      </div>
      {rows.length ? (
        <div>
          <DeviceList rows={rows}>
            {(row) => {
              const viewer = viewers.find(
                (item) => item.device.id === row.device.id
              );
              return (
                <Receiver
                  row={row}
                  line={
                    viewer &&
                    viewerLine(viewer, routes[viewer.device.id], source)
                  }
                  connected={connected}
                  onSwitch={() => void turn(row)}
                />
              );
            }}
          </DeviceList>
        </div>
      ) : (
        <p className="text-body text-muted-foreground px-1">
          No other device is here to play it.
        </p>
      )}
      <div className="grid border-t pt-1">
        {inSync !== undefined && (
          <InSync
            inSync={inSync}
            connected={connected}
            run={(action) =>
              run(
                action.type === "inSync"
                  ? { ...action, playbackId: main?.id }
                  : action
              )
            }
          />
        )}
        {source.kind === "microphone" && <Mute onChange={refreshed} />}
        {source.kind === "screen" && (
          <Quality
            quality={sharing.quality}
            frameRate={sharing.frameRate}
            onQuality={(quality) =>
              void liveSharing.setQuality(quality).then(refreshed, cantChange)
            }
            onFrameRate={(rate) =>
              void liveSharing.setFrameRate(rate).then(refreshed, cantChange)
            }
          />
        )}
        {wasRelayed && (
          <p className="text-meta text-muted-foreground px-1 py-1">
            {sharing.relay ? (
              "A device playing through Couch couldn&apos;t connect directly, even through the relay."
            ) : (
              <>
                A device playing through Couch couldn&apos;t connect directly. A
                relay can fix that, in{" "}
                <Link
                  to="/settings/couch/network"
                  className="text-foreground underline underline-offset-4"
                  onClick={onClose}
                >
                  Network
                </Link>
                .
              </>
            )}
          </p>
        )}
      </div>
    </>
  );
}

function Receiver({
  row,
  line,
  connected,
  onSwitch,
}: {
  row: Row;
  line?: string;
  connected: boolean;
  onSwitch: () => void;
}) {
  const id = useId();
  const status = line || row.status;
  return (
    <label
      htmlFor={id}
      data-nav-row
      className="text-body flex min-h-11 cursor-pointer items-center gap-3 px-1"
    >
      <DeviceName {...nameOf(row)} status={status} statusId={`${id}-status`} />
      <Switch
        id={id}
        aria-label={`Play on ${rowName(row)}`}
        aria-describedby={status ? `${id}-status` : undefined}
        checked={row.plays.on}
        disabled={!connected || !row.plays.enabled}
        onCheckedChange={onSwitch}
      />
    </label>
  );
}
