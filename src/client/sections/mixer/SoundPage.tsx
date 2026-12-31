import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type SyntheticEvent,
} from "react";
import { ChevronRight } from "lucide-react";
import { AudioSlider, Button, Slider } from "@avoid.quest/ui";
import { CompressorControls } from "@/components/CompressorControls";
import { DeviceIcon } from "@/components/DeviceIcon";
import { cn } from "@/lib/utils";
import { deviceId } from "@/session/device-id";
import { useHere } from "@/session/here";
import { cantMix, noTone, type Row } from "@/session/where-it-plays";
import { MAX_TONE, type Tone } from "../../../shared/tone";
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
  const { cantRunFx } = useHere(state.player.playbackId);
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
    ? "Couch isn't connected."
    : isPrivate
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
            unavailable ?? (cantMix(state) ? "The browser that plays it can't do this." : undefined)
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
                ? "FX works only while one device plays alone."
                : cantMix(state)
                  ? "The browser that plays it can't run FX."
                  : cantRunFx
                    ? "This browser can't run FX here."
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
                {(!!row.sync?.delay || row.device.tone) && (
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
export function DevicePage({ row, state, connected, run }: { row: Row } & MixerProps) {
  const { device, mine, sync, move } = row;
  return (
    <>
      {sync && (
        <Earlier
          delay={sync.delay}
          disabled={!connected}
          onCommit={(delay) => void run({ type: "output", deviceId: device.id, delay })}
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

// Only a slider's inner control answers a press, so it takes the full height; a finger that moves up or down scrolls.
const settingSlider = "*:min-h-[inherit] *:touch-pan-y touch:min-h-11";

/**
 * A setting counts as its slider is let go. A finger that turns out to scroll, and Escape in the middle of a move, take
 * the move back. The slider then starts anew: it would go on following that finger, and tell where it left.
 */
function useTakeBack(drop: () => void) {
  const [times, setTimes] = useState(0);
  const isMoving = useRef(false);
  const takeBack = (event: SyntheticEvent) => {
    event.stopPropagation();
    isMoving.current = false;
    drop();
    setTimes((now) => now + 1);
  };
  return {
    key: times,
    on: {
      onPointerDownCapture: () => void (isMoving.current = true),
      onPointerUp: () => void (isMoving.current = false),
      onPointerCancel: takeBack,
      onKeyDownCapture: (event: KeyboardEvent) => {
        if (event.key !== "Escape" || !isMoving.current) return;
        event.preventDefault();
        takeBack(event);
      },
    },
  };
}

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
  const back = useTakeBack(() => setDraft(null));
  const value = draft ?? delay;
  return (
    <Setting
      label="Earlier"
      value={`${value} ms`}
      help="For a speaker that sounds late, as over Bluetooth."
    >
      <Slider
        key={back.key}
        {...back.on}
        className={settingSlider}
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

const flat: Tone = { bass: 0, treble: 0 };
const signed = (value: number) => (value > 0 ? `+${value}` : String(value));

/** Sent as it is let go: Core keeps each turn and tells every page, and may load the item once more for the first. */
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
  // Both, since each turn names both: the other one may just have been turned, too.
  const [draft, setDraft] = useState<Tone | null>(null);
  const sent = useRef<Tone | null>(null);
  const back = useTakeBack(() => setDraft(sent.current));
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
              key={back.key}
              {...back.on}
              aria-label={label}
              aria-valuetext={signed(value[band])}
              value={[value[band]]}
              min={-MAX_TONE}
              max={MAX_TONE}
              wheelStep={1}
              rangeOriginValue={0}
              defaultMarkerValue={0}
              // A double-click or a double tap goes back there.
              resetValue={[0]}
              disabled={disabled || !!unavailable}
              // As large as Earlier's, over them.
              className={cn(
                settingSlider,
                "touch-pan-y data-[orientation=horizontal]:px-0 [&_[data-slot=slider-thumb]]:size-3 [&_[data-slot=slider-track]]:h-1!",
              )}
              onValueChange={([next = 0]) => setDraft({ ...value, [band]: Math.round(next) })}
              onValueCommit={([next = 0]) => void turn({ ...value, [band]: Math.round(next) })}
            />
          </Setting>
        );
      })}
      {unavailable && <p className="px-1 pb-1 text-meta text-muted-foreground">{unavailable}</p>}
    </>
  );
}
