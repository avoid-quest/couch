import { Button, Input } from "@avoid.quest/ui";
import { Check, MonitorSpeaker, Plus } from "lucide-react";
import { useContext, useLayoutEffect, useRef, useState } from "react";

import { PlaybackVolume } from "@/components/PlaybackTransport";
import { Problem } from "@/components/Problem";
import { ItemMenu, useItemMenu } from "@/components/RowMenu";
import { cn } from "@/lib/utils";
import { deviceId } from "@/session/device-id";
import { SessionGateContext } from "@/session/gate-context";
import {
  deviceLabel,
  groupAmong,
  groupOutputs,
  isNewGroup,
} from "@/session/play-ways";
import { thisDevice } from "@/session/presentation";

import type { Action, DeviceGroup } from "../../../shared/protocol";
import { pageLine, type MixerProps } from "./parts";

type SaveGroup = Extract<Action, { type: "saveGroup" }>["group"];

export function Groups({ state, connected, run }: MixerProps) {
  const groups = state.groups ?? [];
  const playing = (state.outputs ?? []).map((output) => output.deviceId);
  const outputs = playing.map((deviceId) => ({ deviceId }));
  const current = groupAmong(state, playing);
  const canSave = isNewGroup(state, playing);
  const grown = current && [
    ...current.outputs,
    ...outputs.filter(
      ({ deviceId: id }) => !current.outputs.some((own) => own.deviceId === id)
    ),
  ];
  const [naming, setNaming] = useState<{ id: string; isNew?: boolean }>();
  const list = useRef<HTMLElement>(null);
  const named = useRef<string>(undefined);
  const isSaved = useRef(false);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The focus goes to a group once Core has saved it and the page shows it.
  useLayoutEffect(() => {
    if (!named.current || naming) return;
    const row =
      list.current?.querySelector<HTMLElement>(
        `[data-group="${named.current}"] button`
      ) ?? list.current?.querySelector<HTMLElement>("[data-new-group]");
    row?.focus();
    if (row?.closest("[data-group]") || !isSaved.current)
      named.current = undefined;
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
                <PlaybackVolume
                  state={state}
                  connected={connected}
                  run={run}
                  showValue={false}
                />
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
            <Plus aria-hidden="true" className="text-muted-foreground size-5" />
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
    devices.filter((device) => device.online)
  );
  const remove = async () => {
    if (await run({ type: "removeGroup", id: group.id }))
      gate?.offerUndo("Group removed", () =>
        gate.command({ type: "saveGroup", group })
      );
  };
  const menu = useItemMenu([
    ...(grown
      ? [
          {
            label: `Save with these ${grown.length} devices`,
            run: () =>
              void run({
                type: "saveGroup",
                group: { id: group.id, outputs: grown },
              }),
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
          "min-w-0 flex-1 py-1.5 whitespace-normal aria-pressed:bg-transparent"
        )}
        disabled={!connected || !outputs.length || !state.outputs?.length}
        onClick={() => void run({ type: "arrange", outputs })}
      >
        <MonitorSpeaker aria-hidden="true" className="size-5 shrink-0" />
        <span className="grid min-w-0 flex-1">
          <span className="truncate">{group.name}</span>
          <span className="text-meta text-soft truncate">
            {outputs.length ? names.join(", ") : "Off"}
          </span>
        </span>
        {isCurrent && <Check aria-hidden="true" className="size-5 shrink-0" />}
      </Button>
      <ItemMenu menu={menu} title={group.name} />
    </div>
  );
}

function NameField({
  name,
  action,
  group,
  disabled,
  onClose,
}: {
  name: string;
  action: string;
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
    await gate
      .command({ type: "saveGroup", group: { ...group, name: next } })
      .then(
        () => onClose(true),
        (reason: unknown) => setError(reason)
      );
    setIsPending(false);
  };
  return (
    <form
      className="grid gap-1 py-1 pl-1"
      onSubmit={(event) => {
        event.preventDefault();
        if (next) void save();
      }}
    >
      <div
        role="presentation"
        data-nav-row
        className="flex gap-2"
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.stopPropagation();
          onClose(false);
        }}
      >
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
