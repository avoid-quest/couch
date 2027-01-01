import { useContext, useLayoutEffect, useRef, useState } from "react";
import { Check, MonitorSpeaker, Plus } from "lucide-react";
import { Button, Input } from "@avoid.quest/ui";
import { PlaybackVolume } from "@/components/PlaybackTransport";
import { Problem } from "@/components/Problem";
import { ItemMenu, useItemMenu } from "@/components/RowMenu";
import { cn } from "@/lib/utils";
import { deviceId } from "@/session/device-id";
import { SessionGateContext } from "@/session/gate-context";
import { deviceLabel, groupAmong, groupOutputs, isNewGroup } from "@/session/play-ways";
import { thisDevice } from "@/session/presentation";
import type { Action, DeviceGroup } from "../../../shared/protocol";
import { pageLine, type MixerProps } from "./parts";

type SaveGroup = Extract<Action, { type: "saveGroup" }>["group"];

/** Devices that play together, under one name: a press plays there, on exactly these, with one loudness for all. */
export function Groups({ state, connected, run }: MixerProps) {
  const groups = state.groups ?? [];
  const playing = (state.outputs ?? []).map((output) => output.deviceId);
  // What plays is saved without its picture and sound: who plays there next decides these.
  const outputs = playing.map((deviceId) => ({ deviceId }));
  const current = groupAmong(state, playing);
  const canSave = isNewGroup(state, playing);
  // It keeps its own, also one that is off.
  const grown = current && [
    ...current.outputs,
    ...outputs.filter(({ deviceId: id }) => !current.outputs.some((own) => own.deviceId === id)),
  ];
  const [naming, setNaming] = useState<{ id: string; isNew?: boolean }>();
  // The name's field goes with its focus, so the group that has it now takes that.
  const list = useRef<HTMLElement>(null);
  const named = useRef<string>(undefined);
  const isSaved = useRef(false);
  // Before the panel sees that it is gone, and takes the focus itself.
  useLayoutEffect(() => {
    if (!named.current || naming) return;
    const row =
      list.current?.querySelector<HTMLElement>(`[data-group="${named.current}"] button`) ??
      list.current?.querySelector<HTMLElement>("[data-new-group]");
    row?.focus();
    // A new one comes with what Core says next.
    if (row?.closest("[data-group]") || !isSaved.current) named.current = undefined;
  });
  const field = (group: SaveGroup, name: string, action: string) => (
    <NameField
      name={name}
      action={action}
      disabled={!connected}
      group={group}
      onClose={(saved) => {
        named.current = group.id;
        isSaved.current = saved;
        setNaming(undefined);
      }}
    />
  );
  if (!groups.length && !canSave) return null;
  return (
    <section ref={list} aria-label="Groups" className="mb-2 grid border-b pb-2">
      {groups.map((group) => {
        const isCurrent = group === current;
        return (
          <div key={group.id} data-group={group.id}>
            {naming?.id === group.id ? (
              field({ id: group.id }, group.name, "Rename")
            ) : (
              <GroupRow
                group={group}
                isCurrent={isCurrent}
                state={state}
                connected={connected}
                run={run}
                onRename={() => setNaming({ id: group.id })}
                grown={isCurrent && canSave ? grown : undefined}
              />
            )}
            {isCurrent && (
              <div data-nav-row className="pr-1 pl-7">
                <PlaybackVolume state={state} connected={connected} run={run} showValue={false} />
              </div>
            )}
          </div>
        );
      })}
      {canSave &&
        (naming?.isNew ? (
          field({ id: naming.id, outputs }, "", "Save")
        ) : (
          <Button
            data-new-group
            variant="ghost"
            className={pageLine}
            disabled={!connected}
            onClick={() => setNaming({ id: crypto.randomUUID(), isNew: true })}
          >
            <Plus aria-hidden="true" className="size-5 text-muted-foreground" />
            Save these {playing.length} as a group
          </Button>
        ))}
    </section>
  );
}

function GroupRow({
  group,
  isCurrent,
  state,
  connected,
  run,
  onRename,
  grown,
}: MixerProps & {
  group: DeviceGroup;
  isCurrent: boolean;
  onRename: () => void;
  /** Its devices with one that plays along: the group keeps that only when somebody says so. */
  grown?: DeviceGroup["outputs"];
}) {
  const gate = useContext(SessionGateContext);
  const devices = state.devices ?? [];
  const names = group.outputs.flatMap((output) => {
    const device = devices.find(({ id }) => id === output.deviceId);
    return device ? deviceLabel(device, deviceId(), thisDevice()) : [];
  });
  const outputs = groupOutputs(
    group,
    devices.filter((device) => device.online),
  );
  const remove = async () => {
    if (await run({ type: "removeGroup", id: group.id }))
      gate?.offerUndo("Group removed", () => gate.command({ type: "saveGroup", group }));
  };
  const menu = useItemMenu([
    ...(grown
      ? [
          {
            label: `Save with these ${grown.length} devices`,
            run: () => void run({ type: "saveGroup", group: { id: group.id, outputs: grown } }),
          },
        ]
      : []),
    { label: "Rename", run: onRename },
    { label: "Remove group", run: () => void remove() },
  ]);
  return (
    <div data-nav-row className="flex items-center gap-1">
      <Button
        variant="ghost"
        aria-pressed={isCurrent}
        className={cn(
          pageLine,
          "min-w-0 flex-1 py-1.5 whitespace-normal aria-pressed:bg-transparent",
        )}
        // Without a device nothing plays that could go there.
        disabled={!connected || !outputs.length || !state.outputs?.length}
        onClick={() => void run({ type: "arrange", outputs })}
      >
        <MonitorSpeaker aria-hidden="true" className="size-5 shrink-0" />
        <span className="grid min-w-0 flex-1">
          <span className="truncate">{group.name}</span>
          <span className="truncate text-meta text-soft">
            {outputs.length ? names.join(", ") : "Off"}
          </span>
        </span>
        {isCurrent && <Check aria-hidden="true" className="size-5 shrink-0" />}
      </Button>
      <ItemMenu menu={menu} title={group.name} />
    </div>
  );
}

/** What Core says against a name stands under it, and what was typed stays. */
function NameField({
  name,
  action,
  group,
  disabled,
  onClose,
}: {
  name: string;
  action: string;
  /** What is saved with the name. */
  group: SaveGroup;
  disabled: boolean;
  onClose: (isSaved: boolean) => void;
}) {
  const gate = useContext(SessionGateContext);
  const [value, setValue] = useState(name);
  const [error, setError] = useState<unknown>();
  const [isPending, setIsPending] = useState(false);
  const next = value.trim();
  const save = async () => {
    if (!gate || isPending) return;
    setIsPending(true);
    setError(undefined);
    try {
      await gate.command({ type: "saveGroup", group: { ...group, name: next } });
      onClose(true);
    } catch (reason) {
      setError(reason);
    } finally {
      setIsPending(false);
    }
  };
  return (
    <form
      className="grid gap-1 py-1 pl-1"
      onSubmit={(event) => {
        event.preventDefault();
        if (next) void save();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        onClose(false);
      }}
    >
      <div data-nav-row className="flex gap-2">
        <Input
          autoFocus
          aria-label="Name of the group"
          aria-invalid={!!error || undefined}
          placeholder="Name, such as Living room"
          maxLength={60}
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
        <Button type="submit" disabled={disabled || isPending || !next}>
          {action}
        </Button>
      </div>
      <Problem error={error} />
    </form>
  );
}
