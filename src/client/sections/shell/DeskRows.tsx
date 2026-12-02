import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Level } from "@/components/Level";
import { DeviceCell, MixerKey, type Channel } from "@/components/MixerKeys";
import { RangeControl } from "@/components/RangeControl";
import { cn } from "@/lib/utils";
import { SessionGateContext } from "@/session/gate-context";
import { soundActions, type Row } from "@/session/where-it-plays";
import type { Action, PlaybackSummary } from "../../../shared/protocol";

// The desk's device rows (Desk.tsx): one readable line per device, its name first and its Sound and Picture keys at
// the edge, and its details under it once its name is pressed.

type Run = (action: Action) => Promise<boolean>;

/** A row's change, with the unmute its sound brings (soundActions), each in turn until Core refuses one. */
const send = async (run: Run, row: Row, action: Action) => {
  for (const next of soundActions(row, action)) if (!(await run(next))) return false;
  return true;
};

/**
 * What a device lends and who can change it, said in its details where its row offers no key: a device lends nothing
 * of its own unless its owner chooses so, in its Settings.
 */
function lends(row: Row) {
  const { device } = row;
  const name = device.name;
  if (row.mine || !device.online) return "";
  if (row.picture.reason === "Sharing this source")
    return `${name} is sharing this, so it doesn't play it too.`;
  if (row.picture.reason === "Can't play this channel")
    return "This channel plays only on the computer that runs Couch.";
  if (!device.sharing?.audio && !device.sharing?.video)
    return `${name} lends neither its screen nor its speakers. Only ${name} can change that, in its Settings.`;
  if (!row.picture.enabled && !row.sound.enabled && row.sound.reason === "Private")
    return `${name} is playing something of its own and keeps it private. It stays as it is.`;
  if (!device.sharing?.video)
    return `${name} lends its speakers, not its screen. Only ${name} can change that, in its Settings.`;
  if (!device.sharing?.audio)
    return `${name} lends its screen, not its speakers. Only ${name} can change that, in its Settings.`;
  return "";
}

export type DeskRowProps = {
  row: Row;
  /** Another Playback this device plays, whose artwork its status shows. */
  busy?: PlaybackSummary;
  /** The only device that sounds: the Volume row is its level, so its row has no fader. */
  sole: boolean;
  audioOnly: boolean;
  /** How many other devices Move here takes it off. */
  others: number;
  open: boolean;
  onOpen: () => void;
};

/**
 * A device: its name (two lines at most) and what matters about it, its fader while it sounds alongside others, then its
 * Sound and Picture keys. A device outside the playback offers Move here while a
 * pointer is over it. Pressing its name opens its details.
 */
export function DeskRow({ row, busy, sole, audioOnly, others, open, onOpen }: DeskRowProps) {
  const gate = useContext(SessionGateContext);
  const connected = !!gate?.connected;
  const run: Run = (action) => gate?.run(action) ?? Promise.resolve(false);
  const takeWithUndo = <T,>(work: () => Promise<T>, text: string) =>
    gate ? gate.takeWithUndo(work, text) : work();
  const { device, output, level, move } = row;
  const name = row.mine ? "this device" : device.name;
  const sync = row.sync?.delay ? `Sync ${row.sync.delay} ms earlier` : "";
  // A receiver still joining after a while isn't answering; it keeps its place and plays once it does.
  const late = useLate(row.joining);
  const status = [late ? row.status.replace("Joining", "Not responding") : row.status, sync]
    .filter(Boolean)
    .join(", ");
  const details = `where-it-plays-${device.id}-details`;
  // Turning on a device that plays something else takes it from there: said with an Undo that gives it back.
  const press = (channel: Channel) => {
    const action = row[channel].action;
    if (!busy || row[channel].on) return void send(run, row, action);
    const alone = busy.outputs.length === 1;
    void takeWithUndo(
      () => send(run, row, action),
      `${device.name} left ${busy.title ?? "what it played"}${alone ? ", which waits for a device" : ""}.`,
    );
  };
  const moveHere = () =>
    void takeWithUndo(
      () => run({ type: "solo", deviceId: device.id }),
      `Moved to ${name}${others ? `, off ${others} other ${others === 1 ? "device" : "devices"}` : ""}.`,
    );
  const key = (channel: Channel) => (
    <MixerKey
      device={device}
      channel={channel}
      on={row[channel].on}
      control={row[channel]}
      disabled={!connected}
      onPress={() => press(channel)}
    />
  );
  return (
    <li data-device={device.id} className="grid">
      <div
        data-nav-row
        // Under a pointer the whole row steps up one fill, its keys' ground included.
        className="desk-row group/row -ml-2 flex min-h-(--desk-row) min-w-0 items-center gap-1 rounded-md pl-2 hover:bg-(--fill) has-[:focus-visible]:bg-(--fill)"
      >
        <div className="relative mr-0.5 flex min-w-0 flex-1">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={open ? details : undefined}
            title={device.name}
            onClick={onOpen}
            className="-ml-2 flex min-h-9 min-w-0 flex-1 items-center gap-1 rounded-md px-2 py-1 text-left outline-none"
          >
            <DeviceCell
              device={device}
              status={status}
              failed={row.failed}
              busy={busy && !output && /\b(Playing|Paused) /.test(row.status) ? busy : undefined}
              statusId={`where-it-plays-${device.id}`}
              after={<Chevron open={open} />}
            />
          </button>
          {/* Move here stands over the end of the name on the row's own ground, so the name never rewraps under a
            pointer; the whole name is its title. */}
          {!output && move?.enabled && !open && (
            <span className="desk-row-move absolute inset-y-0 right-0 items-center bg-[linear-gradient(to_right,transparent,var(--row-ground)_1.5rem)] pl-8">
              <Button
                variant="outline"
                aria-label={`Move here: ${device.name}`}
                disabled={!connected}
                onClick={moveHere}
                className="mr-1 px-3"
              >
                Move here
              </Button>
            </span>
          )}
        </div>
        {output && level.sound && !sole && (
          // A remote stops on the fader, and OK hands it Left and Right (navigation.ts, data-volume).
          <div data-volume className="mr-1.5 w-[4.5rem] shrink-0">
            <RangeControl
              label={`${device.name} volume`}
              value={level.value}
              max={100}
              showValue={false}
              disabled={!connected || !level.enabled}
              onCommit={(value) =>
                send(run, row, { type: "output", deviceId: device.id, level: value })
              }
            />
          </div>
        )}
        {key("sound")}
        {!audioOnly && key("picture")}
      </div>
      {open && <Details id={details} row={row} name={name} onMove={moveHere} />}
    </li>
  );
}

/**
 * Opened details near the list's end scroll into view with their row, in the list's own scroll (or a phone's sheet), never
 * the column or the page: just enough to show them, and the row's name first where both don't fit.
 */
function revealRow(details: HTMLElement) {
  const item = details.closest("li") ?? details;
  let list = item.parentElement;
  while (
    list &&
    !(
      ["auto", "scroll"].includes(getComputedStyle(list).overflowY) &&
      list.scrollHeight > list.clientHeight
    )
  )
    list = list.parentElement;
  if (!list) return;
  const to = item.getBoundingClientRect(),
    within = list.getBoundingClientRect();
  const down = Math.min(to.bottom - within.bottom, to.top - within.top);
  if (down > 0) list.scrollTop += down;
}

/** Whether a receiver joining `since` has joined for `after` ms: a row's "Joining" that never ends says "Not responding". */
function useLate(since: number | undefined, after = 15_000) {
  const [, wake] = useState(0);
  useEffect(() => {
    if (since === undefined) return;
    const left = since + after - Date.now();
    if (left <= 0) return;
    const timer = setTimeout(() => wake((count) => count + 1), left);
    return () => clearTimeout(timer);
  }, [since, after]);
  return since !== undefined && Date.now() - since >= after;
}

/** What Move here does, or why it can't. */
function moveWords({ device, move }: Row, name: string) {
  if (move?.enabled) return `Only ${name} keeps playing it.`;
  switch (move?.reason) {
    case "Offline":
      return "It is offline.";
    case "Not lent":
      return device.sharing?.audio || device.sharing?.video
        ? `${device.name} doesn't lend what this needs, so it can't take it alone.`
        : `${device.name} doesn't lend anything, so it can't take it alone.`;
    case "Sharing this source":
    case "Can't play this channel":
      return "It can't play it alone.";
  }
  return move?.by
    ? `${move.by} plays it privately, so it can't move.`
    : "Something private plays, here or there, so it can't move.";
}

/** The row's chevron, at the end of its name: shown while the name is pointed at or focused, and while it is open. */
const Chevron = ({ open }: { open: boolean }) => (
  <ChevronDown
    aria-hidden="true"
    className={cn("desk-row-chevron size-3.5 text-subtle-foreground", open && "rotate-180")}
  />
);

/** A row's details: its whole name, what it lends and who can change that, why it can't play, Sync, and Move here. */
function Details({
  id,
  row,
  name,
  onMove,
}: {
  id: string;
  row: Row;
  name: string;
  onMove: () => void;
}) {
  const gate = useContext(SessionGateContext);
  const connected = !!gate?.connected;
  const { device, move } = row;
  const why = lends(row);
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (box.current) revealRow(box.current);
  }, []);
  return (
    <div ref={box} id={id} className="mb-2.5 grid gap-2.5 text-meta text-muted-foreground">
      {device.name.length > 24 && (
        <p className="font-medium text-foreground [overflow-wrap:anywhere]">{device.name}</p>
      )}
      {row.failed && <p>{row.status}. It keeps its place and tries again.</p>}
      {why && <p>{why}</p>}
      {!device.online && <p>{device.name} is offline.</p>}
      {row.sync && (
        <Sync
          label={`${device.name} sync`}
          delay={row.sync.delay}
          disabled={!connected}
          onCommit={(delay) => void gate?.run({ type: "output", deviceId: device.id, delay })}
        />
      )}
      {move && (
        <div data-nav-row className="flex items-center gap-3">
          <Button
            variant="outline"
            aria-label={`Move here: ${device.name}`}
            disabled={!connected || !move.enabled}
            onClick={onMove}
            className="shrink-0"
          >
            Move here
          </Button>
          <span className="min-w-0 text-subtle-foreground">{moveWords(row, name)}</span>
        </div>
      )}
    </div>
  );
}

// A speaker that sounds late (Bluetooth, a far room) plays this much earlier to line up with the other devices:
// Sendspin's static delay, 0–500 ms, to the picture too where another device shows one. Its slider is horizontal, so
// on the TV Left/Right move it at once, as a row's level.
function Sync({
  label,
  delay,
  disabled,
  onCommit,
}: {
  label: string;
  delay: number;
  disabled: boolean;
  onCommit: (delay: number) => void;
}) {
  const [draft, setDraft] = useState<number | null>(null);
  useEffect(() => {
    if (disabled) setDraft(null);
  }, [disabled]);
  const value = draft ?? delay;
  return (
    <div className="flex min-h-9 min-w-0 items-center gap-3">
      <span className="min-w-[8.5rem] shrink-0 tabular-nums">Sync {value} ms earlier</span>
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

/** Someone listening to Live audio on a device of their own: no keys, they joined by themselves; its details offer Remove. */
export function GuestRow({
  row,
  open,
  onOpen,
  onRemove,
}: {
  row: { device: Row["device"]; status: string; failed: boolean; sounding: boolean };
  open: boolean;
  onOpen: () => void;
  onRemove: () => void;
}) {
  const connected = !!useContext(SessionGateContext)?.connected;
  const details = `where-it-plays-${row.device.id}-details`;
  return (
    <li data-device={row.device.id} className="grid">
      <div data-nav-row className="desk-row flex min-h-(--desk-row) min-w-0 items-center gap-1">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={open ? details : undefined}
          title={row.device.name}
          onClick={onOpen}
          className="-ml-2 mr-0.5 flex min-h-9 min-w-0 flex-1 items-center gap-1 rounded-md px-2 py-1 text-left outline-none hover:bg-(--fill)"
        >
          <DeviceCell
            device={row.device}
            status={row.status}
            failed={row.failed}
            after={
              <>
                {!row.status && <Level moving={row.sounding} className="text-xs" />}
                <Chevron open={open} />
              </>
            }
          />
        </button>
        <span className="shrink-0 pr-1.5 text-caption text-subtle-foreground/60">
          Their own device
        </span>
      </div>
      {open && (
        <div id={details} className="mb-2.5 grid gap-2.5 text-meta text-muted-foreground">
          {row.device.name.length > 24 && (
            <p className="font-medium text-foreground [overflow-wrap:anywhere]">
              {row.device.name}
            </p>
          )}
          <div data-nav-row className="flex items-center gap-3">
            <Button variant="outline" disabled={!connected} onClick={onRemove}>
              Remove
            </Button>
            <span className="text-subtle-foreground">They can join again from Shared sources.</span>
          </div>
        </div>
      )}
    </li>
  );
}

/** Devices out of the list, on one quiet line each: "Private now iPhone, Marta's iPad", "Offline Desk, Lane 2 phone ×2". */
export function Folds({ folds }: { folds: { label: string; names: string }[] }) {
  const shown = folds.filter((fold) => fold.names);
  if (!shown.length) return null;
  return (
    <div className="grid gap-1.5 pt-3 pb-1">
      {shown.map((fold) => (
        <p key={fold.label} className="text-meta text-muted-foreground [overflow-wrap:anywhere]">
          <b className="mr-1.5 font-medium text-foreground">{fold.label}</b>
          {fold.names}
        </p>
      ))}
    </div>
  );
}
