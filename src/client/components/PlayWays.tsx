import {
  Button,
  Checkbox,
  DropdownMenuCheckboxItem,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@avoid.quest/ui";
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
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";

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

import { DeviceName } from "./DeviceName";
import { usePlayOn, waysOf } from "./PlayOn";
import { canPlayOn, type MenuAction, type PlayOnAction } from "./RowMenu";

type Row = { disabled?: boolean; children: ReactNode };
type Parts = {
  Group: (props: {
    label: string;
    head?: ReactNode;
    children: ReactNode;
  }) => ReactNode;
  Separator: () => ReactNode;
  Verb: (
    props: Row & {
      step?: Step;
      stays?: boolean;
      strong?: boolean;
      onPress: () => void;
    }
  ) => ReactNode;
  Tick: (props: Row & { checked: boolean; onChange: () => void }) => ReactNode;
  Channel: (
    props: Row & {
      label: string;
      title: string;
      pressed: boolean;
      onChange: () => void;
    }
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
      className={
        strong
          ? // oxlint-disable-next-line shadcn/no-restyle -- Play is the white button here, too, and a menu has no such line in kit.
            "bg-primary text-primary-foreground focus:bg-primary/90 focus:text-primary-foreground not-data-[variant=destructive]:focus:**:text-primary-foreground mt-2 min-h-(--control-height-lg) justify-center"
          : undefined
      }
      onClick={onPress}
      {...props}
    />
  ),
  Tick: ({ checked, onChange, children }) => (
    <DropdownMenuCheckboxItem
      checked={checked}
      onCheckedChange={onChange}
      className={cn(
        // oxlint-disable-next-line shadcn/no-restyle -- The check stands at the left, so its room at the right is free.
        "min-w-0 flex-1 pr-1.5",
        ownMark,
        // oxlint-disable-next-line shadcn/no-restyle -- What is off is grey; a line to check has no tone in kit.
        !checked && "text-muted-foreground"
      )}
    >
      <Checkbox
        aria-hidden="true"
        tabIndex={-1}
        checked={checked}
        // oxlint-disable-next-line shadcn/no-restyle -- The line colours all in it while it has the focus; the check stays black on white.
        className="[&_*]:text-primary-foreground! pointer-events-none"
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
        // oxlint-disable-next-line shadcn/no-restyle -- Only a sign stands in it, in the middle.
        "touch:min-w-11 grid min-w-(--control-height) place-items-center p-0",
        ownMark,
        // oxlint-disable-next-line shadcn/no-restyle -- What is off is grey; a line to check has no tone in kit.
        !pressed && "text-muted-foreground"
      )}
    >
      {children}
    </DropdownMenuCheckboxItem>
  ),
};
const sheetRow =
  // oxlint-disable-next-line shadcn/no-restyle -- A line of a list from below, as wide as it and as high as its words.
  "h-auto min-h-11 w-full justify-start px-2.5 py-1.5 text-left whitespace-normal";
export const sheetParts: Parts = {
  Group: ({ label, head, children }) => (
    <fieldset className="min-w-auto" aria-label={label}>
      {head ?? (
        <p className="text-meta text-muted-foreground flex h-11 items-center px-2.5">
          {label}
        </p>
      )}
      {children}
    </fieldset>
  ),
  Separator: () => <hr className="border-border my-2" />,
  Verb: ({ step, stays: _stays, strong, onPress, ...props }) => (
    <Button
      data-step={step}
      variant={strong ? "default" : "ghost"}
      className={
        // oxlint-disable-next-line shadcn/no-restyle -- The button that closes the list stands there.
        strong ? "mt-3 w-full" : cn(sheetRow, step === "back" && "pr-14")
      }
      onClick={onPress}
      {...props}
    />
  ),
  Tick: ({ checked, onChange, children }) => (
    <label
      className={cn(
        "text-body flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3 px-2.5",
        !checked && "text-muted-foreground"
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
      tone={pressed ? "default" : "muted"}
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

function Several({
  action,
  parts,
  act,
  back,
}: WaysProps & { action: PlayOnAction; back: () => void }) {
  const { Group, Verb, Tick, Channel } = parts;
  const { devices, on, place } = usePlayOn();
  const shown = devicesFor(action, devices),
    picture = !action.soundOnly;
  const [ticks, setTicks] = useState<Ticks>(
    () =>
      new Map(
        shown
          .filter(({ id }) => place.includes(id))
          .map((device) => [device.id, device])
      )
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
            <Tick
              checked={!!ticked}
              onChange={() => setTicks((now) => tickDevice(now, device))}
            >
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
                      if (!next.has(device.id))
                        document.activeElement
                          ?.closest("[data-line]")
                          ?.querySelector<HTMLElement>(
                            ':is([role="menuitemcheckbox"], [role="checkbox"]):not([aria-hidden])'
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
        onPress={() => act(() => action.playOn(outputs))}
      >
        <Play aria-hidden="true" className="fill-current" />
        Play
        {outputs.length > 0 && (
          <span className="sr-only">
            {on(
              "",
              outputs.map((output) => output.deviceId)
            )}
          </span>
        )}
      </Verb>
    </Group>
  );
}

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

const nameOf = ({ id, tv, name, status }: PlayDevice) => ({
  id,
  tv,
  name,
  status,
});

function PlayDevices({
  action,
  parts: { Group, Verb },
  act,
  several,
  head,
}: WaysProps & {
  action: PlayOnAction;
  several: () => void;
  head?: ReactNode;
}) {
  const { devices: all, groups } = usePlayOn();
  const shown = devicesFor(action, all);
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
          onPress={() => act(() => action.playOn(group.outputs))}
        >
          <MonitorSpeaker aria-hidden="true" className="size-5 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{group.name}</span>
        </Verb>
      ))}
      {shown.map((device) => (
        <Verb
          key={device.id}
          disabled={action.disabled}
          onPress={() => act(() => action.playOn([{ deviceId: device.id }]))}
        >
          <DeviceName
            {...nameOf(device)}
            status={
              device.id === action.sharingDeviceId
                ? "Shares this"
                : device.status
            }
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
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The focus goes with the step that is shown.
  useLayoutEffect(() => {
    const from = left.current;
    left.current = step;
    if (from === step) return;
    const stops = [
      ...(list.current?.querySelectorAll<HTMLElement>(
        ':is([role^="menuitem"], button, [role="checkbox"]):not([data-disabled], :disabled, [aria-hidden])'
      ) ?? []),
    ];
    const deeper = step === "several" || (step === "devices" && !from);
    (deeper
      ? stops.find((stop) => stop.dataset.step !== "back")
      : stops.find((stop) => stop.dataset.step === from)
    )?.focus();
  }, [step]);
  const ways = waysOf(actions),
    action = ways.find(canPlayOn),
    verbs = ways.filter((way) => way !== action);
  const devices = action && (
    <PlayDevices
      action={action}
      parts={parts}
      act={act}
      several={() => setStep("several")}
      head={
        menu && (
          <Back
            parts={parts}
            label="Play on"
            onPress={() => setStep(undefined)}
          />
        )
      }
    />
  );
  const back = () =>
    setStep(step === "several" && menu ? "devices" : undefined);
  return (
    <div
      ref={list}
      role="presentation"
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
            <Verb
              key={label}
              disabled={disabled}
              onPress={() => run && act(run)}
            >
              {label}
            </Verb>
          ))}
          {menu?.after}
        </>
      )}
    </div>
  );
}

const move = (event: KeyboardEvent<HTMLDivElement>) => {
  const from =
    event.target instanceof Element
      ? event.target.closest<HTMLElement>('[role^="menuitem"]')
      : null;
  const lines = new Map<Element, HTMLElement[]>();
  for (const stop of event.currentTarget.querySelectorAll<HTMLElement>(
    '[role^="menuitem"]:not([data-disabled])'
  )) {
    const line = stop.closest("[data-line]") ?? stop;
    lines.set(line, [...(lines.get(line) ?? []), stop]);
  }
  const rows = [...lines.values()],
    row = rows.findIndex((stops) => from && stops.includes(from)),
    line = rows[row];
  if (!from || !line) return;
  const column = line.indexOf(from);
  const beside = (stops: HTMLElement[] | undefined) =>
    stops?.[Math.min(column, stops.length - 1)];
  const targets: Record<string, HTMLElement | undefined> = {
    ArrowUp: beside(rows[row - 1]),
    ArrowDown: beside(rows[row + 1]),
    ArrowLeft: line[column - 1],
    ArrowRight: line[column + 1],
  };
  if (!(event.key in targets)) return;
  event.preventDefault();
  event.stopPropagation();
  targets[event.key]?.focus();
};

export function MenuLines({ children }: { children: ReactNode }) {
  return (
    <div role="presentation" onKeyDown={move}>
      {children}
    </div>
  );
}
