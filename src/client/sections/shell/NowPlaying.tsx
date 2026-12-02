import { livePlayback, playbackControls } from "@/session/playback-controls";
import { LiveClock } from "@/components/LiveClock";
import { MediaContext, mediaSubtitle } from "@/components/MediaContext";
import { sourceLabel } from "@/source-label";
import type { ClientSessionState } from "@/session/session";
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  AudioLines,
  ChevronDown,
  ScreenShare,
  Settings,
  MonitorSpeaker,
  Volume2,
  X,
} from "lucide-react";
import { useRouter } from "@tanstack/react-router";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHandle, SheetTitle } from "@/components/ui/sheet";
import { PlaybackMenu, playbackMenuViews } from "@/components/PlaybackSettings";
import { PlaybackTransport, playbackCapabilities } from "@/components/PlaybackTransport";
import { MediaArtwork, useArtRatio } from "@/components/MediaArtwork";
import { useArtworkPicture } from "@/components/AmbientLight";
import { isAudioOnly } from "@/sections/now/player-presentation";
import { useStationShow } from "@/sections/home/on-air";
import { PlayingMenu } from "@/sections/now/PlayingMenu";
import { viewersOf } from "@/sections/share/share";
import { showsPicture } from "@/session/device-id";
import { renderInto } from "@/session/renderer";
import { cn } from "@/lib/utils";
import { useChooseRequest } from "@/components/choose-view";
import { PlayerTone, useShell } from "./shell-context";
import { returnLostFocus } from "./lost-focus";
import type { PlayerSide } from "./player-side";
import { PlaybackStrip, stripPlaybacks, UpNext, whereWords } from "./NowPlayingParts";
import { hasUpcoming } from "@/sections/now/QueuePanel";
import { Deck, DeskPanel, sharedFrom } from "./Deck";
import { useWhereOpen, WhereList } from "./Desk";
import { StationNotes } from "./StationNotes";
import type { Action, QueueEntry } from "../../../shared/protocol";
import { isRadio } from "../../../shared/radio";

/** Now playing's three sizes: the side player (desktop, TV), its capsule once minimised, and the phone's dock. */
export type PlayerSize = "side" | "mini" | "dock";

type Props = {
  state: ClientSessionState;
  connected: boolean;
  run: (action: Action) => Promise<boolean>;
  size: PlayerSize;
  /** The edge the side player and the capsule stand at (Player side). */
  side: PlayerSide;
  /** The full player. */
  onOpen: () => void;
  /** Minimise to the capsule, or show the side player again: this window's own choice. */
  onSize: (size: "side" | "mini") => void;
};

/**
 * Now playing as a place (docs/design.md): while something plays it stands at one side of every screen on desktops and
 * the TV, a plane of the player's tone the window's height: its tools, the picture, its title and Up next, and at its
 * foot the desk (where it plays, Volume, the timeline, the transport). Minimised, the desk
 * is a capsule in that side's bottom corner; a phone keeps it as a dock above its tabs, and its sheet is the whole desk.
 */
export function NowPlaying({ state, connected, run, size, side, onOpen, onSize }: Props) {
  const router = useRouter();
  // React focus events include this player's portalled popovers and sheets.
  const focusWithin = useRef(false);
  // Stop removes the focused player; the full player hides it as it opens.
  useLayoutEffect(
    () => () => {
      if (focusWithin.current) returnLostFocus(router);
    },
    [router],
  );
  const programme = useStationShow();
  const [open, setOpen] = useWhereOpen(state);
  const [sheet, setSheet] = useState(false);
  // The capsule's raised desk folds with Escape wherever the focus is on the page (its toggle moves as it rises), before
  // Escape goes Back (navigation.ts), unless something over it (a menu, a dialog) has the focus and the key.
  useEffect(() => {
    if (size !== "mini" || !open) return;
    const fold = (event: KeyboardEvent) => {
      const focus = document.activeElement;
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (focus && focus !== document.body && !focus.closest("[data-now-playing]")) return;
      event.preventDefault();
      setOpen(false);
    };
    window.addEventListener("keydown", fold, true);
    return () => window.removeEventListener("keydown", fold, true);
  }, [size, open, setOpen]);
  const dock = useRef<HTMLButtonElement>(null);
  // Choose where it plays takes the side player's column while it is open.
  const choosing = !!useChooseRequest();
  const current = state.queue.find((entry) => entry.id === state.currentEntryId);
  const thumbnail = programme?.artworkUrl || current?.thumbnail;
  if (!current) return null;
  const title = programme?.title || current.title;
  const live = livePlayback(state);
  // Minimise and the capsule swap places; the one that appears takes the focus the other had.
  const resize = (next: "side" | "mini") => {
    focusWithin.current = false;
    onSize(next);
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>("[data-now-playing] [data-player-size]")?.focus(),
    );
  };
  const shell = {
    "data-now-playing": "",
    "data-size": size,
    "aria-label": "Now playing",
    onFocusCapture: () => {
      focusWithin.current = true;
    },
    onBlurCapture: () => {
      focusWithin.current = false;
    },
    // Escape folds the desk's list before anything else closes; a key that folds away hands the focus to its handle.
    onKeyDown: (event: React.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || !open) return;
      event.preventDefault();
      setOpen(false);
      const from = event.target as HTMLElement;
      requestAnimationFrame(() => {
        if (!from.isConnected || document.activeElement === document.body)
          document.querySelector<HTMLElement>("[data-now-playing] [data-desk-handle]")?.focus();
      });
    },
  };
  const parts = { state, connected, run, title, thumbnail, entry: current };
  const desk = (bar?: ReactNode, className?: string) => (
    <DeskPanel className={cn("desk-foot px-0 pt-0 pb-3", className)}>
      {live ? (
        <ListenersLine state={state} />
      ) : (
        <WhereList state={state} connected={connected} run={run} open={open} onOpen={setOpen} />
      )}
      <Deck state={state} connected={connected} run={run} bar={bar} />
    </DeskPanel>
  );

  if (size === "side")
    return (
      <aside
        {...shell}
        className={cn(
          "now-playing side-player fixed inset-y-0 z-30 flex w-(--side-player-width) flex-col bg-tone px-6",
          side === "left" ? "left-0" : "right-0",
          choosing && "invisible",
        )}
      >
        <SideColumn {...parts} side={side} open={open} onOpen={onOpen} resize={resize}>
          {/* The desk's rows are ruled on the plane, the first under a hairline. */}
          {desk(undefined, "border-t")}
        </SideColumn>
      </aside>
    );

  // Where it comes from and where it plays, under the capsule's and the dock's title: "Sygma Radio, on this device".
  const from = programme
    ? current.title
    : isRadio(current) || current.liveSourceId
      ? undefined
      : sourceLabel(current.source);
  const where = whereWords(state);
  const placed = !live && !!state.outputs?.length;
  const playing = stripPlaybacks(state).length;
  const line = `${from && placed ? `${from}, on ${where.replace(/^This device/, "this device")}` : where}${size === "mini" && playing > 1 ? `, ${playing} playing` : ""}`;
  // The capsule's and the dock's identity: the picture, the title and where it plays, one button.
  const identity = (action: string, onClick: () => void, attributes: object) => (
    <button
      type="button"
      {...attributes}
      aria-label={`${action}: ${title}`}
      title={title}
      onClick={onClick}
      className="@container flex h-11 min-w-0 flex-1 items-center gap-3 rounded-md pr-2.5 pl-1 text-left outline-none hover:bg-(--fill) touch:h-12"
    >
      {/* With larger text the picture (only decoration here) narrows before the title gives up its words, and steps
        aside where even a square would leave the title a few letters. */}
      <Picture
        {...parts}
        small
        className="h-9 min-w-9 shrink-0 rounded-sm touch:h-10 touch:min-w-10 @max-[12rem]:shrink-[100] @max-[9rem]:hidden"
      />
      <span className="grid min-w-[min(7rem,50%)]">
        <span className="truncate text-body font-medium">{title}</span>
        <span className="truncate text-meta text-muted-foreground">
          {connected ? line : "Reconnecting…"}
        </span>
      </span>
    </button>
  );

  if (size === "mini") {
    const bar = (
      <div data-nav-row className="flex h-11 min-w-0 items-center gap-0.5">
        {identity("Show player", () => resize("side"), { "data-player-size": "" })}
        <PlaybackTransport state={state} connected={connected} run={run} quiet />
        {!live && (
          <Button
            variant="ghost"
            size="icon-lg"
            aria-label="Where it plays"
            title="Where it plays"
            aria-pressed={open}
            data-where-toggle
            onClick={(event) => {
              // The capsule's bar moves into the raised desk and back: a key's focus follows its toggle.
              const keys = event.currentTarget.matches(":focus-visible");
              setOpen(!open);
              if (keys)
                requestAnimationFrame(() =>
                  document
                    .querySelector<HTMLElement>("[data-now-playing] [data-where-toggle]")
                    ?.focus(),
                );
            }}
            className="aria-pressed:bg-(--fill-2)"
          >
            <MonitorSpeaker aria-hidden="true" />
          </Button>
        )}
      </div>
    );
    return (
      <aside
        {...shell}
        className={cn(
          "now-playing relative mb-6 h-14 w-[min(26rem,calc(100vw-3rem))]",
          side === "left" ? "ml-6" : "mr-6 ml-auto",
        )}
      >
        {/* Where it plays rises from the capsule, over the page, and folds back into it. */}
        {open ? (
          <div className="absolute inset-x-0 bottom-0 flex max-h-[calc(100dvh-var(--top-bar,0px)-2.25rem)] flex-col rounded-lg bg-tone shadow-float">
            {desk(bar, "px-4 pb-1.5")}
          </div>
        ) : (
          <DeskPanel className="rounded-lg bg-tone p-1.5 shadow-float">{bar}</DeskPanel>
        )}
      </aside>
    );
  }

  // The dock: what plays and where, which opens the full player; Play/Pause; then Where it plays, or a Live listener's
  // own volume, which raises the desk as a sheet (with Next and Stop at its foot).
  return (
    <aside
      {...shell}
      className="now-playing desk relative flex h-15 items-center gap-0.5 bg-tone pr-1.5 pl-3"
    >
      {identity("Open player", () => onOpen(), { "data-player-last": "" })}
      {live ? (
        <PlaybackTransport state={state} connected={connected} run={run} quiet />
      ) : (
        <PlaybackTransport
          state={state}
          connected={connected}
          run={run}
          quiet
          next={false}
          stop={false}
        />
      )}
      {(!live || playbackControls(state).leave) && (
        <Button
          ref={dock}
          variant="ghost"
          size="icon-lg"
          aria-label={live ? "Your volume" : "Where it plays"}
          title={live ? "Your volume" : "Where it plays"}
          onClick={() => setSheet(true)}
        >
          {live ? <Volume2 aria-hidden="true" /> : <MonitorSpeaker aria-hidden="true" />}
        </Button>
      )}
      <WhereSheet
        state={state}
        connected={connected}
        run={run}
        open={sheet}
        onOpenChange={setSheet}
        onOpen={onOpen}
        // It closes back onto the dock's control that raised it.
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          dock.current?.focus();
        }}
      />
    </aside>
  );
}

/**
 * Where it plays on a phone, from the dock and from the full player alike: the whole desk as a Sheet on the player's
 * tone (portals read it from PlayerTone), its handle, what plays with its "…" and Close at its top, the devices in one
 * scroll, and Volume and the transport at its foot. A Live listener's is their own volume.
 */
export function WhereSheet({
  state,
  connected,
  run,
  open,
  onOpenChange,
  onOpen,
  onCloseAutoFocus,
  children,
}: {
  state: ClientSessionState;
  connected: boolean;
  run: (action: Action) => Promise<boolean>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** What plays, pressed: the full player. */
  onOpen: () => void;
  onCloseAutoFocus?: (event: Event) => void;
  /** Its trigger, where the Sheet owns it. */
  children?: ReactNode;
}) {
  const programme = useStationShow();
  const tone = useContext(PlayerTone);
  const entry = state.queue.find((item) => item.id === state.currentEntryId);
  const live = livePlayback(state);
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      {children}
      {entry && (
        <SheetContent
          side="bottom"
          aria-describedby={undefined}
          showCloseButton={false}
          onCloseAutoFocus={onCloseAutoFocus}
          style={tone}
          // One scroll for the whole desk, so a short phone shows every device; the handle and Close stay at its top,
          // Volume and the transport at its foot.
          className="now-playing max-h-[calc(100dvh-2.75rem)] gap-0 overflow-y-auto overscroll-contain border-t-0 bg-tone px-4 pt-0 pb-0 [scrollbar-width:none]"
        >
          <WhereSheetBody
            state={state}
            connected={connected}
            run={run}
            entry={entry}
            title={programme?.title || entry.title}
            thumbnail={programme?.artworkUrl || entry.thumbnail}
            live={live}
            close={() => onOpenChange(false)}
            onOpen={onOpen}
          />
        </SheetContent>
      )}
    </Sheet>
  );
}

function WhereSheetBody({
  live,
  close,
  onOpen,
  ...parts
}: Parts & { live: boolean; close: () => void; onOpen: () => void }) {
  const { state, connected, run } = parts;
  return (
    <>
      <div className="sticky top-0 z-10 -mx-4 bg-tone px-4 pt-2 pb-1">
        <SheetHandle />
        <SheetTitle className="sr-only">{live ? "Your volume" : "Where it plays"}</SheetTitle>
        <Tools {...parts} close={close} className="mb-0" />
      </div>
      <Beside {...parts} onOpen={onOpen} />
      <div className="mt-2 flex shrink-0 flex-col">
        {live ? (
          <ListenersLine state={state} />
        ) : (
          <WhereList state={state} connected={connected} run={run} open fixed onOpen={() => {}} />
        )}
        {/* The rows fade as they pass under it, as the desk's own scroll does; past the last row only the gap is under
          the fade. */}
        <div className="sticky bottom-0 -mx-4 mt-6 bg-tone px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] before:pointer-events-none before:absolute before:inset-x-0 before:bottom-full before:h-6 before:bg-linear-to-t before:from-tone before:to-transparent">
          <Deck state={state} connected={connected} run={run} />
        </div>
      </div>
    </>
  );
}

type Parts = {
  state: ClientSessionState;
  connected: boolean;
  run: (action: Action) => Promise<boolean>;
  title: string;
  thumbnail?: string;
  entry: QueueEntry;
};

/**
 * The side player's column, on its tone. The tools keep the top and the desk the foot; between them the picture, its
 * title and Up next (or a station's notes), what is spare over the desk. When the devices or Up next would be squeezed, the picture steps beside its
 * title; opening the list sets it there and hides Up next, so the list takes the room.
 */
function SideColumn({
  side,
  open,
  onOpen,
  resize,
  children,
  ...parts
}: Parts & {
  side: PlayerSide;
  open: boolean;
  onOpen: () => void;
  resize: (size: "side" | "mini") => void;
  children: ReactNode;
}) {
  const { state, entry } = parts;
  const column = useRef<HTMLDivElement>(null);
  // The picture's shape, once read: whether it stands whole depends on it, so the whole picture is measured at it.
  const [ratio, setRatio] = useState(0);
  const shape = { ratio, onRatio: setRatio };
  const small = useCrowded(column, `${state.playback}:${open}:${entry.id}:${ratio}`);
  return (
    <div
      ref={column}
      // Room at either side for a focused picture's ring, which stands off it.
      className="-mx-1.5 flex min-h-0 flex-1 flex-col overflow-hidden px-1.5 [container-type:inline-size]"
    >
      <Tools
        {...parts}
        minimise={() => resize("mini")}
        className={side === "left" ? "window-controls-inset" : undefined}
      />
      {/* The open list takes the column: the picture steps beside its title. */}
      {small || open ? (
        <Beside {...parts} {...shape} onOpen={onOpen} />
      ) : (
        <Whole {...parts} {...shape} onOpen={onOpen} />
      )}
      {/* Up next or the notes keep their least room, so the picture steps beside its title before they are cut. */}
      <div hidden={open} className="contents">
        <Middle {...parts} />
      </div>
      {/* What plays hangs from the tools; any spare room stands in one place, over the desk's hairline. */}
      <span className="min-h-2 flex-1" />
      {children}
    </div>
  );
}

/**
 * Whether the column is crowded: its content overflows, the playing devices' rows scroll (they take the picture's
 * room before any of them is cut), or the open list shows fewer than four devices whole. Measured from the whole
 * picture again whenever what it shows (`key`) or the window's size changes, and when the list's content shrinks (Find
 * narrowing it), so the picture stands whole again where it fits.
 */
export function useCrowded(column: React.RefObject<HTMLDivElement | null>, key: string) {
  const [small, setSmall] = useState(false);
  const [size, setSize] = useState(windowSize);
  const [measured, setMeasured] = useState(`${key}:${size}`);
  if (measured !== `${key}:${size}`) {
    setMeasured(`${key}:${size}`);
    setSmall(false);
  }
  const crowded = useCallback(() => {
    const element = column.current;
    const rows = element?.querySelector<HTMLElement>("[data-where-list]");
    return (
      !!element && (element.scrollHeight > element.clientHeight + 1 || (!!rows && squeezed(rows)))
    );
  }, [column]);
  useLayoutEffect(() => {
    if (!small && crowded()) setSmall(true);
  });
  // The list changes on its own (Find, a row's details): crowded as it grows, measured whole again as it shrinks.
  useLayoutEffect(() => {
    const rows = column.current?.querySelector<HTMLElement>("[data-where-list]");
    if (!rows) return;
    let tall = rows.scrollHeight;
    const changed = () => {
      if (small && rows.scrollHeight < tall - 1) setSmall(false);
      else if (!small && crowded()) setSmall(true);
      tall = rows.scrollHeight;
    };
    const observer = new MutationObserver(changed);
    observer.observe(rows, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [column, crowded, small, measured]);
  useEffect(() => {
    const resize = () => setSize(windowSize());
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  // The desk settles on its own (a device joins, a row's state goes): measured whole again as it gets shorter.
  useEffect(() => {
    const desk = column.current?.querySelector<HTMLElement>(".desk");
    if (!desk) return;
    let tall = desk.offsetHeight;
    const observer = new ResizeObserver(() => {
      if (desk.offsetHeight < tall - 1) setSize(`${windowSize()}:${desk.offsetHeight}`);
      tall = desk.offsetHeight;
    });
    observer.observe(desk);
    return () => observer.disconnect();
  }, [column]);
  return small;
}
const windowSize = () => `${window.innerWidth}x${window.innerHeight}`;

/** The rows scroll: folded, at all; open, before four of its devices (or all, where fewer) show whole. */
function squeezed(rows: HTMLElement) {
  if (rows.scrollHeight <= rows.clientHeight + 2) return false;
  if (rows.dataset.whereList !== "whole") return true;
  const devices = [...rows.querySelectorAll("li[data-device]")];
  const bottom = rows.getBoundingClientRect().bottom + 1;
  const whole = devices.filter((device) => device.getBoundingClientRect().bottom <= bottom);
  return whole.length < Math.min(4, devices.length);
}

/** The top line: every Playback's picture, then the item's "…", the gear, Minimise or Close. */
function Tools({
  state,
  connected,
  run,
  minimise,
  close,
  className,
}: Parts & {
  minimise?: () => void;
  close?: () => void;
  className?: string;
}) {
  const live = livePlayback(state) && !!playbackControls(state).leave;
  return (
    <div
      data-nav-row
      className={cn("drag-region -mx-2 flex h-14 shrink-0 items-center gap-0.5", className)}
    >
      <PlaybackStrip state={state} />
      <span className="flex-1" />
      {!live && (
        <>
          <PlayingMenu
            state={state}
            connected={connected}
            run={run}
            back="[data-now-playing] [data-playing-menu]"
          />
          <PlaybackGear state={state} connected={connected} run={run} />
        </>
      )}
      {minimise && (
        <Button
          data-player-size
          variant="ghost"
          size="icon-lg"
          aria-label="Minimise player"
          title="Minimise player"
          onClick={minimise}
        >
          <ChevronDown aria-hidden="true" />
        </Button>
      )}
      {close && (
        <Button variant="ghost" size="icon-lg" aria-label="Close" title="Close" onClick={close}>
          <X aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}

/**
 * What plays, its context (its source, creator and collection, or its station) and what the source adds, under the
 * title. Why it can't play is its device's row's to say, once.
 */
function Context({ state, entry }: Parts) {
  const programme = useStationShow();
  const subtitle = !isRadio(entry) && mediaSubtitle(entry);
  return (
    <>
      <p className="mt-0.5 flex min-w-0 flex-wrap gap-x-2.5 text-body text-muted-foreground [&_a]:min-h-0">
        <MediaContext
          source={isRadio(entry) || entry.liveSourceId ? undefined : sourceLabel(entry.source)}
          creator={entry.creator}
          collection={entry.collection}
          radio={
            isRadio(entry) && programme && entry.source.startsWith("radio:")
              ? { id: entry.source.slice(6), title: entry.title }
              : undefined
          }
        />
        {livePlayback(state) && (
          <span className="text-subtle-foreground">
            Live audio{sharedFrom(state, entry) ? ` from ${sharedFrom(state, entry)}` : ""}
          </span>
        )}
      </p>
      {subtitle && <p className="mt-1 line-clamp-2 text-meta text-subtle-foreground">{subtitle}</p>}
    </>
  );
}

type Shape = { ratio?: number; onRatio?: (ratio: number) => void };
type Opens = Shape & { onOpen: () => void };

/**
 * The picture whole, the column's width, with its title under it. Both open the full player (the
 * picture is the one stop for keys), so the column has one press; the links under the title go to where it belongs.
 */
function Whole({ onOpen, ratio, onRatio, ...parts }: Parts & Opens) {
  const { title, state, entry, thumbnail } = parts;
  // Its shape as the picture will stand: a video's 16:9, else the artwork's, no taller than it is wide.
  const shape = showsVideo(state, entry)
    ? 16 / 9
    : entry.liveSourceId && !thumbnail
      ? 16 / 9
      : Math.max(1, ratio || (isRadio(entry) ? 1 : 16 / 9));
  return (
    <div className="group/open contents">
      {/* The picture's stage: as tall as the picture at the column's width. It gives way with Up next, each by its size,
        before a station's notes (which hide whole what doesn't fit) and long before the desk's rows, down to a small
        picture, which then steps beside its title. The picture keeps its shape inside it. */}
      <div
        style={{ "--shape": shape, flexBasis: `calc(100cqw / ${shape})` } as CSSProperties}
        className="flex min-h-[8.5rem] shrink-[10000] grow-0 items-end [container-type:size]"
      >
        {/* Narrower than the column, it keeps to the column's edge, lined up with the title under it. */}
        <button
          type="button"
          data-player-last
          aria-label={`Open player: ${title}`}
          onClick={onOpen}
          className="group/picture relative block shrink-0 rounded-md outline-none"
        >
          <Picture
            {...parts}
            ratio={ratio}
            onRatio={onRatio}
            className="w-[min(100cqw,calc(100cqh*var(--shape)))] rounded-md group-focus-visible/picture:outline-3 group-focus-visible/picture:outline-offset-3 group-focus-visible/picture:outline-foreground"
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute bottom-2.5 left-2.5 rounded-sm bg-black px-2.5 py-1 text-meta font-medium text-foreground opacity-0 motion-safe:transition-opacity group-hover/open:opacity-100 group-focus-visible/picture:opacity-100"
          >
            Open player
          </span>
        </button>
      </div>
      <div className="shrink-0 pt-4">
        <h2
          title={title}
          onClick={onOpen}
          className="line-clamp-3 cursor-pointer text-heading text-pretty"
        >
          {title}
        </h2>
        <Context {...parts} />
      </div>
    </div>
  );
}

/** The picture beside its title, for a station's square art and whenever the devices need the room. */
function Beside({ onOpen, ratio, onRatio, ...parts }: Parts & Opens) {
  const { title, entry } = parts;
  return (
    <div className="group/open flex shrink-0 items-center gap-4 py-1">
      <button
        type="button"
        data-player-last
        aria-label={`Open player: ${title}`}
        onClick={onOpen}
        className="shrink-0 rounded-md outline-none focus-visible:outline-3 focus-visible:outline-offset-3 focus-visible:outline-foreground"
      >
        <Picture
          {...parts}
          small
          ratio={ratio}
          onRatio={onRatio}
          className={cn("rounded-md", isRadio(entry) ? "w-20" : "w-28")}
        />
      </button>
      <div className="grid min-w-0 flex-1">
        <h2
          title={title}
          onClick={onOpen}
          className={cn("cursor-pointer text-heading", "line-clamp-3")}
        >
          {title}
        </h2>
        <Context {...parts} />
      </div>
    </div>
  );
}

/**
 * Between the title and the desk: a station's notes (and under them, compactly, what Next would play where something
 * waits in Up next), how a share behaves, or Up next.
 */
function Middle(parts: Parts) {
  const { state, connected, run, entry } = parts;
  const programme = useStationShow();
  if (isRadio(entry))
    return (
      <>
        <StationNotes state={state} connected={connected} station={entry} show={programme} />
        <UpNext state={state} connected={connected} run={run} compact />
      </>
    );
  if (entry.liveSourceId)
    return <ShareNote state={state} entry={entry} className="mt-3.5 text-meta" />;
  // With nothing up next, what plays says what it is, so the column holds something worth reading, not an empty band.
  if (!hasUpcoming(state) && entry.description)
    return (
      <p className="mt-3.5 line-clamp-6 min-h-0 shrink text-meta whitespace-pre-line text-muted-foreground">
        {entry.description}
      </p>
    );
  return <UpNext state={state} connected={connected} run={run} />;
}

/** How a share or Live audio goes, where Up next would be: it follows its device, and only that device stops it. */
export function ShareNote({
  state,
  entry,
  className,
}: {
  state: ClientSessionState;
  entry: QueueEntry;
  className?: string;
}) {
  const from = sharedFrom(state, entry) ?? "the device sharing it";
  const live = livePlayback(state);
  return (
    <section className={cn("grid content-start gap-1.5", className)}>
      <h3 className="font-medium text-muted-foreground">
        {live ? "Live audio" : "Shared as it happens"}
      </h3>
      <p className="text-muted-foreground">
        {live
          ? `Close to live, in step on every device that joins. There's no Pause and no Up next: you join or leave, and your volume is your own. Only ${from} can stop sharing.`
          : `It follows ${from}: no timeline, nothing to skip. Pause and Stop work on these devices only; only ${from} can stop sharing.`}
      </p>
    </section>
  );
}

/** A Live listener's desk says how Live audio goes: everyone joins from their own device, at their own volume. */
function ListenersLine({ state }: { state: ClientSessionState }) {
  const playback = state.playbacks?.find((item) => item.id === state.playback);
  const listening = playback?.liveSourceId ? viewersOf(state, playback.liveSourceId).length : 0;
  return (
    <p className="pt-3 pb-2.5 text-meta text-subtle-foreground">
      {listening} listening. With Live audio everyone joins from their own device, at their own
      volume.
    </p>
  );
}

/** Whether the picture is the video itself: once it plays here, with a picture. Until it plays, and once it fails, the
 * artwork stands where the video would be black. */
function showsVideo(state: ClientSessionState, entry: QueueEntry) {
  const playback = state.playbacks?.find((item) => item.id === state.playback);
  const { player } = state;
  const started =
    ["playing", "paused"].includes(player.status) ||
    (player.status === "loading" && !!player.buffering);
  return (
    started &&
    showsPicture(state) &&
    !playback?.hostOnly &&
    !isAudioOnly(playback, entry, player.tracks)
  );
}

/**
 * The picture: the video itself while it shows on this device (renderInto moves the one video element here and back),
 * else the artwork; a shared sound's plate, with Live audio's clock set large, where there is no artwork.
 */
function Picture({
  state,
  entry,
  title,
  thumbnail,
  small = false,
  ratio: known,
  onRatio,
  className,
}: Parts & Shape & { small?: boolean; className: string }) {
  const playback = state.playbacks?.find((item) => item.id === state.playback);
  const { player } = state;
  const video = showsVideo(state, entry);
  const into = useCallback(
    (element: HTMLSpanElement | null) => (video ? renderInto(element) : undefined),
    [video],
  );
  // Through Core, so a phone refused the host's picture (RaiPlay's) still shows it.
  const shown = useArtworkPicture(video ? undefined : thumbnail, true);
  // Until its picture loads, its shape as last read, else a station's square or a video's 16:9.
  const fallback = known || (isRadio(entry) ? 1 : 16 / 9);
  const [measure, artRatio] = useArtRatio(shown ?? undefined, fallback);
  useEffect(() => {
    if (shown && artRatio !== fallback) onRatio?.(artRatio);
  }, [shown, artRatio]);
  // A picture no taller than it is wide, so a square station's logo leaves the column room.
  const ratio = video ? 16 / 9 : Math.max(1, artRatio);
  const paused = player.status === "paused";
  const source = state.liveSources?.find((item) => item.id === entry.liveSourceId);
  return (
    <span
      ref={video ? undefined : measure}
      aria-hidden="true"
      style={{ aspectRatio: entry.liveSourceId && !thumbnail ? 16 / 9 : ratio } as CSSProperties}
      className={cn(
        // A video's letterbox is black; artwork still loading keeps its frame as a quiet fill on the tone.
        "relative block overflow-hidden motion-safe:transition-[filter] motion-safe:duration-500",
        video ? "bg-black" : "bg-(--fill)",
        paused && !small && "brightness-[.62] saturate-[.8]",
        className,
      )}
    >
      {video ? (
        <span ref={into} className="block size-full" />
      ) : entry.liveSourceId && !thumbnail ? (
        // A share without a picture here: its mark plainly (a screen, or sound), and Live audio's clock where it is Live.
        <span className="flex size-full flex-col justify-end bg-[linear-gradient(160deg,rgb(246_242_236/10%),rgb(246_242_236/3%))] p-[8%] text-left">
          {playback?.plays === "screen" ? (
            <ScreenShare className={cn("self-center", small ? "size-5" : "m-auto size-8")} />
          ) : small || source?.intent !== "live" ? (
            <AudioLines className={cn("self-center", small ? "size-5" : "m-auto size-8")} />
          ) : (
            <>
              <LiveClock
                time
                startedAt={source.startedAt}
                className="text-5xl leading-none font-normal tracking-[-0.02em] tabular-nums"
              />
              <span className="mt-1.5 text-meta text-muted-foreground">
                Live audio{sharedFrom(state, entry) ? ` from ${sharedFrom(state, entry)}` : ""}
              </span>
            </>
          )}
        </span>
      ) : (
        <MediaArtwork
          bare={!!thumbnail && shown === undefined}
          thumbnail={shown ?? undefined}
          title={title}
          named
          className="size-full object-contain"
        />
      )}
    </span>
  );
}

/**
 * The full player's plate for a shared sound, which has no artwork, so nothing pretends: its mark, Live audio's clock
 * set large, and who shares it.
 */
export function SharedPlate({ state, entry }: { state: ClientSessionState; entry: QueueEntry }) {
  const source = state.liveSources?.find((item) => item.id === entry.liveSourceId);
  const from = sharedFrom(state, entry);
  const live = source?.intent === "live";
  return (
    <span className="bg-black/35">
      <span className="flex size-full flex-col justify-between p-5 text-left">
        <AudioLines aria-hidden="true" className="size-6" />
        <span className="grid gap-1">
          {live && (
            <LiveClock
              time
              startedAt={source?.startedAt}
              className="text-[clamp(2.5rem,12vw,4.5rem)] leading-none font-normal tracking-[-0.03em] tabular-nums"
            />
          )}
          <span className="text-sm text-muted-foreground">
            {live
              ? "Live audio"
              : source?.kind === "system-audio"
                ? "System audio"
                : source?.video
                  ? "Screen"
                  : "Shared sound"}
            {from ? `, from ${from}` : ""}
          </span>
        </span>
      </span>
    </span>
  );
}

/** The player's own Playback menu, for whatever plays, here or on another device. */
function PlaybackGear({ state, connected, run }: Pick<Parts, "state" | "connected" | "run">) {
  const { credentials } = useShell();
  const [menu, setMenu] = useState(false);
  const gear = useRef<HTMLButtonElement>(null);
  const current = state.queue.find((entry) => entry.id === state.currentEntryId)!;
  const playback = state.playbacks?.find((item) => item.id === state.playback);
  const settings =
    state.preferences && playbackControls(state).programme
      ? {
          entry: current,
          player: state.player,
          ready: playbackCapabilities(state, connected).transportReady,
          connected,
          credentials,
          preferences: state.preferences,
          profile: state.activeProfile,
          videoQualities: state.videoQualities,
          onCommand: run,
          controls: state.controls,
        }
      : null;
  const tracks = !isAudioOnly(playback, current, state.player.tracks) && !current.liveSourceId;
  // A station has nothing to set: no gear, rather than an empty menu.
  if (!settings || !playbackMenuViews({ ...settings, tracks }).length) return null;
  return (
    <Popover open={menu} onOpenChange={setMenu}>
      <PopoverTrigger asChild>
        <Button
          ref={gear}
          data-panel="settings"
          variant="ghost"
          size="icon-lg"
          aria-label="Playback"
          title="Playback"
        >
          <Settings aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      {menu && <PlaybackMenu {...settings} trigger={gear.current} tracks={tracks} />}
    </Popover>
  );
}
