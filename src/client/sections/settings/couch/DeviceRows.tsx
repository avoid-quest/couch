import { Button, Empty, EmptyDescription, EmptyHeader } from "@avoid.quest/ui";
import { useMutation, type UseQueryResult } from "@tanstack/react-query";
import { Laptop, MonitorSmartphone, Smartphone, Tv } from "lucide-react";
import type { ReactNode } from "react";

import { ApiError, apiSend, type ApiCredentials } from "@/api/client";
import { SettingsRowsSkeleton } from "@/components/LoadingMedia";
import { DidntLoad, NotSaved } from "@/components/Problem";
import { RowOptions } from "@/components/RowMenu";
import { SettingsRow } from "@/components/SettingsRow";
import { inOrder } from "@/in-order";
import { cn } from "@/lib/utils";
import { lineStart } from "@/session/play-ways";
import { isTouch, thisDevice } from "@/session/presentation";
import { formatSeen } from "@/time-format";

import {
  staleDuplicates,
  type Device,
  type DeviceIdentity,
} from "../../../../shared/devices";
import { isToldAt } from "./device-change";

type Kind = "tv" | "computer" | "phone";
const icons = { tv: Tv, computer: Laptop, phone: Smartphone };

export function DeviceName({
  kind,
  online,
  children,
}: {
  kind?: Kind;
  online: boolean;
  children: ReactNode;
}) {
  const Icon = kind ? icons[kind] : MonitorSmartphone;
  return (
    <span className="flex min-w-0 items-center gap-2">
      <Icon
        aria-hidden="true"
        className={cn("size-4 shrink-0", !online && "text-muted-foreground")}
      />
      <span className="min-w-0 wrap-anywhere">{children}</span>
    </span>
  );
}

const idsOf = (list: Device[]) => list.map(({ id }) => id);

type Change = { targets: Device[]; action: "role" | "remove" };

async function forget(credentials: ApiCredentials, { id }: Device) {
  try {
    await apiSend(credentials, `/api/devices/${id}`, undefined, "DELETE");
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 404)) throw error;
  }
}
const changeRole = (credentials: ApiCredentials, { id, role }: Device) =>
  apiSend(credentials, `/api/devices/${id}/role`, {
    role: role === "administrator" ? "controller" : "administrator",
  });

export function useDeviceChange(
  credentials: ApiCredentials,
  onSettled: () => Promise<void>
) {
  const changing = useMutation({
    mutationFn: async ({ targets, action }: Change) => {
      const change = action === "role" ? changeRole : forget;
      await inOrder(targets, (target) => change(credentials, target));
    },
    onSettled,
  });
  const act = (targets: Device[], action: Change["action"]) => {
    if (!changing.isPending && targets.length)
      changing.mutate({ targets, action });
  };
  return { changing, act };
}

function seenOf({ lastSeenAt }: Device, isOnline: boolean) {
  if (isOnline) return "Online";
  return lastSeenAt ? `Seen ${formatSeen(lastSeenAt)}` : "Never seen";
}

function DeviceRow({
  device,
  kind,
  isSelf,
  isOnline,
  isStale,
  problem,
  children,
}: {
  device: Device;
  kind?: Kind;
  isSelf: boolean;
  isOnline: boolean;
  isStale: boolean;
  problem: ReactNode;
  children: ReactNode;
}) {
  const isHost = device.role === "host";
  const facts = [
    isSelf && lineStart(thisDevice()),
    device.role === "administrator" && "Admin",
    seenOf(device, isOnline),
    isStale && "Older duplicate",
  ];
  return (
    <SettingsRow
      data-device={device.id}
      data-stale={isStale || undefined}
      label={
        <DeviceName kind={kind} online={isHost || isOnline}>
          {device.name}
        </DeviceName>
      }
      description={
        isHost ? "Runs this Couch" : facts.filter(Boolean).join(", ")
      }
      problem={problem}
    >
      {children}
    </SettingsRow>
  );
}

function DeviceOptions({
  device,
  isStale,
  disabled,
  onRole,
  onForget,
}: {
  device: Device;
  isStale: boolean;
  disabled: boolean;
  onRole: () => void;
  onForget: () => void;
}) {
  if (isStale)
    return (
      <Button variant="secondary" disabled={disabled} onClick={onForget}>
        Forget
      </Button>
    );
  const isAdmin = device.role === "administrator";
  return (
    <RowOptions
      title={device.name}
      disabled={disabled}
      actions={[
        { label: isAdmin ? "Remove admin" : "Make admin", run: onRole },
        { label: "Forget", run: onForget },
      ]}
    />
  );
}

export function DeviceRows({
  devices: { isPending, isError, data, error, refetch },
  identity,
  isManager,
  online = new Set(),
  tvs = new Set(),
  hostTv = false,
  change: { changing, act },
  onForget,
}: {
  devices: UseQueryResult<Device[]>;
  identity: DeviceIdentity;
  online?: ReadonlySet<string>;
  tvs?: ReadonlySet<string>;
  hostTv?: boolean;
  isManager: boolean;
  change: ReturnType<typeof useDeviceChange>;
  onForget: (devices: Device[]) => void;
}) {
  if (isPending) return <SettingsRowsSkeleton />;
  if (isError)
    return (
      <DidntLoad
        title="The devices didn't load"
        error={error}
        onRetry={refetch}
      />
    );
  if (!data.length)
    return (
      <Empty>
        <EmptyHeader>
          <EmptyDescription>
            No devices yet. Use Pair a device to connect one.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  const selfId = identity.device?.id;
  const pending = changing.isPending;
  const stale = staleDuplicates(data, online, selfId);
  const problem = (row: Device[]) =>
    isToldAt(
      idsOf(row),
      idsOf(changing.variables?.targets ?? []),
      idsOf(stale)
    ) && <NotSaved save={changing} />;
  const kindOf = ({ id, role }: Device) => {
    const isHost = role === "host";
    if (tvs.has(id) || (isHost && hostTv)) return "tv";
    if (isHost) return "computer";
    if (id !== selfId) return undefined;
    return isTouch() ? "phone" : "computer";
  };
  return (
    <>
      {data.map((device) => {
        const isSelf = device.id === selfId;
        const isStale = stale.includes(device);
        return (
          <DeviceRow
            key={device.id}
            device={device}
            kind={kindOf(device)}
            isSelf={isSelf}
            isOnline={online.has(device.id)}
            isStale={isStale}
            problem={problem([device])}
          >
            {isManager && !isSelf && device.role !== "host" && (
              <DeviceOptions
                device={device}
                isStale={isStale}
                disabled={pending}
                onRole={() => act([device], "role")}
                onForget={() => onForget([device])}
              />
            )}
          </DeviceRow>
        );
      })}
      {isManager && stale.length > 1 && (
        <SettingsRow
          label="Older duplicates"
          description={`${stale.length} offline devices share a name with a newer one.`}
          problem={problem(stale)}
        >
          <Button
            variant="secondary"
            disabled={pending}
            onClick={() => onForget(stale)}
          >
            Forget all
          </Button>
        </SettingsRow>
      )}
    </>
  );
}
