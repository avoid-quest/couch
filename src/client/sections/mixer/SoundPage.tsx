import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { Button, Slider } from "@avoid.quest/ui";
import { CompressorControls } from "@/components/CompressorControls";
import { DeviceIcon } from "@/components/DeviceIcon";
import { deviceId } from "@/session/device-id";
import { useHere } from "@/session/here";
import type { Row } from "@/session/where-it-plays";
import { RemoteLink } from "./DeviceRow";
import { pageLine, rowName, type MixerProps } from "./parts";

// FX's controls bring kit's openDAW catalog, which a page that never shows them doesn't load.
const FxControls = lazy(() =>
  import("@/components/FxControls").then(({ FxControls }) => ({ default: FxControls })),
);

/** What is rare: how all of it sounds, then each device's own page. */
export function SoundPage({
  state,
  connected,
  run,
  rows,
  onDevice,
}: MixerProps & { rows: Row[]; onDevice: (id: string) => void }) {
  const { cantCompress, cantRunFx } = useHere(state.player.playbackId);
  const { compressor, fx } = state;
  const { playbackId } = state.player;
  const isShare = !!state.queue.find((entry) => entry.id === state.currentEntryId)?.liveSourceId;
  const playback = state.playbacks?.find((item) => item.id === state.playback);
  // Core changes the sound of a Playback for whoever may control one of its devices.
  const isPrivate =
    !!state.outputs?.length &&
    !state.outputs.some((output) => {
      const sharing = state.devices?.find((device) => device.id === output.deviceId)?.sharing;
      return (
        output.deviceId === deviceId() ||
        ((!output.picture || sharing?.video) && (!output.sound || sharing?.audio))
      );
    });
  const unavailable = !connected
    ? "Reconnect to change it."
    : isPrivate
      ? "This playback is private."
      : isShare
        ? "Unavailable for live sharing."
        : undefined;
  const devices = rows.filter((row) => row.output && row.level.sound);
  return (
    <>
      {compressor && playbackId && (
        <CompressorControls
          key={`compressor-${state.playback}`}
          settings={compressor}
          playbackId={playbackId}
          run={run}
          unavailable={
            unavailable ?? (cantCompress ? "This browser can't do it for this stream." : undefined)
          }
        />
      )}
      {fx && playbackId && (
        <Suspense fallback={null}>
          <FxControls
            key={`fx-${state.playback}`}
            settings={fx}
            playbackId={playbackId}
            run={run}
            unavailable={
              unavailable ??
              (playback && (playback.mode !== "direct" || playback.hostOnly)
                ? "FX plays only where a device plays this item by itself."
                : cantCompress || cantRunFx
                  ? "This browser can't run FX on this stream."
                  : undefined)
            }
          />
        </Suspense>
      )}
      {devices.length > 0 && (
        <ul aria-label="Devices" className="mt-1 grid border-t pt-2">
          {devices.map((row) => (
            <li key={row.device.id}>
              <Button
                variant="ghost"
                data-opens={row.device.id}
                className={pageLine}
                onClick={() => onDevice(row.device.id)}
              >
                <DeviceIcon device={row.device} className="size-5 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{rowName(row)}</span>
                {!!row.sync?.delay && (
                  <span className="text-meta text-muted-foreground">Changed</span>
                )}
                <ChevronRight aria-hidden="true" className="size-4.5 text-muted-foreground" />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** One device's own page, whether it plays or not: a line for each setting, and all of it moved there. */
export function DevicePage({
  row,
  connected,
  run,
}: { row: Row } & Pick<MixerProps, "connected" | "run">) {
  const { device, sync, move } = row;
  return (
    <>
      {sync && (
        <Earlier
          delay={sync.delay}
          disabled={!connected}
          onCommit={(delay) => void run({ type: "output", deviceId: device.id, delay })}
        />
      )}
      {!move && <p className="px-1 py-2 text-body text-muted-foreground">It plays only here.</p>}
      <div data-nav-row className="flex flex-wrap items-center gap-2 pt-1">
        {move && (
          <Button
            variant="secondary"
            disabled={!connected || !move.enabled}
            title={move.reason}
            onClick={() => void run({ type: "solo", deviceId: device.id })}
          >
            Move to this device
          </Button>
        )}
        <RemoteLink device={device} />
        {move?.reason && <p className="text-meta text-muted-foreground">{move.reason}</p>}
      </div>
    </>
  );
}

const Setting = ({
  label,
  value,
  help,
  children,
}: {
  label: string;
  value: string;
  help?: string;
  children: ReactNode;
}) => (
  <div data-nav-row className="grid gap-x-3 px-1">
    <div className="grid min-h-11 grid-cols-[4rem_minmax(0,1fr)_4rem] items-center gap-3 text-body">
      <span>{label}</span>
      {children}
      <span className="text-right text-meta text-muted-foreground tabular-nums">{value}</span>
    </div>
    {help && <p className="text-meta text-muted-foreground">{help}</p>}
  </div>
);

// A speaker that sounds late plays this much earlier to line up with the others: Sendspin's static delay, to the
// picture too where another device shows one. It applies only while the device plays in sync.
function Earlier({
  delay,
  disabled,
  onCommit,
}: {
  delay: number;
  disabled: boolean;
  onCommit: (delay: number) => void;
}) {
  const [draft, setDraft] = useState<number | null>(null);
  useEffect(() => setDraft(null), [delay, disabled]);
  const value = draft ?? delay;
  return (
    <Setting
      label="Earlier"
      value={`${value} ms`}
      help="For a speaker that sounds late, as over Bluetooth."
    >
      <Slider
        aria-label="Earlier"
        aria-valuetext={`${value} milliseconds earlier`}
        value={value}
        min={0}
        max={500}
        step={10}
        disabled={disabled}
        onValueChange={setDraft}
        onValueCommitted={onCommit}
        onBlur={() => setDraft(null)}
      />
    </Setting>
  );
}
