import {
  Button,
  Empty,
  EmptyDescription,
  EmptyHeader,
  Input,
  Confirm,
} from "@avoid.quest/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Laptop, MonitorSmartphone, Plus, Smartphone, Tv } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type SubmitEvent,
  type ReactNode,
  useEffectEvent,
} from "react";

import { ApiError, apiSend, type ApiCredentials } from "@/api/client";
import { claimCodeQuery, devicesQuery } from "@/api/devices";
import { SettingsRowsSkeleton } from "@/components/LoadingMedia";
import { PairingDialog } from "@/components/PairingDialog";
import { DidntLoad, NotSaved, Problem } from "@/components/Problem";
import { RowOptions } from "@/components/RowMenu";
import { SettingsRow, SettingsSection } from "@/components/SettingsRow";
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
import { settingsPages } from "../../../../shared/settings-pages";
import { SavedField } from "../SavedField";
import { isToldAt } from "./device-change";

function DeviceName({
  kind,
  online,
  children,
}: {
  kind: "tv" | "computer" | "phone" | null;
  online: boolean;
  children: ReactNode;
}) {
  const Icon =
    kind === "tv"
      ? Tv
      : kind === "computer"
        ? Laptop
        : kind === "phone"
          ? Smartphone
          : MonitorSmartphone;
  return (
    <span className="flex min-w-0 items-center gap-2">
      <Icon
        aria-hidden="true"
        className={cn("size-4 shrink-0", !online && "text-muted-foreground")}
      />
      <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
    </span>
  );
}

const idsOf = (list: Device[]) => list.map(({ id }) => id);

export function DevicesSettings({
  credentials,
  connected,
  urls,
  identity,
  remoteControlEnabled,
  lanError,
  administratorClaimed,
  hostName = "Couch",
  online = new Set(),
  tvs = new Set(),
  hostTv = false,
  pairing,
  onPairingShown,
}: {
  credentials: ApiCredentials;
  connected: boolean;
  urls: string[];
  identity: DeviceIdentity;
  remoteControlEnabled: boolean;
  lanError?: string | null;
  administratorClaimed: boolean;
  hostName?: string;
  online?: ReadonlySet<string>;
  tvs?: ReadonlySet<string>;
  hostTv?: boolean;
  pairing: boolean;
  onPairingShown: () => void;
}) {
  const queryClient = useQueryClient();
  const selfId = identity.device?.id;
  const host = identity.authority === "host";
  const manager = identity.authority === "administrator" || host;
  const devices = useQuery({
    ...devicesQuery(credentials),
    enabled: connected,
  });
  const paired = devices.data?.some((device) => device.role !== "host");
  const setupCode = useQuery({
    ...claimCodeQuery(credentials),
    enabled:
      connected &&
      remoteControlEnabled &&
      host &&
      !administratorClaimed &&
      !!paired,
  });
  const [code, setCode] = useState("");
  const [pairingOpen, setPairingOpen] = useState(pairing);
  const [removing, setRemoving] = useState<Device[]>([]);
  const pairingRef = useRef<HTMLButtonElement>(null);
  const pairUrl = urls[0];
  if (pairing && !pairingOpen) setPairingOpen(true);
  const forgetPairing = useEffectEvent(onPairingShown);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The address asks for this once, and the router forgets it.
  useEffect(() => {
    if (pairing) forgetPairing();
  }, [pairing]);
  const refreshDevices = () =>
    queryClient.invalidateQueries({
      queryKey: devicesQuery(credentials).queryKey,
    });
  const claiming = useMutation({
    mutationFn: (value: string) =>
      apiSend(credentials, "/api/devices/claim", { code: value }),
    onSuccess: refreshDevices,
  });
  const deviceChange = useMutation({
    mutationFn: async ({
      targets,
      action,
    }: {
      targets: Device[];
      action: "role" | "remove";
    }) => {
      await inOrder(targets, (target) =>
        action === "role"
          ? apiSend(credentials, `/api/devices/${target.id}/role`, {
              role:
                target.role === "administrator"
                  ? "controller"
                  : "administrator",
            })
          : apiSend(
              credentials,
              `/api/devices/${target.id}`,
              undefined,
              "DELETE"
            ).catch((error: unknown) => {
              if (!(error instanceof ApiError && error.status === 404))
                throw error;
            })
      );
    },
    onSettled: refreshDevices,
  });
  const stale = staleDuplicates(devices.data ?? [], online, selfId);
  const problem = (row: Device[]) =>
    isToldAt(
      idsOf(row),
      idsOf(deviceChange.variables?.targets ?? []),
      idsOf(stale)
    ) && <NotSaved save={deviceChange} />;
  const pending = deviceChange.isPending;
  const act = (targets: Device[], action: "role" | "remove") => {
    if (!pending && targets.length) deviceChange.mutate({ targets, action });
  };
  const isOnline = (device: Device) => online.has(device.id);
  const kind = (device: Device) =>
    tvs.has(device.id) || (device.role === "host" && hostTv)
      ? ("tv" as const)
      : device.role === "host"
        ? ("computer" as const)
        : device.id === selfId
          ? isTouch()
            ? ("phone" as const)
            : ("computer" as const)
          : null;
  function claim(event: SubmitEvent) {
    event.preventDefault();
    if (!claiming.isPending) claiming.mutate(code.trim());
  }

  return (
    <>
      <SettingsSection data-devices>
        {manager && (
          <div
            data-setting="Pair a device"
            className="mt-0! flex flex-wrap items-center gap-x-4 gap-y-2 pt-1 pb-3"
          >
            <Button
              ref={pairingRef}
              data-page-first
              disabled={!connected || !pairUrl || !remoteControlEnabled}
              onClick={() => setPairingOpen(true)}
            >
              <Plus aria-hidden="true" />
              Pair a device
            </Button>
            {!remoteControlEnabled || !pairUrl ? (
              <p className="text-meta text-muted-foreground text-pretty">
                {!remoteControlEnabled
                  ? "First turn on Share on network, in"
                  : `${lanError ?? "This Couch has no address on your network yet."} More in`}{" "}
                <Link
                  to={settingsPages.network.path}
                  className="text-foreground underline underline-offset-4"
                >
                  Network
                </Link>
                .
              </p>
            ) : (
              host &&
              !administratorClaimed &&
              paired === false && (
                <p className="text-meta text-muted-foreground">
                  The first device you pair becomes the admin.
                </p>
              )
            )}
          </div>
        )}
        {manager && (
          <PairingDialog
            credentials={credentials}
            urls={urls}
            connected={connected}
            open={pairingOpen && remoteControlEnabled}
            onOpenChange={setPairingOpen}
            openerRef={pairingRef}
          />
        )}
        {manager && !host && (
          <SavedField
            id="couch-name"
            label="Name of this Couch"
            value={hostName}
            disabled={!connected}
            onSave={(name) =>
              apiSend(credentials, "/api/settings", { name }).then(
                refreshDevices
              )
            }
          />
        )}
        {devices.isSuccess &&
          !devices.data.some((device) => device.role === "host") && (
            <SettingsRow
              label={
                <DeviceName kind={hostTv ? "tv" : "computer"} online>
                  {hostName}
                </DeviceName>
              }
              description="Runs this Couch"
            />
          )}
        {devices.isPending ? (
          <SettingsRowsSkeleton />
        ) : devices.isError ? (
          <DidntLoad
            title="The devices didn't load"
            error={devices.error}
            onRetry={devices.refetch}
          />
        ) : !devices.data.length ? (
          <Empty>
            <EmptyHeader>
              <EmptyDescription>
                No devices yet. Use Pair a device to connect one.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <>
            {devices.data.map((device) => (
              <SettingsRow
                key={device.id}
                data-device={device.id}
                data-stale={stale.includes(device) || undefined}
                label={
                  <DeviceName
                    kind={kind(device)}
                    online={device.role === "host" || isOnline(device)}
                  >
                    {device.name}
                  </DeviceName>
                }
                description={
                  device.role === "host"
                    ? "Runs this Couch"
                    : [
                        device.id === selfId && lineStart(thisDevice()),
                        device.role === "administrator" && "Admin",
                        isOnline(device)
                          ? "Online"
                          : device.lastSeenAt
                            ? `Seen ${formatSeen(device.lastSeenAt)}`
                            : "Never seen",
                        stale.includes(device) && "Older duplicate",
                      ]
                        .filter(Boolean)
                        .join(", ")
                }
                problem={problem([device])}
              >
                {manager &&
                  device.role !== "host" &&
                  device.id !== selfId &&
                  (stale.includes(device) ? (
                    <Button
                      variant="secondary"
                      disabled={pending}
                      onClick={() => setRemoving([device])}
                    >
                      Forget
                    </Button>
                  ) : (
                    <RowOptions
                      title={device.name}
                      disabled={pending}
                      actions={[
                        {
                          label:
                            device.role === "administrator"
                              ? "Remove admin"
                              : "Make admin",
                          run: () => act([device], "role"),
                        },
                        { label: "Forget", run: () => setRemoving([device]) },
                      ]}
                    />
                  ))}
              </SettingsRow>
            ))}
            {manager && stale.length > 1 && (
              <SettingsRow
                label="Older duplicates"
                description={`${stale.length} offline devices share a name with a newer one.`}
                problem={problem(stale)}
              >
                <Button
                  variant="secondary"
                  disabled={pending}
                  onClick={() => setRemoving(stale)}
                >
                  Forget all
                </Button>
              </SettingsRow>
            )}
          </>
        )}
      </SettingsSection>
      {host && remoteControlEnabled && !administratorClaimed && paired && (
        <SettingsSection
          title="Make a device the admin"
          description="Enter this one-time code on a paired device."
          data-administrator-setup
        >
          <div className="flex min-w-0 flex-col gap-1">
            {setupCode.isPending ? (
              <SettingsRowsSkeleton />
            ) : setupCode.isError || !setupCode.data || !pairUrl ? (
              <DidntLoad
                title="The admin code didn't load"
                error={setupCode.error}
                onRetry={setupCode.refetch}
              />
            ) : (
              <>
                <p
                  className="text-page font-semibold break-all tabular-nums"
                  data-administrator-code
                >
                  {setupCode.data.code}
                </p>
                <a
                  data-text-link
                  className="text-muted-foreground hover:text-foreground text-sm break-all underline underline-offset-4"
                  href={pairUrl}
                >
                  {pairUrl}
                </a>
              </>
            )}
          </div>
        </SettingsSection>
      )}
      {identity.authority === "controller" && identity.claimAvailable && (
        <SettingsSection data-admin-claim>
          <SettingsRow
            label="Admin code"
            htmlFor="administrator-code"
            description={`Shown on ${hostName} in Settings → Devices.`}
            problem={
              <Problem
                id="administrator-code-problem"
                what="Couldn't make you admin."
                error={claiming.error}
              />
            }
          >
            <form
              className="flex w-full flex-wrap items-center gap-2"
              onSubmit={claim}
            >
              <Input
                id="administrator-code"
                className="min-w-0 flex-1"
                value={code}
                onChange={(event) => setCode(event.target.value)}
                pattern="[0-9]{10}|[a-fA-F0-9]{32,256}"
                maxLength={256}
                required
                disabled={claiming.isPending}
                aria-invalid={claiming.isError}
                aria-describedby={
                  claiming.isError ? "administrator-code-problem" : undefined
                }
              />
              <Button
                type="submit"
                disabled={
                  claiming.isPending ||
                  !/^(?:\d{10}|[a-f\d]{32,256})$/iu.test(code.trim())
                }
              >
                {claiming.isPending ? "Checking…" : "Become admin"}
              </Button>
            </form>
          </SettingsRow>
        </SettingsSection>
      )}
      <Confirm
        open={removing.length > 0}
        title={
          removing.length > 1
            ? `Forget ${removing.length} older duplicates?`
            : `Forget ${removing[0]?.name}?`
        }
        description={
          removing.length > 1
            ? "They will need to pair again."
            : "It will need to pair again."
        }
        verb="Forget"
        destructive
        onCancel={() => setRemoving([])}
        onConfirm={() => {
          setRemoving([]);
          act(removing, "remove");
        }}
      />
    </>
  );
}
