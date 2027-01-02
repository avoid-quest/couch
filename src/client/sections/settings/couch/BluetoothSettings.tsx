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
} from "@/api/settings";
import { SettingsRowsSkeleton } from "@/components/LoadingMedia";
import { DidntLoad, Problem } from "@/components/Problem";
import { RowOptions } from "@/components/RowMenu";
import { SettingsRow, SettingsSection } from "@/components/SettingsRow";
import { ignore } from "@/ignore";
import { useLatest } from "@/latest";

import type {
  BluetoothAction,
  BluetoothState,
} from "../../../../shared/bluetooth";
import { createId } from "../../../session/session";

type Change = (action: Omit<BluetoothAction, "owner">) => void;

export function BluetoothSettings({
  credentials,
  connected,
}: {
  credentials: ApiCredentials;
  connected: boolean;
}) {
  const queryClient = useQueryClient();
  const bluetooth = useQuery({
    ...bluetoothQuery(credentials),
    enabled: connected,
  });
  const sound = useQuery({ ...soundQuery(credentials), enabled: connected });
  const [forgetting, setForgetting] = useState<{
    address: string;
    name: string;
  } | null>(null);
  const [operation, setOperation] = useState<string | null>(null);
  const latestOperation = useLatest(operation);
  const state = connected ? (bluetooth.data ?? null) : null;
  const send = (action: Omit<BluetoothAction, "owner">) =>
    apiSend<BluetoothState>(credentials, "/api/bluetooth", { action });
  const mutation = useMutation({
    mutationFn: async (action: Omit<BluetoothAction, "owner">) => {
      if (
        action.device &&
        state?.operation?.kind === "scan" &&
        state.operation.status === "running" &&
        state.operation.id === operation
      )
        await send({ op: "cancel", token: state.operation.id });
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
  const pending = mutation.isPending;
  const problem = (
    <Problem what="Bluetooth couldn't do this." error={mutation.error} />
  );
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Core stops searching for a page that is gone.
  useEffect(
    () => () => {
      if (latestOperation.current)
        void apiFetch(credentials, "/api/bluetooth", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          keepalive: true,
          body: JSON.stringify({
            action: { op: "cancel", token: latestOperation.current },
          }),
        }).catch(ignore);
    },
    [credentials, latestOperation]
  );

  const change: Change = (action) => {
    if (connected && !pending) mutation.mutate(action);
  };
  const current = state?.operation;
  const active = current?.status === "running";
  const own = current?.id === operation;
  const searching = active && current?.kind === "scan";
  const deviceDisabled =
    !connected ||
    state?.adapter !== "available" ||
    pending ||
    (active && !(own && searching));
  const status = !current
    ? null
    : active
      ? !own
        ? "Another device is using Bluetooth."
        : searching
          ? "Searching…"
          : current.message || "Connecting…"
      : current.message ||
        (current.kind === "scan" ? "Search done." : "Device updated.");

  return (
    <>
      <SettingsSection title="Bluetooth">
        {state?.adapter === "off" && (
          <SettingsRow label="Off" problem={problem}>
            <Button
              disabled={!connected || pending || active}
              onClick={() => change({ op: "power" })}
            >
              Turn on
            </Button>
          </SettingsRow>
        )}
        {state?.adapter === "available" && (
          <SettingsRow
            label="Add a device"
            description="Put your device in pairing mode, then Search."
            problem={!mutation.variables?.device && problem}
          >
            <Button
              variant="secondary"
              disabled={
                !connected || pending || (active && !(own && searching))
              }
              onClick={() =>
                change(
                  own && searching
                    ? { op: "cancel", token: current.id }
                    : { op: "scan" }
                )
              }
            >
              {searching && own ? "Stop" : "Search"}
            </Button>
          </SettingsRow>
        )}
        {state?.adapter === "absent" && (
          <Problem error="This computer has no Bluetooth." />
        )}
        {state?.adapter === "blocked" && (
          <Problem error="Bluetooth is blocked. Turn off airplane mode." />
        )}
        {!state && connected && !bluetooth.error && <SettingsRowsSkeleton />}
        {status && (
          <output className="flex flex-wrap items-center gap-3 text-sm">
            {active && <Spinner />}
            <span className="text-muted-foreground">{status}</span>
            {active && own && !searching && (
              <Button
                variant="secondary"
                disabled={!connected || pending}
                onClick={() => change({ op: "cancel", token: current.id })}
              >
                Cancel
              </Button>
            )}
          </output>
        )}
        {state?.adapter === "available" && state.devices.length === 0 && (
          <Empty>
            <EmptyHeader>
              <EmptyDescription>
                {active ? "No devices found yet." : "No devices yet."}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
        {state?.adapter === "available" &&
          state.devices.map((device) => {
            const outputs =
              sound.data?.outputs.filter(
                (output) => output.bluetoothAddress === device.address
              ) ?? [];
            const selected =
              sound.data?.routing?.selectedBluetoothAddress ===
                device.address ||
              outputs.some(
                (output) => output.id === sound.data?.routing?.selectedOutput
              );
            const twin = state.devices.some(
              (other) => other !== device && other.name === device.name
            );
            const label = [
              !device.available
                ? "Unavailable"
                : device.connected
                  ? "Connected"
                  : device.paired
                    ? "Paired"
                    : "Not paired",
              selected && "Sound output",
              twin && device.address,
            ]
              .filter(Boolean)
              .join(", ");
            const disabled = deviceDisabled || !device.available;
            return (
              <SettingsRow
                key={device.address}
                label={device.name}
                description={label}
                problem={
                  mutation.variables?.device === device.address && problem
                }
              >
                <Button
                  variant="secondary"
                  disabled={disabled}
                  aria-label={`${device.connected ? "Disconnect" : "Connect"} ${device.name}`}
                  onClick={() =>
                    device.connected
                      ? change({ op: "disconnect", device: device.address })
                      : change({
                          op: device.paired ? "connect" : "pair",
                          device: device.address,
                        })
                  }
                >
                  {device.connected ? "Disconnect" : "Connect"}
                </Button>
                {device.paired && (
                  <RowOptions
                    title={device.name}
                    disabled={disabled}
                    actions={[
                      {
                        label: "Forget",
                        run: () => setForgetting(device),
                      },
                    ]}
                  />
                )}
              </SettingsRow>
            );
          })}
        {bluetooth.error && (
          <DidntLoad
            title="Bluetooth didn't load"
            error={bluetooth.error}
            onRetry={bluetooth.refetch}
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
