import {
  createContext,
  lazy,
  Suspense,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  Ellipsis,
  Monitor,
  MonitorOff,
  SlidersVertical,
  Volume2,
  VolumeOff,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Progress } from "@/components/ui/progress";
import { Sheet, SheetClose, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Toggle } from "@/components/ui/toggle";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { FilterInput } from "@/components/ContentFilters";
import { RangeControl } from "@/components/RangeControl";
import { CompressorControls } from "@/components/CompressorControls";
import { cantCompressHere, cantRunFxHere, onPlayerChange } from "@/session/renderer";
import { LiveParticipation, PlaybackVolume, toolPanel } from "@/components/PlaybackTransport";
import { livePlayback } from "@/session/playback-controls";
import { cn } from "@/lib/utils";
import { Level } from "@/components/Level";
import { sounding } from "@/playback-status";
import { deviceId } from "@/session/device-id";
import { isTvPresentation } from "@/session/presentation";
import { SessionGateContext } from "@/session/gate-context";
import type { ClientSessionState } from "@/session/session";
import {
  arrange,
  chooserFor,
  chooserRequest,
  counts,
  crowded,
  offlineNames,
  orderOf,
  picker,
  reopens,
  rowLevel,
  soleSound,
  soundActions,
  type Control,
  type Filter,
  type Order,
  type Row,
} from "@/session/where-it-plays";
import type { Action } from "../../../shared/protocol";

type Props = {
  state: ClientSessionState;
  connected: boolean;
  run: (action: Action) => Promise<boolean>;
};
type Side = "popover" | "right" | "bottom";
// FX's controls bring kit's openDAW catalog, which a page that never shows them doesn't load.
const FxControls = lazy(() =>
  import("@/components/FxControls").then(({ FxControls }) => ({ default: FxControls })),
);

// A desktop's pointer and width: there the panel hangs from its button, so the bar and the transport stay usable.
const desktopQuery = "(min-width: 960px) and (pointer: fine)";
export const subscribeDesktop = (onChange: () => void) => {
  const media = window.matchMedia(desktopQuery);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
};
export const isDesktop = () => window.matchMedia(desktopQuery).matches;
/** The longest list a Popover holds; past it the same button opens a right-side Sheet. */
const popoverRows = 10;

/**
 * Where it plays: the mixer for one Couch's devices, its own button in the now-playing bar and the player band.
 * The Volume, the counts, then every device's row, the playback's first. The rules are the model's (session/where-it-plays.ts).
 */
export function WhereItPlays(props: Props & { className?: string; label?: string }) {
  // A new playback starts closed, with its own order.
  return <Panel key={props.state.playback} {...props} />;
}

// From the band or the bar its Popover opens above the whole row, clear of the timeline, as their menus do (toolPanel).
function Panel({
  state,
  connected,
  run,
  className,
  label,
}: Props & { className?: string; label?: string }) {
  const button = useRef<HTMLButtonElement>(null);
  const tv = isTvPresentation();
  const desktop = useSyncExternalStore(subscribeDesktop, isDesktop, () => false);
  // Known only once the player has tried.
  const cantCompress = useSyncExternalStore(
    onPlayerChange,
    () => !!state.player.playbackId && cantCompressHere(state.player.playbackId),
    () => false,
  );
  // Radix's controlled open state: a changed defaultOpen would not open a mounted panel. The session remembers the
  // closed request, so the now-playing bar and Now Playing each open it at most once. Core's request opens every
  // window viewing the playback; this window's own request opens only here.
  const gate = useContext(SessionGateContext);
  const [opened, setOpened] = useState(false);
  const requested = chooserFor(
    chooserRequest(state),
    state.playback ?? null,
    gate?.requestedChooser,
  );
  const open = opened || reopens(gate?.dismissedChooser ?? null, requested);
  // Taken as it opens: rows keep their order and the panel its kind until it closes.
  const [view, setView] = useState<{ order: Order; side: Side } | null>(null);
  const [filter, setFilter] = useState<Filter | null>(null);
  const [query, setQuery] = useState("");
  const rows = picker(state, { here: deviceId() }).rows;
  const fresh = () => ({
    order: orderOf(rows),
    side: (tv || !desktop
      ? "bottom"
      : arrange(rows).listed > popoverRows
        ? "right"
        : "popover") as Side,
  });
  if (open && !view) setView(fresh());
  const side = view?.side ?? fresh().side;
  const change = (next: boolean) => {
    setOpened(next);
    if (next) return;
    if (requested) gate?.dismissChooser(requested);
    setView(null);
    setFilter(null);
    setQuery("");
  };
  const trigger = (
    <Button
      ref={button}
      variant="ghost"
      size={label ? "default" : "icon-lg"}
      className={className}
      disabled={!state.playback}
      aria-label="Where it plays"
      title="Where it plays"
    >
      <SlidersVertical aria-hidden="true" />
      {label}
    </Button>
  );
  const body = (close?: ReactNode) => (
    <Mixer
      state={state}
      connected={connected}
      run={run}
      tv={tv}
      cantCompress={cantCompress}
      order={view?.order}
      filter={filter}
      query={query}
      onFilter={setFilter}
      onQuery={setQuery}
      close={close}
    />
  );
  // It opens on the first device on the TV, else on the Volume, never on a control that changes where it plays.
  const focusFirst = (event: Event) => {
    const target = (event.currentTarget as HTMLElement).querySelector<HTMLElement>(
      tv ? "[data-device-row]" : '[aria-label="Volume"] [role="slider"], [data-device-row]',
    );
    if (target) {
      event.preventDefault();
      target.focus({ preventScroll: true });
    }
  };
  if (side === "popover")
    return (
      <Popover open={open} onOpenChange={change}>
        <PopoverTrigger asChild>{trigger}</PopoverTrigger>
        {/* The rows scroll under the first line, so the panel keeps one surface rather than a sticky line painted over it. */}
        {open && (
          <PopoverContent
            {...toolPanel(button.current)}
            aria-label="Where it plays"
            onOpenAutoFocus={focusFirst}
            className="max-h-[min(40rem,calc(var(--radix-popover-content-available-height)-var(--player-top,0px)-1rem))] w-[min(32rem,calc(100vw-2rem))] gap-0 overflow-hidden p-3"
          >
            <SyncScope>{body()}</SyncScope>
          </PopoverContent>
        )}
      </Popover>
    );
  return (
    <Sheet open={open} onOpenChange={change}>
      <SheetTrigger asChild>{trigger}</SheetTrigger>
      <SheetContent
        side={side === "right" ? "right" : "bottom"}
        aria-describedby={undefined}
        onOpenAutoFocus={focusFirst}
        showCloseButton={false}
        className={cn(
          "gap-0 overflow-y-auto px-(--gutter) pb-8",
          side === "right"
            ? "data-[side=right]:w-[min(34rem,100vw)] data-[side=right]:sm:max-w-[34rem]"
            : "max-h-[85dvh] items-center",
        )}
      >
        <SheetTitle className="sr-only">Where it plays</SheetTitle>
        <SyncScope>
          <div className="grid w-full max-w-3xl bg-inherit">
            {body(
              <SheetClose asChild>
                <Button
                  variant="ghost"
                  size="icon-lg"
                  className="-mr-2.5 size-11 shrink-0"
                  aria-label="Close"
                  title="Close"
                >
                  <X aria-hidden="true" />
                </Button>
              </SheetClose>,
            )}
          </div>
        </SyncScope>
      </SheetContent>
    </Sheet>
  );
}

type MixerProps = Props & {
  tv?: boolean;
  cantCompress?: boolean;
  order?: Order;
  filter?: Filter | null;
  query?: string;
  onFilter?: (filter: Filter | null) => void;
  onQuery?: (query: string) => void;
  close?: ReactNode;
};

/**
 * The panel's content, without hooks, so tests walk its controls by label without a DOM: the Volume (or, for a
 * shared source waiting for receivers, "Choose where {title} plays"), In sync where it applies, the counts, then the
 * rows, the playback's devices first and the rest after a hairline, offline ones folded into one line.
 */
function Mixer({
  state,
  connected,
  run,
  tv = false,
  cantCompress = false,
  order,
  filter = null,
  query = "",
  onFilter,
  onQuery,
  close,
}: MixerProps) {
  if (livePlayback(state)) {
    return (
      <div className="grid gap-3">
        <div data-nav-row className="flex items-center gap-2">
          <PlaybackVolume state={state} connected={connected} run={run} />
          {close}
        </div>
        <LiveParticipation state={state} connected={connected} run={run} />
      </div>
    );
  }
  const { choose, inSync, rows } = picker(state, { here: deviceId() });
  // The filter and search apply only while their controls show: a device going offline or a count clearing drops them.
  const summary = counts(rows),
    many = arrange(rows, order).listed > crowded;
  const offered = many && summary.some((item) => item.filter === filter) ? filter : null;
  const { playing, rest, offline } = arrange(rows, order, offered, many ? query : "");
  // One device sounding: the Volume above is its level, so its row doesn't repeat the fader.
  const sole = soleSound(rows);
  const sounds = sounding(state, connected);
  const canCompress =
    !state.outputs?.length ||
    state.outputs.some((output) => {
      const sharing = state.devices?.find((device) => device.id === output.deviceId)?.sharing;
      return (
        output.deviceId === deviceId() ||
        ((!output.picture || sharing?.video) && (!output.sound || sharing?.audio))
      );
    });
  const row = (item: Row) =>
    tv
      ? tvRow({ row: item, connected, run, playing: sounds })
      : deviceRow({ row: item, connected, run, fader: item.device.id !== sole, playing: sounds });
  return (
    <>
      {/* The first line, and with the counts and search, what stays put while a long list scrolls: in a Sheet it sticks
        over the rows on the Sheet's own ground; a Popover scrolls only its rows, under it. */}
      <div className={cn("grid shrink-0 gap-1 pb-2", close && "sticky top-0 z-10 bg-inherit pt-2")}>
        <div data-nav-row className="flex min-h-11 items-center gap-2">
          {choose ? (
            <p className="min-w-0 flex-1 text-base [overflow-wrap:anywhere]">{choose}</p>
          ) : (
            <PlaybackVolume state={state} connected={connected} run={run} className="-ml-2.5" />
          )}
          {/* Close, or the "…" column's room, so the numbers line up. */}
          {close ?? <span aria-hidden="true" className="w-11 shrink-0 max-sm:hidden" />}
        </div>
        {inSync !== undefined && (
          <div data-nav-row className="flex min-h-11 items-center justify-between gap-4">
            <Label htmlFor="where-it-plays-in-sync" className="text-base font-normal">
              In sync
            </Label>
            <Switch
              id="where-it-plays-in-sync"
              checked={inSync}
              disabled={!connected}
              onCheckedChange={(on) => void run({ type: "inSync", inSync: on })}
            />
          </div>
        )}
        {summary.length > 0 &&
          (many ? (
            <ToggleGroup
              data-nav-row
              type="single"
              aria-label="Show"
              spacing={1}
              value={offered ?? ""}
              onValueChange={(next) => onFilter?.(next ? (next as Filter) : null)}
              className="-ml-2 max-w-full flex-wrap"
            >
              {summary.map((item) => (
                <ToggleGroupItem
                  key={item.filter}
                  value={item.filter}
                  className="rounded-none border-b-2 border-transparent px-2 font-normal text-muted-foreground data-[state=on]:border-foreground data-[state=on]:bg-transparent data-[state=on]:text-foreground"
                >
                  {item.label} <span className="tabular-nums">{item.count}</span>
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          ) : (
            <p className="text-sm text-muted-foreground tabular-nums">
              {summary.map((item) => `${item.label} ${item.count}`).join(", ")}
            </p>
          ))}
        {many && (
          <div data-nav-row className="flex pt-1">
            <FilterInput
              label="Find a device"
              placeholder="Find a device"
              value={query}
              onChange={(value) => onQuery?.(value)}
              className="sm:max-w-none"
            />
          </div>
        )}
      </div>
      {/* Room at the sides for the controls that pull back past the text ("…", Move here) and their focus. */}
      <div className="-mx-3 min-h-0 overflow-y-auto overscroll-contain px-3">
        {state.compressor && state.player.playbackId && (
          <CompressorControls
            key={state.playback}
            settings={state.compressor}
            playbackId={state.player.playbackId}
            run={run}
            unavailable={
              !connected
                ? "Reconnect to change the compressor."
                : !canCompress
                  ? "This playback is private."
                  : state.queue.find((entry) => entry.id === state.currentEntryId)?.liveSourceId
                    ? "Unavailable for live sharing."
                    : cantCompress
                      ? "This browser can't compress this stream."
                      : undefined
            }
          />
        )}
        {state.fx && state.player.playbackId && (
          <Suspense fallback={null}>
            <FxControls
              key={state.playback}
              settings={state.fx}
              playbackId={state.player.playbackId}
              run={run}
              unavailable={
                !connected
                  ? "Reconnect to change FX."
                  : !canCompress
                    ? "This playback is private."
                    : state.queue.find((entry) => entry.id === state.currentEntryId)?.liveSourceId
                      ? "Unavailable for live sharing."
                      : (state.playbacks?.find((playback) => playback.id === state.playback)
                            ?.delivery ?? "direct") !== "direct"
                        ? "FX plays only where a device plays this item by itself."
                        : cantCompress || cantRunFxHere(state.player.playbackId)
                          ? "This browser can't run FX on this stream."
                          : undefined
              }
            />
          </Suspense>
        )}
        {playing.length > 0 && (
          <ul aria-label="Playing" className="grid">
            {playing.map(row)}
          </ul>
        )}
        {rest.length > 0 && (
          <ul
            aria-label="Not playing"
            className={cn("grid", playing.length > 0 && "mt-2 border-t pt-2")}
          >
            {rest.map(row)}
          </ul>
        )}
        {offline.length > 0 && (
          <p className="mt-2 border-t pt-3 text-sm text-muted-foreground [overflow-wrap:anywhere]">
            Offline: {offlineNames(offline)}
          </p>
        )}
        {many && !playing.length && !rest.length && !offline.length && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3">
            <p role="status" className="text-sm text-muted-foreground">
              No devices match.
            </p>
            <Button
              variant="ghost"
              size="sm"
              onClick={(event) => {
                onFilter?.(null);
                onQuery?.("");
                event.currentTarget
                  .closest('[data-slot="popover-content"], [data-slot="sheet-content"]')
                  ?.querySelector<HTMLInputElement>('input[aria-label="Find a device"]')
                  ?.focus();
              }}
            >
              Clear filters
            </Button>
          </div>
        )}
      </div>
    </>
  );
}

/** A row's change, with the unmute its sound brings (soundActions), each in turn until Core refuses one. */
const send = async (run: Props["run"], row: Row, action: Action) => {
  for (const next of soundActions(row, action)) if (!(await run(next))) return false;
  return true;
};

/** A device's name, with the level while its sound is in the playback (rowLevel). */
const deviceName = (row: Row, playing: boolean) => {
  const level = rowLevel(row, playing);
  return (
    <span data-output-name className="flex items-baseline gap-2 text-base [overflow-wrap:anywhere]">
      {row.device.name}
      {level && <Level moving={level === "moving"} className="text-xs" />}
    </span>
  );
};
const statusLine = (row: Row) =>
  row.status && (
    <span
      id={`where-it-plays-${row.device.id}`}
      data-output-status
      className={cn(
        "text-sm [overflow-wrap:anywhere]",
        row.failed ? "text-destructive" : "text-muted-foreground",
      )}
    >
      {row.status}
    </span>
  );

/**
 * A device's row, the same at every scale: its name and any exception, its Picture and Sound toggles, its fader and
 * number while its sound is on and another device's sounds too (Move here instead while it isn't in), and "…" while Sync applies. On phones the fader takes a second line.
 * Called rather than rendered, so tests can walk its controls without a DOM.
 */
function deviceRow({
  row,
  connected,
  run,
  fader = true,
  playing = false,
}: {
  row: Row;
  connected: boolean;
  run: Props["run"];
  fader?: boolean;
  playing?: boolean;
}) {
  const { device, output, picture, sound, level, move } = row;
  const toggle = (
    channel: typeof picture,
    label: string,
    on: ReactNode,
    off: ReactNode,
    name: string,
  ) => (
    <Toggle
      aria-label={`${device.name} ${label}`}
      title={channel.reason ?? name}
      pressed={channel.on}
      disabled={!connected || !channel.enabled}
      onPressedChange={() => void send(run, row, channel.action)}
      className="size-11 data-[state=off]:text-muted-foreground data-[state=on]:bg-transparent"
    >
      {channel.on ? on : off}
    </Toggle>
  );
  return (
    <li
      key={device.id}
      data-nav-row
      data-device={device.id}
      className="grid grid-cols-[minmax(0,1fr)_auto_auto_5.5rem] items-center gap-x-1 py-1 sm:grid-cols-[minmax(min(100%,10rem),1fr)_auto_auto_minmax(5rem,11rem)_2.75rem]"
    >
      <span className="grid min-w-0 py-1">
        {deviceName(row, playing)}
        {statusLine(row)}
      </span>
      {toggle(
        picture,
        "picture",
        <Monitor aria-hidden="true" />,
        <MonitorOff aria-hidden="true" />,
        "Picture",
      )}
      {toggle(
        sound,
        "sound",
        <Volume2 aria-hidden="true" />,
        <VolumeOff aria-hidden="true" />,
        "Sound",
      )}
      {output && level.sound && fader && (
        <div
          data-volume
          className="col-span-full row-start-2 flex min-h-11 min-w-0 items-center gap-3 sm:col-span-1 sm:col-start-4 sm:row-start-1"
        >
          <RangeControl
            label={`${device.name} volume`}
            value={level.value}
            max={100}
            disabled={!connected || !level.enabled}
            onCommit={(value) =>
              send(run, row, { type: "output", deviceId: device.id, level: value })
            }
          />
          <span className="w-[3ch] shrink-0 text-right tabular-nums">
            {Math.round(level.value)}
          </span>
        </div>
      )}
      {!output && move && (
        <Button
          variant="ghost"
          aria-label={`Move here: ${device.name}`}
          title={move.reason}
          disabled={!connected || !move.enabled}
          onClick={() => void run({ type: "solo", deviceId: device.id })}
          className="col-start-4 row-start-1 -mr-2.5 justify-self-end sm:mr-0 sm:justify-self-start"
        >
          Move here
        </Button>
      )}
      {row.sync && (
        <Delay
          id={device.id}
          label={`${device.name} sync`}
          delay={row.sync.delay}
          disabled={!connected}
          onCommit={(delay) => void run({ type: "output", deviceId: device.id, delay })}
        />
      )}
      {output && row.sync && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-lg"
              className="col-start-4 row-start-1 -mr-2.5 size-11 justify-self-end sm:col-start-5"
              aria-label={`Options for ${device.name}`}
              title="Options"
              disabled={!connected}
            >
              <Ellipsis aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <Options id={device.id} sync="Sync…" />
        </DropdownMenu>
      )}
    </li>
  );
}

/**
 * On a TV a row is one focus stop: Left and Right move its level by 5 at once (no OK to take the arrows), OK opens
 * its options with Picture and Sound, and Back closes the panel. Called rather than rendered, as deviceRow is.
 */
function tvRow({
  row,
  connected,
  run,
  playing = false,
}: {
  row: Row;
  connected: boolean;
  run: Props["run"];
  playing?: boolean;
}) {
  const { device, picture, sound, level } = row;
  const step = (by: number) => {
    if (connected && level.enabled && level.sound)
      void send(run, row, {
        type: "output",
        deviceId: device.id,
        level: Math.max(0, Math.min(100, level.value + by)),
      });
  };
  return (
    <li key={device.id} data-nav-row data-device={device.id} className="grid">
      <DropdownMenu>
        {/* A horizontal slider outside a Volume, so Left/Right reach it and Up/Down move on (navigation.ts). */}
        <DropdownMenuTrigger asChild disabled={!connected}>
          <div
            data-device-row
            role="slider"
            tabIndex={connected ? 0 : -1}
            aria-disabled={!connected}
            aria-label={device.name}
            aria-describedby={row.status ? `where-it-plays-${device.id}` : undefined}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={level.value}
            aria-valuetext={level.sound ? `${Math.round(level.value)} percent` : "No sound"}
            onKeyDown={(event) => {
              if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                event.preventDefault();
                step(event.key === "ArrowLeft" ? -5 : 5);
              }
            }}
            className="-mx-2.5 grid grid-cols-[minmax(0,1fr)_auto_auto_minmax(0,11rem)_3ch_auto] items-center gap-x-3 px-2.5 py-2 outline-none aria-disabled:opacity-50"
          >
            <span className="grid min-w-0">
              {deviceName(row, playing)}
              {statusLine(row)}
            </span>
            {picture.on ? (
              <Monitor aria-hidden="true" className="size-5" />
            ) : (
              <MonitorOff aria-hidden="true" className="size-5 opacity-50" />
            )}
            {sound.on ? (
              <Volume2 aria-hidden="true" className="size-5" />
            ) : (
              <VolumeOff aria-hidden="true" className="size-5 opacity-50" />
            )}
            {level.sound ? (
              <Progress
                value={level.value}
                aria-hidden="true"
                className="bg-current/20 [&_[data-slot=progress-indicator]]:bg-current"
              />
            ) : (
              <span />
            )}
            <span className="text-right tabular-nums">
              {level.sound ? Math.round(level.value) : ""}
            </span>
            {/* OK opens its options, as a tile's held OK does; the "…" says so without being a stop of its own. */}
            <Ellipsis aria-hidden="true" className="size-5 text-muted-foreground" />
          </div>
        </DropdownMenuTrigger>
        <Options id={device.id} sync={row.sync && "Sync…"}>
          {channelItems({ row, connected, run })}
        </Options>
      </DropdownMenu>
      {row.sync && (
        <Delay
          id={device.id}
          label={`${device.name} sync`}
          delay={row.sync.delay}
          disabled={!connected}
          onCommit={(delay) => void run({ type: "output", deviceId: device.id, delay })}
        />
      )}
    </li>
  );
}

/** A TV row's Picture and Sound, which its OK opens, then Move here when permitted. Its sound is its Sound and fader's. */
function channelItems({
  row,
  connected,
  run,
}: {
  row: Row;
  connected: boolean;
  run: Props["run"];
}) {
  const { device, picture, sound } = row;
  return (
    <>
      <DropdownMenuCheckboxItem
        aria-label={`${device.name} picture`}
        checked={picture.on}
        disabled={!connected || !picture.enabled}
        onCheckedChange={() => void send(run, row, picture.action)}
      >
        Picture
        <Why {...picture} />
      </DropdownMenuCheckboxItem>
      <DropdownMenuCheckboxItem
        aria-label={`${device.name} sound`}
        checked={sound.on}
        disabled={!connected || !sound.enabled}
        onCheckedChange={() => void send(run, row, sound.action)}
      >
        Sound
        <Why {...sound} />
      </DropdownMenuCheckboxItem>
      {row.move && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            aria-label={`Move here: ${device.name}`}
            disabled={!connected || !row.move.enabled}
            onSelect={() => void run({ type: "solo", deviceId: device.id })}
          >
            Move here
            <Why {...row.move} />
          </DropdownMenuItem>
        </>
      )}
    </>
  );
}

// The Sync line a row's "Sync…" revealed. Local to the open panel, so closing it hides the line again.
const RevealedSync = createContext<{ id: string | null; reveal: (id: string | null) => void }>({
  id: null,
  reveal: () => {},
});
function SyncScope({ children }: { children: ReactNode }) {
  const [id, reveal] = useState<string | null>(null);
  return <RevealedSync value={{ id, reveal }}>{children}</RevealedSync>;
}

// A row's options (a TV row's Picture and Sound), then Sync… while Sync applies, which reveals the row's Sync line and moves focus to its slider
// rather than back to what opened the menu. The items stay children, so tests walk them without a DOM.
function Options({ id, sync, children }: { id: string; sync?: string; children?: ReactNode }) {
  const { reveal } = useContext(RevealedSync);
  const picked = useRef(false);
  return (
    <DropdownMenuContent
      align="end"
      onCloseAutoFocus={(event) => {
        if (!picked.current) return;
        picked.current = false;
        event.preventDefault();
        document.querySelector<HTMLElement>(`[data-sync-line="${id}"] [role="slider"]`)?.focus();
      }}
    >
      {children}
      {sync && (
        <>
          {children && <DropdownMenuSeparator />}
          <DropdownMenuItem
            className="pl-8"
            onSelect={() => {
              picked.current = true;
              reveal(id);
            }}
          >
            {sync}
          </DropdownMenuItem>
        </>
      )}
    </DropdownMenuContent>
  );
}

/** A disabled menu item's one-word reason, at its end. */
const Why = ({ reason }: Control) =>
  reason ? <span className="ml-auto pl-6 text-xs">{reason}</span> : null;

// A speaker that sounds late (Bluetooth, a far room) plays this much earlier to line up with the other devices:
// Sendspin's static delay, 0–500 ms, to the picture too where another device shows one. It applies only while the
// device plays in sync, and few people touch it, so a row shows it only while it isn't 0, or once "…" revealed it.
// Its slider is horizontal and outside a Volume, so on the TV Left/Right move it at once, as a row's level.
function Delay({
  id,
  label,
  delay,
  disabled,
  onCommit,
}: {
  id: string;
  label: string;
  delay: number;
  disabled: boolean;
  onCommit: (delay: number) => void;
}) {
  const revealed = useContext(RevealedSync);
  const [draft, setDraft] = useState<number | null>(null);
  useEffect(() => {
    if (disabled) setDraft(null);
  }, [disabled]);
  const value = draft ?? delay;
  // A line taken to 0 while its slider is in use stays until focus leaves it, as a revealed one would.
  const shown = revealed.id === id || draft !== null;
  const hides = shown && !delay;
  // Back or Esc on a revealed slider still at 0 hides it, with focus back on the row's options, rather than closing
  // the panel. Radix listens on the document, so this listens on the window first.
  useEffect(() => {
    if (!hides) return;
    const hide = (event: KeyboardEvent) => {
      const slider =
        event.target instanceof HTMLElement
          ? event.target.closest(`[data-sync-line="${id}"] [role="slider"]`)
          : null;
      if (event.key !== "Escape" || event.defaultPrevented || !slider) return;
      event.preventDefault();
      event.stopPropagation();
      slider.closest("li")?.querySelector<HTMLElement>('[aria-haspopup="menu"]')?.focus();
      revealed.reveal(null);
    };
    window.addEventListener("keydown", hide, true);
    return () => window.removeEventListener("keydown", hide, true);
  }, [hides, id]);
  if (!delay && !shown) return null;
  return (
    <div
      data-sync-line={id}
      className="col-span-full flex min-h-11 min-w-0 items-center gap-3 pb-1"
    >
      <span className="shrink-0 text-sm text-muted-foreground tabular-nums">
        Sync {value} ms earlier
      </span>
      <Slider
        aria-label={label}
        aria-valuetext={`${value} milliseconds earlier`}
        value={[value]}
        min={0}
        max={500}
        step={10}
        disabled={disabled}
        onValueChange={([next]) => setDraft(next!)}
        onValueCommit={([next]) => {
          if (!disabled) onCommit(next!);
        }}
        onBlur={() => setDraft(null)}
      />
    </div>
  );
}
