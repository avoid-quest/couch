import { AudioSlider, Button } from "@avoid.quest/ui";
import { ChevronRight } from "lucide-react";
import { lazy, Suspense, useRef, useState, type ReactNode } from "react";

import { CompressorControls } from "@/components/CompressorControls";
import { DeviceIcon } from "@/components/DeviceIcon";
import { deviceId } from "@/session/device-id";
import { useHere } from "@/session/here";
import { cantMix, noTone, type Row } from "@/session/where-it-plays";
import { useStateFor } from "@/state-for";

import { MAX_TONE, type Tone } from "../../../shared/tone";
import { RemoteLink } from "./DeviceRow";
import { PageLine } from "./PageLine";
import { rowName, type MixerProps } from "./parts";

const FxControls = lazy(() =>
  import("@/components/FxControls").then(({ FxControls: loaded }) => ({
    default: loaded,
  }))
);

const isPrivatePlayback = (state: MixerProps["state"]) =>
  !!state.outputs?.length &&
  !state.outputs.some((output) => {
    const sharing = state.devices?.find(
      (device) => device.id === output.deviceId
    )?.sharing;
    return (
      output.deviceId === deviceId() ||
      ((!output.picture || sharing?.video) && (!output.sound || sharing?.audio))
    );
  });

const fxUnavailable = (
  unavailable: string | undefined,
  state: MixerProps["state"],
  cantRunFx: boolean
) => {
  if (unavailable) return unavailable;
  const playback = state.playbacks?.find((item) => item.id === state.playback);
  if (playback && (playback.mode !== "direct" || playback.hostOnly))
    return "FX works only while one device plays alone.";
  if (cantMix(state)) return "The browser that plays it can't run FX.";
  return cantRunFx ? "This browser can't run FX here." : undefined;
};

export function SoundPage({
  state,
  connected,
  run,
  rows,
  onDevice,
}: MixerProps & { rows: Row[]; onDevice: (id: string) => void }) {
  const { cantRunFx } = useHere(state.player.playbackId);
  const { compressor, fx } = state;
  const { playbackId } = state.player;
  const isShare = !!state.queue.find(
    (entry) => entry.id === state.currentEntryId
  )?.liveSourceId;
  const unavailable = !connected
    ? "Couch isn't connected."
    : isPrivatePlayback(state)
      ? "Others can't change what plays there."
      : isShare
        ? "This doesn't work with what a device shares."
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
            unavailable ??
            (cantMix(state)
              ? "The browser that plays it can't do this."
              : undefined)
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
            unavailable={fxUnavailable(unavailable, state, cantRunFx)}
          />
        </Suspense>
      )}
      {devices.length > 0 && (
        <ul aria-label="Devices" className="mt-1 grid border-t pt-2">
          {devices.map((row) => (
            <li key={row.device.id}>
              <PageLine
                data-opens={row.device.id}
                onClick={() => onDevice(row.device.id)}
              >
                <DeviceIcon
                  device={row.device}
                  className="text-muted-foreground size-5"
                />
                <span className="min-w-0 flex-1 truncate">{rowName(row)}</span>
                {(!!row.sync?.delay || row.device.tone) && (
                  <span className="text-meta text-muted-foreground">
                    Changed
                  </span>
                )}
                <ChevronRight
                  aria-hidden="true"
                  className="text-muted-foreground size-4.5"
                />
              </PageLine>
            </li>
          ))}
        </ul>
      )}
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
    {/* oxlint-disable-next-line shadcn/no-arbitrary-values -- The sliders start and end under each other. */}
    <div className="text-body grid min-h-11 grid-cols-[4rem_minmax(0,1fr)_4rem] items-center gap-3">
      <span>{label}</span>
      {children}
      <span className="text-meta text-muted-foreground text-right tabular-nums">
        {value}
      </span>
    </div>
    {help && <p className="text-meta text-muted-foreground">{help}</p>}
  </div>
);

const settingSlider =
  // oxlint-disable-next-line shadcn/no-restyle -- The slider ends where its column does; kit keeps room for a larger thumb.
  "touch:min-h-11 data-[orientation=horizontal]:px-0";

function Earlier({
  delay,
  disabled,
  onCommit,
}: {
  delay: number;
  disabled: boolean;
  onCommit: (delay: number) => void;
}) {
  const [draft, setDraft] = useStateFor<number | null>(
    `${delay} ${disabled}`,
    () => null
  );
  const value = draft ?? delay;
  return (
    <Setting
      label="Earlier"
      value={`${value} ms`}
      help="For a speaker that sounds late, as over Bluetooth."
    >
      <AudioSlider
        className={settingSlider}
        aria-label="Earlier"
        aria-valuetext={`${value} milliseconds earlier`}
        value={[value]}
        min={0}
        max={500}
        step={10}
        wheelStep={10}
        disabled={disabled}
        onValueChange={([next = 0]) => setDraft(next)}
        onValueCommit={([next = 0]) => onCommit(next)}
        onValueCancel={() => setDraft(null)}
        onBlur={() => setDraft(null)}
      />
    </Setting>
  );
}

const flat: Tone = { bass: 0, treble: 0 };
const signed = (value: number) => (value > 0 ? `+${value}` : String(value));

function BassAndTreble({
  tone = flat,
  unavailable,
  disabled,
  onTurn,
}: {
  tone?: Tone;
  unavailable?: string;
  disabled: boolean;
  onTurn: (tone: Tone) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState<Tone | null>(null);
  const sent = useRef<Tone | null>(null);
  const value = draft ?? tone;
  const turn = async (next: Tone) => {
    setDraft((sent.current = next));
    await onTurn(next);
    if (sent.current === next) sent.current = null;
    setDraft((now) => (now === next ? null : now));
  };
  return (
    <>
      {(["bass", "treble"] as const).map((band) => {
        const label = band === "bass" ? "Bass" : "Treble";
        return (
          <Setting key={band} label={label} value={signed(value[band])}>
            <AudioSlider
              aria-label={label}
              aria-valuetext={signed(value[band])}
              value={[value[band]]}
              min={-MAX_TONE}
              max={MAX_TONE}
              wheelStep={1}
              rangeOriginValue={0}
              defaultMarkerValue={0}
              resetValue={[0]}
              disabled={disabled || !!unavailable}
              className={settingSlider}
              onValueCancel={() => setDraft(sent.current)}
              onValueChange={([next = 0]) =>
                setDraft({ ...value, [band]: Math.round(next) })
              }
              onValueCommit={([next = 0]) =>
                void turn({ ...value, [band]: Math.round(next) })
              }
            />
          </Setting>
        );
      })}
      {unavailable && (
        <p className="text-meta text-muted-foreground px-1 pb-1">
          {unavailable}
        </p>
      )}
    </>
  );
}

export function DevicePage({
  row,
  state,
  connected,
  run,
}: { row: Row } & MixerProps) {
  const { device, mine, sync, move } = row;
  return (
    <>
      {sync && (
        <Earlier
          delay={sync.delay}
          disabled={!connected}
          onCommit={(delay) =>
            void run({ type: "output", deviceId: device.id, delay })
          }
        />
      )}
      {(mine || device.sharing?.audio) && (
        <BassAndTreble
          tone={device.tone}
          unavailable={noTone(state, device.id)}
          disabled={!connected}
          onTurn={(tone) => run({ type: "tone", deviceId: device.id, ...tone })}
        />
      )}
      {!move && (
        <p className="text-body text-muted-foreground px-1 py-2">
          It plays only here.
        </p>
      )}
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
        {move?.reason && (
          <p className="text-meta text-muted-foreground">{move.reason}</p>
        )}
      </div>
    </>
  );
}
