import {
  Button,
  Empty,
  EmptyDescription,
  EmptyHeader,
  Input,
  Confirm,
} from "@avoid.quest/ui";
import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from "@tanstack/react-query";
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

type Kind = "tv" | "computer" | "phone";
const icons = { tv: Tv, computer: Laptop, phone: Smartphone };

function DeviceName({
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
      <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
    </span>
  );
}

const idsOf = (list: Device[]) => list.map(({ id }) => id);

type Props = {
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
};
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

function usePairing(isAsked: boolean, onShown: () => void) {
  const [isOpen, setIsOpen] = useState(isAsked);
  if (isAsked && !isOpen) setIsOpen(true);
  const forgetPairing = useEffectEvent(onShown);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The address asks for this once, and the router forgets it.
  useEffect(() => {
    if (isAsked) forgetPairing();
  }, [isAsked]);
  return { isOpen, setIsOpen };
}

function useDeviceChange(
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

function useClaim(credentials: ApiCredentials, onSuccess: () => Promise<void>) {
  const [code, setCode] = useState("");
  const claiming = useMutation({
    mutationFn: (value: string) =>
      apiSend(credentials, "/api/devices/claim", { code: value }),
    onSuccess,
  });
  return { code, setCode, claiming };
}

function PairingHelp({
  isShared,
  hasAddress,
  lanError = null,
  isFirst,
}: {
  isShared: boolean;
  hasAddress: boolean;
  lanError?: string | null;
  isFirst: boolean;
}) {
  if (isShared && hasAddress)
    return (
      isFirst && (
        <p className="text-meta text-muted-foreground">
          The first device you pair becomes the admin.
        </p>
      )
    );
  const why = lanError ?? "This Couch has no address on your network yet.";
  return (
    <p className="text-meta text-muted-foreground text-pretty">
      {isShared ? `${why} More in` : "First turn on Share on network, in"}{" "}
      <Link
        to={settingsPages.network.path}
        className="text-foreground underline underline-offset-4"
      >
        Network
      </Link>
      .
    </p>
  );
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

function DeviceRows({
  devices: { isPending, isError, data, error, refetch },
  identity,
  isManager,
  online = new Set(),
  tvs = new Set(),
  hostTv = false,
  change: { changing, act },
  onForget,
}: Pick<Props, "identity" | "online" | "tvs" | "hostTv"> & {
  devices: UseQueryResult<Device[]>;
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

function AdminCode({
  setupCode: { isPending, data, error, refetch },
  url,
}: {
  setupCode: UseQueryResult<{ code: string }>;
  url?: string;
}) {
  if (isPending) return <SettingsRowsSkeleton />;
  if (error || !data || !url)
    return (
      <DidntLoad
        title="The admin code didn't load"
        error={error}
        onRetry={refetch}
      />
    );
  return (
    <>
      <p
        className="text-page font-semibold break-all tabular-nums"
        data-administrator-code
      >
        {data.code}
      </p>
      <a
        data-text-link
        className="text-muted-foreground hover:text-foreground text-sm break-all underline underline-offset-4"
        href={url}
      >
        {url}
      </a>
    </>
  );
}

function ClaimRow({
  hostName,
  claim: { code, setCode, claiming },
}: {
  hostName: string;
  claim: ReturnType<typeof useClaim>;
}) {
  const { isPending, isError } = claiming;
  const typed = code.trim();
  const isCode = /^(?:\d{10}|[a-f\d]{32,256})$/iu.test(typed);
  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (!isPending) claiming.mutate(typed);
  };
  return (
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
        onSubmit={submit}
      >
        <Input
          id="administrator-code"
          className="min-w-0 flex-1"
          value={code}
          onChange={(event) => setCode(event.target.value)}
          pattern="[0-9]{10}|[a-fA-F0-9]{32,256}"
          maxLength={256}
          required
          disabled={isPending}
          aria-invalid={isError}
          aria-describedby={isError ? "administrator-code-problem" : undefined}
        />
        <Button type="submit" disabled={isPending || !isCode}>
          {isPending ? "Checking…" : "Become admin"}
        </Button>
      </form>
    </SettingsRow>
  );
}

function PairRow({
  credentials,
  connected,
  urls,
  remoteControlEnabled,
  lanError,
  isFirst,
  pairing: { isOpen, setIsOpen },
}: Pick<
  Props,
  "credentials" | "connected" | "urls" | "remoteControlEnabled" | "lanError"
> & { isFirst: boolean; pairing: ReturnType<typeof usePairing> }) {
  const opener = useRef<HTMLButtonElement>(null);
  return (
    <>
      <div
        data-setting="Pair a device"
        className="mt-0! flex flex-wrap items-center gap-x-4 gap-y-2 pt-1 pb-3"
      >
        <Button
          ref={opener}
          data-page-first
          disabled={!connected || !urls[0] || !remoteControlEnabled}
          onClick={() => setIsOpen(true)}
        >
          <Plus aria-hidden="true" />
          Pair a device
        </Button>
        <PairingHelp
          isShared={remoteControlEnabled}
          hasAddress={!!urls[0]}
          lanError={lanError}
          isFirst={isFirst}
        />
      </div>
      <PairingDialog
        credentials={credentials}
        urls={urls}
        connected={connected}
        open={isOpen && remoteControlEnabled}
        onOpenChange={setIsOpen}
        openerRef={opener}
      />
    </>
  );
}

function ForgetConfirm({
  devices,
  onClose,
  onForget,
}: {
  devices: Device[];
  onClose: () => void;
  onForget: () => void;
}) {
  const isSeveral = devices.length > 1;
  return (
    <Confirm
      open={devices.length > 0}
      title={
        isSeveral
          ? `Forget ${devices.length} older duplicates?`
          : `Forget ${devices[0]?.name}?`
      }
      description={
        isSeveral
          ? "They will need to pair again."
          : "It will need to pair again."
      }
      verb="Forget"
      destructive
      onCancel={onClose}
      onConfirm={() => {
        onClose();
        onForget();
      }}
    />
  );
}

export function DevicesSettings({
  credentials,
  connected,
  urls,
  identity,
  remoteControlEnabled,
  lanError,
  administratorClaimed,
  hostName = "Couch",
  online,
  tvs,
  hostTv = false,
  pairing,
  onPairingShown,
}: Props) {
  const queryClient = useQueryClient();
  const isHost = identity.authority === "host";
  const isManager = isHost || identity.authority === "administrator";
  const devices = useQuery({
    ...devicesQuery(credentials),
    enabled: connected,
  });
  const hasPaired = devices.data?.some((device) => device.role !== "host");
  const lacksAdmin = isHost && !administratorClaimed;
  const isSettingUp = lacksAdmin && remoteControlEnabled && !!hasPaired;
  const setupCode = useQuery({
    ...claimCodeQuery(credentials),
    enabled: connected && isSettingUp,
  });
  const refresh = () =>
    queryClient.invalidateQueries({
      queryKey: devicesQuery(credentials).queryKey,
    });
  const change = useDeviceChange(credentials, refresh);
  const claim = useClaim(credentials, refresh);
  const pairingDialog = usePairing(pairing, onPairingShown);
  const [removing, setRemoving] = useState<Device[]>([]);
  return (
    <>
      <SettingsSection data-devices>
        {isManager && (
          <PairRow
            credentials={credentials}
            connected={connected}
            urls={urls}
            remoteControlEnabled={remoteControlEnabled}
            lanError={lanError}
            isFirst={lacksAdmin && hasPaired === false}
            pairing={pairingDialog}
          />
        )}
        {isManager && !isHost && (
          <SavedField
            id="couch-name"
            label="Name of this Couch"
            value={hostName}
            disabled={!connected}
            onSave={(name) =>
              apiSend(credentials, "/api/settings", { name }).then(refresh)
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
        <DeviceRows
          devices={devices}
          identity={identity}
          isManager={isManager}
          online={online}
          tvs={tvs}
          hostTv={hostTv}
          change={change}
          onForget={setRemoving}
        />
      </SettingsSection>
      {isSettingUp && (
        <SettingsSection
          title="Make a device the admin"
          description="Enter this one-time code on a paired device."
          data-administrator-setup
        >
          <div className="flex min-w-0 flex-col gap-1">
            <AdminCode setupCode={setupCode} url={urls[0]} />
          </div>
        </SettingsSection>
      )}
      {identity.authority === "controller" && identity.claimAvailable && (
        <SettingsSection data-admin-claim>
          <ClaimRow hostName={hostName} claim={claim} />
        </SettingsSection>
      )}
      <ForgetConfirm
        devices={removing}
        onClose={() => setRemoving([])}
        onForget={() => change.act(removing, "remove")}
      />
    </>
  );
}
