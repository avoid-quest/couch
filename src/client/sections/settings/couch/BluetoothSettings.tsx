import {
  Button,
  Empty,
  EmptyDescription,
  EmptyHeader,
  Spinner,
  Confirm,
} from "@avoid.quest/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { apiFetch, apiSend, type ApiCredentials } from "@/api/client";
import {
  bluetoothQuery,
  bluetoothView,
  soundQuery,
  type ListedBluetoothState,
  type SoundView,
} from "@/api/settings";
import { SettingsRowsSkeleton } from "@/components/LoadingMedia";
import { DidntLoad, Problem } from "@/components/Problem";
import { RowOptions } from "@/components/RowMenu";
import { SettingsRow, SettingsSection } from "@/components/SettingsRow";
import { ignore } from "@/ignore";
import { useLatest } from "@/latest";

import type {
  BluetoothAction,
  BluetoothOperation,
  BluetoothState,
} from "../../../../shared/bluetooth";
import { createId } from "../../../session/session";

type Change = (action: Omit<BluetoothAction, "owner">) => void;
type Props = { credentials: ApiCredentials; connected: boolean };
type Device = ListedBluetoothState["devices"][number];

function useStopOnLeave(credentials: ApiCredentials, operation: string | null) {
  const latest = useLatest(operation);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Core stops searching for a page that is gone.
  useEffect(
    () => () => {
      if (latest.current)
        void apiFetch(credentials, "/api/bluetooth", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          keepalive: true,
          body: JSON.stringify({
            action: { op: "cancel", token: latest.current },
          }),
        }).catch(ignore);
    },
    [credentials, latest]
  );
}

function useBluetooth({ credentials, connected }: Props) {
  const queryClient = useQueryClient();
  const read = useQuery({ ...bluetoothQuery(credentials), enabled: connected });
  const [operation, setOperation] = useState<string | null>(null);
  const state = connected ? (read.data ?? null) : null;
  const current = state?.operation;
  const isActive = current?.status === "running";
  const isOwn = current?.id === operation;
  const isSearching = isActive && isOwn && current.kind === "scan";
  const send = (action: Omit<BluetoothAction, "owner">) =>
    apiSend<BluetoothState>(credentials, "/api/bluetooth", { action });
  const mutation = useMutation({
    mutationFn: async (action: Omit<BluetoothAction, "owner">) => {
      if (action.device && isSearching)
        await send({ op: "cancel", token: current.id });
      if (action.op !== "cancel") {
        action.token = createId().replace(
          /^(?<a>.{8})(?<b>.{4})(?<c>.{4})(?<d>.{4})(?<e>.{12})$/u,
          "$<a>-$<b>-$<c>-$<d>-$<e>"
        );
        setOperation(action.token);
      }
      return send(action);
    },
    onSuccess: (result, action) =>
      queryClient.setQueryData<ListedBluetoothState>(
        bluetoothQuery(credentials).queryKey,
        (previous) => bluetoothView(previous, result, action.op === "scan")
      ),
  });
  useStopOnLeave(credentials, operation);
  const isReady = connected && !mutation.isPending;
  const change: Change = (action) => {
    if (isReady) mutation.mutate(action);
  };
  return {
    read,
    state,
    current,
    isActive,
    isOwn,
    isSearching,
    isReady,
    isFree: isReady && (!isActive || isSearching),
    target: mutation.variables?.device,
    problem: (
      <Problem what="Bluetooth couldn't do this." error={mutation.error} />
    ),
    change,
  };
}
type Bluetooth = ReturnType<typeof useBluetooth>;

function toldOf({ kind, status, message }: BluetoothOperation, isOwn: boolean) {
  if (status !== "running")
    return message || (kind === "scan" ? "Search done." : "Device updated.");
  if (!isOwn) return "Another device is using Bluetooth.";
  return kind === "scan" ? "Searching…" : message || "Connecting…";
}

function Operation({
  current,
  bluetooth: { isActive, isOwn, isSearching, isReady, change },
}: {
  current: BluetoothOperation;
  bluetooth: Bluetooth;
}) {
  return (
    <output className="flex flex-wrap items-center gap-3 text-sm">
      {isActive && <Spinner />}
      <span className="text-muted-foreground">{toldOf(current, isOwn)}</span>
      {isActive && isOwn && !isSearching && (
        <Button
          variant="secondary"
          disabled={!isReady}
          onClick={() => change({ op: "cancel", token: current.id })}
        >
          Cancel
        </Button>
      )}
    </output>
  );
}

function SearchRow({
  bluetooth: { current, isSearching, isFree, target, problem, change },
}: {
  bluetooth: Bluetooth;
}) {
  return (
    <SettingsRow
      label="Add a device"
      description="Put your device in pairing mode, then Search."
      problem={!target && problem}
    >
      <Button
        variant="secondary"
        disabled={!isFree}
        onClick={() =>
          change(
            isSearching ? { op: "cancel", token: current?.id } : { op: "scan" }
          )
        }
      >
        {isSearching ? "Stop" : "Search"}
      </Button>
    </SettingsRow>
  );
}

function stateOf({ available, connected, paired }: Device) {
  if (!available) return "Unavailable";
  if (connected) return "Connected";
  return paired ? "Paired" : "Not paired";
}
const isHeardFrom = ({ address }: Device, sound?: SoundView) =>
  sound?.routing?.selectedBluetoothAddress === address ||
  sound?.outputs.some(
    ({ id, bluetoothAddress }) =>
      bluetoothAddress === address && id === sound.routing?.selectedOutput
  );

function DeviceRow({
  device,
  description,
  bluetooth: { isFree, target, problem, change },
  onForget,
}: {
  device: Device;
  description: string;
  bluetooth: Bluetooth;
  onForget: () => void;
}) {
  const { address, name, available, connected, paired } = device;
  const disabled = !isFree || !available;
  const verb = connected ? "Disconnect" : "Connect";
  const pairing = paired ? "connect" : "pair";
  return (
    <SettingsRow
      label={name}
      description={description}
      problem={target === address && problem}
    >
      <Button
        variant="secondary"
        disabled={disabled}
        aria-label={`${verb} ${name}`}
        onClick={() =>
          change({ op: connected ? "disconnect" : pairing, device: address })
        }
      >
        {verb}
      </Button>
      {paired && (
        <RowOptions
          title={name}
          disabled={disabled}
          actions={[{ label: "Forget", run: onForget }]}
        />
      )}
    </SettingsRow>
  );
}

const unusable = {
  absent: "This computer has no Bluetooth.",
  blocked: "Bluetooth is blocked. Turn off airplane mode.",
};

export function BluetoothSettings({ credentials, connected }: Props) {
  const bluetooth = useBluetooth({ credentials, connected });
  const sound = useQuery({ ...soundQuery(credentials), enabled: connected });
  const [forgetting, setForgetting] = useState<Device | null>(null);
  const { read, state, current, isActive, isReady, problem, change } =
    bluetooth;
  const adapter = state?.adapter;
  const devices = adapter === "available" ? state?.devices : undefined;
  const describe = (device: Device) => {
    const isTwin = devices?.some(
      (other) => other !== device && other.name === device.name
    );
    return [
      stateOf(device),
      isHeardFrom(device, sound.data) && "Sound output",
      isTwin && device.address,
    ]
      .filter(Boolean)
      .join(", ");
  };
  return (
    <>
      <SettingsSection title="Bluetooth">
        {adapter === "off" && (
          <SettingsRow label="Off" problem={problem}>
            <Button
              disabled={!isReady || isActive}
              onClick={() => change({ op: "power" })}
            >
              Turn on
            </Button>
          </SettingsRow>
        )}
        {devices && <SearchRow bluetooth={bluetooth} />}
        {(adapter === "absent" || adapter === "blocked") && (
          <Problem error={unusable[adapter]} />
        )}
        {!state && connected && !read.error && <SettingsRowsSkeleton />}
        {current && <Operation current={current} bluetooth={bluetooth} />}
        {devices?.length === 0 && (
          <Empty>
            <EmptyHeader>
              <EmptyDescription>
                {isActive ? "No devices found yet." : "No devices yet."}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
        {devices?.map((device) => (
          <DeviceRow
            key={device.address}
            device={device}
            description={describe(device)}
            bluetooth={bluetooth}
            onForget={() => setForgetting(device)}
          />
        ))}
        {read.error && (
          <DidntLoad
            title="Bluetooth didn't load"
            error={read.error}
            onRetry={read.refetch}
          />
        )}
      </SettingsSection>
      <Confirm
        open={!!forgetting}
        title={`Forget ${forgetting?.name}?`}
        description="You'll need to pair it again."
        verb="Forget"
        destructive
        onCancel={() => setForgetting(null)}
        onConfirm={() => {
          setForgetting(null);
          if (forgetting) change({ op: "forget", device: forgetting.address });
        }}
      />
    </>
  );
}
