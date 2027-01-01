import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  ChevronLeft,
  Monitor,
  MonitorOff,
  Play,
  Volume2,
  VolumeX,
  MonitorSpeaker,
} from "lucide-react";
import {
  Button,
  Checkbox,
  DropdownMenuCheckboxItem,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@avoid.quest/ui";
import { DeviceName } from "./DeviceName";
import type { MenuAction } from "./RowMenu";
import { usePlayOn, waysOf } from "./PlayOn";
import { cn } from "@/lib/utils";
import {
  devicesFor,
  groupOutputs,
  tickChannel,
  tickDevice,
  tickedOutputs,
  type PlayDevice,
  type Ticks,
} from "@/session/play-ways";

type Row = { disabled?: boolean; children: ReactNode };
/** What the list is drawn with: a menu's rows, or a sheet's controls. `stays` keeps the menu open. */
type Parts = {
  /** `head` stands in for the label's own line. */
  Group: (props: { label: string; head?: ReactNode; children: ReactNode }) => ReactNode;
  Separator: () => ReactNode;
  Verb: (
    props: Row & { step?: Step; stays?: boolean; strong?: boolean; onPress: () => void },
  ) => ReactNode;
  Tick: (props: Row & { checked: boolean; onChange: () => void }) => ReactNode;
  Channel: (
    props: Row & { label: string; title: string; pressed: boolean; onChange: () => void },
  ) => ReactNode;
};

const ownMark = "[&>[data-slot=dropdown-menu-checkbox-item-indicator]]:hidden";
export const menuParts: Parts = {
  Group: ({ label, head, children }) => (
    <DropdownMenuGroup aria-label={label}>
      {head ?? <DropdownMenuLabel>{label}</DropdownMenuLabel>}
      {children}
    </DropdownMenuGroup>
  ),
  Separator: () => <DropdownMenuSeparator />,
  Verb: ({ step, stays, strong, onPress, ...props }) => (
    <DropdownMenuItem
      data-step={step}
      data-strong={strong || undefined}
      closeOnClick={!stays}
      className={cn(
        step === "back" && "font-medium",
        strong &&
          "mt-2 min-h-(--control-height-lg) justify-center rounded-md bg-primary font-medium text-primary-foreground focus:bg-primary/90 focus:text-primary-foreground not-data-[variant=destructive]:focus:**:text-primary-foreground",
      )}
      onClick={onPress}
      {...props}
    />
  ),
  Tick: ({ checked, onChange, children }) => (
    <DropdownMenuCheckboxItem
      checked={checked}
      onCheckedChange={onChange}
      className={cn("min-w-0 flex-1 gap-3 pr-1.5", ownMark, !checked && "text-muted-foreground")}
    >
      {/* The shared Checkbox draws the tick; the row takes the press. */}
      <Checkbox
        aria-hidden="true"
        tabIndex={-1}
        checked={checked}
        className="pointer-events-none [&_*]:text-primary-foreground!"
      />
      {children}
    </DropdownMenuCheckboxItem>
  ),
  Channel: ({ label, title, pressed, onChange, children }) => (
    <DropdownMenuCheckboxItem
      aria-label={label}
      title={title}
      checked={pressed}
      onCheckedChange={onChange}
      className={cn(
        "grid min-w-(--control-height) place-items-center p-0 touch:min-w-11",
        ownMark,
        !pressed && "text-muted-foreground",
      )}
    >
      {children}
    </DropdownMenuCheckboxItem>
  ),
};
const sheetRow =
  "h-auto min-h-11 w-full justify-start rounded-md px-2.5 py-1.5 text-left text-body font-normal whitespace-normal";
export const sheetParts: Parts = {
  Group: ({ label, head, children }) => (
    <div role="group" aria-label={label}>
      {head ?? (
        <p className="flex h-11 items-center px-2.5 text-meta text-muted-foreground">{label}</p>
      )}
      {children}
    </div>
  ),
  Separator: () => <hr className="my-2 border-border" />,
  Verb: ({ step, stays: _stays, strong, onPress, ...props }) => (
    <Button
      data-step={step}
      variant={strong ? "default" : "ghost"}
      className={strong ? "mt-3 w-full" : cn(sheetRow, step === "back" && "pr-14 font-medium")}
      onClick={onPress}
      {...props}
    />
  ),
  Tick: ({ checked, onChange, children }) => (
    <label
      className={cn(
        "flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3 px-2.5 text-body",
        !checked && "text-muted-foreground",
      )}
    >
      <Checkbox checked={checked} onCheckedChange={onChange} />
      {children}
    </label>
  ),
  Channel: ({ label, title, pressed, onChange, children }) => (
    <Button
      variant="ghost"
      size="icon"
      aria-label={label}
      title={title}
      aria-pressed={pressed}
      className={cn(!pressed && "text-muted-foreground")}
      onClick={onChange}
    >
      {children}
    </Button>
  ),
};

const channels = {
  picture: { label: "Picture", on: Monitor, off: MonitorOff },
  sound: { label: "Sound", on: Volume2, off: VolumeX },
} as const;

/** The list's second step: a tick per Device, its picture and sound apart where it can play both, then one Play. */
function Several({
  action,
  parts,
  act,
  back,
}: WaysProps & { action: MenuAction; back: () => void }) {
  const { Group, Verb, Tick, Channel } = parts;
  const { devices, on, place } = usePlayOn();
  const shown = devicesFor(action, devices),
    picture = !action.soundOnly;
  // It starts from where Play goes now.
  const [ticks, setTicks] = useState<Ticks>(
    () =>
      new Map(shown.filter(({ id }) => place.includes(id)).map((device) => [device.id, device])),
  );
  const outputs = tickedOutputs(ticks, shown, picture);
  return (
    <Group
      label="Several devices"
      head={<Back parts={parts} label="Several devices" onPress={back} />}
    >
      {shown.map((device) => {
        const ticked = ticks.get(device.id);
        return (
          <div key={device.id} data-line className="flex items-center">
            <Tick checked={!!ticked} onChange={() => setTicks((now) => tickDevice(now, device))}>
              <DeviceName {...nameOf(device)} />
            </Tick>
            {ticked &&
              picture &&
              device.picture &&
              device.sound &&
              (["picture", "sound"] as const).map((channel) => {
                const { label, on: On, off: Off } = channels[channel],
                  Icon = ticked[channel] ? On : Off;
                return (
                  <Channel
                    key={channel}
                    label={`${label} on ${device.name}`}
                    title={label}
                    pressed={ticked[channel]}
                    onChange={() => {
                      const next = tickChannel(ticks, device.id, channel);
                      // The last one off unticks the Device and takes both away: the focus stays in its row.
                      if (!next.has(device.id))
                        document.activeElement
                          ?.closest("[data-line]")
                          ?.querySelector<HTMLElement>(
                            ':is([role="menuitemcheckbox"], [role="checkbox"]):not([aria-hidden])',
                          )
                          ?.focus();
                      setTicks(next);
                    }}
                  >
                    <Icon aria-hidden="true" />
                  </Channel>
                );
              })}
          </div>
        );
      })}
      <Verb
        strong
        disabled={!outputs.length || action.disabled}
        onPress={() => act(() => action.playOn!(outputs))}
      >
        <Play aria-hidden="true" className="fill-current" />
        Play
        {outputs.length > 0 && (
          <span className="sr-only">
            {on(
              "",
              outputs.map((output) => output.deviceId),
            )}
          </span>
        )}
      </Verb>
    </Group>
  );
}

/** A step's name, which leads back. */
const Back = ({
  parts: { Verb },
  label,
  onPress,
}: {
  parts: Parts;
  label: string;
  onPress: () => void;
}) => (
  <Verb stays step="back" onPress={onPress}>
    <ChevronLeft aria-hidden="true" />
    {label}
  </Verb>
);

const nameOf = ({ id, tv, name, status }: PlayDevice) => ({ id, tv, name, status });

/** One press on a Device plays there; Several devices… chooses more. */
function PlayDevices({
  action,
  parts: { Group, Verb },
  act,
  several,
  head,
}: WaysProps & { action: MenuAction; several: () => void; head?: ReactNode }) {
  const { devices: all, groups } = usePlayOn();
  const shown = devicesFor(action, all);
  // Groups first: one press for the room. With one device on, that device says it better.
  const rooms = action.oneDevice
    ? []
    : groups
        .map((group) => ({ ...group, outputs: groupOutputs(group, shown) }))
        .filter(({ outputs }) => outputs.length > 1);
  return (
    <Group label="Play on" head={head}>
      {rooms.map((group) => (
        <Verb
          key={group.id}
          disabled={action.disabled}
          onPress={() => act(() => action.playOn!(group.outputs))}
        >
          <MonitorSpeaker aria-hidden="true" className="size-5 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{group.name}</span>
        </Verb>
      ))}
      {shown.map((device) => (
        <Verb
          key={device.id}
          disabled={action.disabled}
          onPress={() => act(() => action.playOn!([{ deviceId: device.id }]))}
        >
          <DeviceName
            {...nameOf(device)}
            status={device.id === action.sharingDeviceId ? "Shares this" : device.status}
          />
        </Verb>
      ))}
      {!action.oneDevice && shown.length > 1 && (
        <Verb stays step="several" disabled={action.disabled} onPress={several}>
          Several devices…
        </Verb>
      )}
    </Group>
  );
}

type WaysProps = { parts: Parts; act: (run: () => void) => void };
type Step = "devices" | "several" | "back";
/**
 * Every way to play an item. Its Play button lists the Devices first; an item's menu keeps them behind "Play on…",
 * among its other verbs (`menu`). Each step replaces the last in the same menu or sheet.
 */
export function PlayWays({
  actions,
  parts,
  act,
  menu,
}: WaysProps & {
  actions: MenuAction[];
  menu?: { before: ReactNode; after: ReactNode };
}) {
  const { Separator, Verb } = parts;
  const [step, setStep] = useState<Step>();
  const list = useRef<HTMLDivElement>(null);
  const left = useRef<Step | undefined>(undefined);
  // What was pressed goes with its step, so the focus goes on: into the new step's first Device, or back to its row.
  useLayoutEffect(() => {
    const from = left.current;
    left.current = step;
    if (from === step) return;
    const stops = [
      ...(list.current?.querySelectorAll<HTMLElement>(
        ':is([role^="menuitem"], button, [role="checkbox"]):not([data-disabled], :disabled, [aria-hidden])',
      ) ?? []),
    ];
    const deeper = step === "several" || (step === "devices" && !from);
    (deeper
      ? stops.find((stop) => stop.dataset.step !== "back")
      : stops.find((stop) => stop.dataset.step === from)
    )?.focus();
  }, [step]);
  const ways = waysOf(actions),
    action = ways.find((way) => way.playOn),
    verbs = ways.filter((way) => way !== action);
  const devices = action && (
    <PlayDevices
      action={action}
      parts={parts}
      act={act}
      several={() => setStep("several")}
      head={menu && <Back parts={parts} label="Play on" onPress={() => setStep(undefined)} />}
    />
  );
  const back = () => setStep(step === "several" && menu ? "devices" : undefined);
  return (
    <div
      ref={list}
      // Escape, and a TV's Back, go back one step before they close it.
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !step) return;
        event.preventDefault();
        event.stopPropagation();
        back();
      }}
    >
      {action && step === "several" ? (
        <Several action={action} parts={parts} act={act} back={back} />
      ) : devices && step === "devices" ? (
        devices
      ) : (
        <>
          {menu?.before}
          {menu && action && (
            <Verb
              stays
              step="devices"
              disabled={action.disabled}
              onPress={() => setStep("devices")}
            >
              Play on…
            </Verb>
          )}
          {!menu && devices}
          {!menu && devices && verbs.length > 0 && <Separator />}
          {verbs.map(({ label, disabled, run }) => (
            <Verb key={label} disabled={disabled} onPress={() => act(run!)}>
              {label}
            </Verb>
          ))}
          {menu?.after}
        </>
      )}
    </div>
  );
}

/**
 * A menu whose lines hold more than one stop: Up and Down go from line to line in the same column, Left and Right along
 * one. The menu's own keys would stop at every box on the way down.
 */
export function MenuLines({ children }: { children: ReactNode }) {
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const from = (event.target as Element).closest<HTMLElement>('[role^="menuitem"]');
    const lines = new Map<Element, HTMLElement[]>();
    for (const stop of event.currentTarget.querySelectorAll<HTMLElement>(
      '[role^="menuitem"]:not([data-disabled])',
    )) {
      const line = stop.closest("[data-line]") ?? stop;
      lines.set(line, [...(lines.get(line) ?? []), stop]);
    }
    const rows = [...lines.values()],
      row = rows.findIndex((stops) => from && stops.includes(from));
    if (!from || row < 0) return;
    const column = rows[row]!.indexOf(from);
    const beside = (stops: HTMLElement[] | undefined) =>
      stops?.[Math.min(column, stops.length - 1)];
    const targets: Record<string, HTMLElement | undefined> = {
      ArrowUp: beside(rows[row - 1]),
      ArrowDown: beside(rows[row + 1]),
      ArrowLeft: rows[row]![column - 1],
      ArrowRight: rows[row]![column + 1],
    };
    if (!(event.key in targets)) return;
    event.preventDefault();
    event.stopPropagation();
    targets[event.key]?.focus();
  };
  return <div onKeyDown={move}>{children}</div>;
}
