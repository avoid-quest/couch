import { queryOptions } from "@tanstack/react-query";

import type { AirPlayState } from "../../shared/airplay";
import type { LiveAudioSettings } from "../../shared/audio-settings";
import type { BluetoothState } from "../../shared/bluetooth";
import type { DisplayState } from "../../shared/display";
import type {
  LiveRelaySettings,
  LocalRelayState,
} from "../../shared/live-relay";
import type { SoundOutput, SoundProfile, SoundState } from "../../shared/sound";
import type { StartupState } from "../../shared/startup";
import { validStreamingCommunityOrigin } from "../../shared/streamingcommunity";
import { apiJson, type ApiCredentials } from "./client";

type SoundChoice =
  | { key: string; output: SoundOutput }
  | { key: string; profile: SoundProfile };
export type SoundView = SoundState & { choices: SoundChoice[] };
export function soundView(
  previous: SoundView | null | undefined,
  next: SoundState
): SoundView {
  const outputs = next.outputs.filter(
    (output) => output.availability !== "unavailable" && !output.testBlocked
  );
  const current = new Map<string, SoundChoice>([
    ...outputs.map(
      (output) =>
        [`output:${output.id}`, { key: `output:${output.id}`, output }] as const
    ),
    ...(next.profiles ?? [])
      .filter(
        (profile) =>
          profile.selectable &&
          profile.available &&
          !profile.active &&
          !(
            profile.bluetoothAddress &&
            outputs.some((output) => output.card === profile.card)
          )
      )
      .map((profile) => {
        const key = `profile:${profile.card}/${profile.id}`;
        return [key, { key, profile }] as const;
      }),
  ]);
  const choices = (previous?.choices ?? [])
    .flatMap((choice) => {
      const updated = current.get(choice.key);
      current.delete(choice.key);
      return updated ? [updated] : [];
    })
    .concat([...current.values()]);
  return { ...next, choices };
}

export const soundQuery = (credentials: ApiCredentials) =>
  queryOptions({
    queryKey: ["sound"],
    queryFn: async ({ client, queryKey, signal }) =>
      soundView(
        client.getQueryData<SoundView>(queryKey),
        await apiJson<SoundState>(credentials, "/api/sound", { signal })
      ),
    refetchInterval: (query) =>
      query.state.data?.test &&
      ["starting", "playing"].includes(query.state.data.test.status)
        ? 750
        : false,
    retry: false,
  });

export type ListedBluetoothState = Omit<BluetoothState, "devices"> & {
  devices: (BluetoothState["devices"][number] & { available: boolean })[];
};
export function bluetoothView(
  previous: ListedBluetoothState | null | undefined,
  next: BluetoothState,
  reset = false
): ListedBluetoothState {
  const devices = new Map(
    (previous?.devices ?? [])
      .filter((device) => !reset || device.paired)
      .map((device) => [
        device.address,
        { ...device, available: false, connected: false },
      ])
  );
  for (const device of next.devices)
    devices.set(device.address, { ...device, available: true });
  if (
    next.operation?.kind === "forget" &&
    next.operation.status === "finished" &&
    next.operation.device &&
    (previous?.operation?.id !== next.operation.id ||
      previous.operation.status !== "finished")
  )
    devices.delete(next.operation.device);
  return { ...next, devices: [...devices.values()] };
}

export const bluetoothQuery = (credentials: ApiCredentials) =>
  queryOptions({
    queryKey: ["bluetooth"],
    queryFn: async ({ client, queryKey, signal }) =>
      bluetoothView(
        client.getQueryData<ListedBluetoothState>(queryKey),
        await apiJson<BluetoothState>(credentials, "/api/bluetooth", { signal })
      ),
    refetchInterval: (query) =>
      query.state.data?.operation?.status === "running" ? 1_000 : false,
    retry: false,
  });

export const displayQuery = (credentials: ApiCredentials) =>
  queryOptions({
    queryKey: ["display"],
    queryFn: ({ signal }) =>
      apiJson<DisplayState>(credentials, "/api/display", { signal }),
    refetchInterval: (query) => (query.state.data?.preview ? 1_000 : false),
    retry: false,
  });

export const liveAudioSettingsQuery = (credentials: ApiCredentials) =>
  queryOptions({
    queryKey: ["settings", "live-audio"],
    queryFn: ({ signal }) =>
      apiJson<LiveAudioSettings>(credentials, "/api/settings/live-audio", {
        signal,
      }),
  });

export const startupQuery = (credentials: ApiCredentials) =>
  queryOptions({
    queryKey: ["settings", "startup"],
    queryFn: ({ signal }) =>
      apiJson<StartupState>(credentials, "/api/settings/startup", { signal }),
  });

export const streamingCommunityQuery = (credentials: ApiCredentials) =>
  queryOptions({
    queryKey: ["settings", "streaming-community"],
    queryFn: async ({ signal }) => {
      const { origin } = await apiJson<{ origin?: string }>(
        credentials,
        "/api/settings/streamingcommunity",
        { signal }
      );
      if (!validStreamingCommunityOrigin(origin))
        throw new Error("Couch didn't send its address.");
      return { origin: origin! };
    },
  });

export const originDomainQuery = (
  credentials: ApiCredentials,
  urls: string[]
) =>
  queryOptions({
    queryKey: ["settings", "origin-domain", urls],
    queryFn: ({ signal }) =>
      apiJson<{ domain: string; suggested?: string }>(
        credentials,
        "/api/settings/origin-domain",
        {
          signal,
        }
      ),
  });

export const lanHttpQuery = (credentials: ApiCredentials) =>
  queryOptions({
    queryKey: ["devices", "http"],
    queryFn: ({ signal }) =>
      apiJson<{ enabled: boolean }>(credentials, "/api/settings/http", {
        signal,
      }),
  });

export const liveRelayQuery = (credentials: ApiCredentials) =>
  queryOptions({
    queryKey: ["live-relay"],
    queryFn: () =>
      apiJson<LiveRelaySettings>(credentials, "/api/settings/live-relay"),
    retry: false,
  });

export const airplayQuery = (credentials: ApiCredentials) =>
  queryOptions({
    queryKey: ["airplay"],
    queryFn: () => apiJson<AirPlayState>(credentials, "/api/settings/airplay"),
    refetchInterval: (query) => (query.state.data?.enabled ? 2000 : false),
    retry: false,
  });

export const localRelayQuery = (credentials: ApiCredentials) =>
  queryOptions({
    queryKey: ["local-relay"],
    queryFn: () =>
      apiJson<LocalRelayState>(credentials, "/api/settings/live-relay/local"),
    refetchInterval: (query) => (query.state.data?.enabled ? 1000 : false),
    retry: false,
  });
