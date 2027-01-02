import {
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from "node:crypto";
import { isIP } from "node:net";
import { hostname as machineName, networkInterfaces } from "node:os";
import { dirname, join } from "node:path";

import type { CompressorSettings } from "@avoid.quest/media/effects";
import { positionAt } from "@avoid.quest/media/sync";
import { pickImage } from "@avoid.quest/sources";
import { Predicate } from "effect";
import { SecureRandom } from "effect/crypto";

import type {
  UpdateAction,
  UpdateState,
  UpdateTarget,
} from "../shared/app-bridge";
import type { BluetoothAction, BluetoothState } from "../shared/bluetooth";
import { buildKey } from "../shared/build";
import { directUploadHeader } from "../shared/capture";
import {
  defaultDeviceSharing,
  type DeviceSharing,
} from "../shared/device-sharing";
import type { DeviceIdentity } from "../shared/devices";
import type { DisplayAction, DisplayState } from "../shared/display";
import { fxActive, type FxSettings } from "../shared/fx";
import type { HelperUpdates } from "../shared/helper-updates";
import {
  AIRPLAY_PUBLISHER,
  heldOutOf,
  liveTitle,
  type LiveSource,
} from "../shared/live-input";
import { audioExtensions, episodeSeries } from "../shared/media";
import { parsePlayOn, tabHeader, type PlayOutput } from "../shared/play-on";
import {
  playbackActionAllowed,
  playbackControls,
  playbackDelivery,
} from "../shared/playback-policy";
import {
  aliveMessage,
  type Action,
  type Domain,
  type Follow,
  type Output,
  type PlaybackActor,
  type PlaybackClock,
  type PlaybackCommand,
  type PlaybackSummary,
  type PlaysOn,
  type PlayerState,
  type QueueEntry,
  type ReceiverState,
  type ServerMessage,
  type SessionState,
} from "../shared/protocol";
import {
  providerForUrl,
  providerNames,
  spotifyLink,
  type ProviderId,
  type ProviderPage,
  type VideoQuality,
} from "../shared/providers";
import { queueCursorIndex, upcomingQueue } from "../shared/queue";
import { freshRadioProgramme } from "../shared/radio";
import { savedDomains } from "../shared/saved";
import { editOf, type SessionPart } from "../shared/session-parts";
import { heldBack, type Tone } from "../shared/tone";
import { TOO_LATE } from "../shared/undo";
import type { WatchingProfile } from "../shared/viewing";
import { createAirPlay } from "./airplay";
import { createAppearance } from "./appearance";
import { artworkResponse, currentPicture } from "./artwork";
import { bluetoothSettings } from "./bluetooth";
import { buildInfo } from "./build-info";
import { createCatalog, type Viewing } from "./catalog";
import { certificate } from "./certificate";
import { createContinuationResolver, nextEpisode } from "./continuation";
import { createContinue } from "./continue";
import {
  ControllerError,
  createDevices,
  json,
  settingField,
  failure,
  errorAnswer,
} from "./devices";
import { displaySettings } from "./display-settings";
import { createForLater } from "./for-later";
import { createFrontend } from "./frontend";
import { createHidden } from "./hidden";
import { hlsPreview } from "./hls-preview";
import { createHome } from "./home";
import {
  afterResponse,
  requestPeer,
  serve,
  type Listener,
  type Socket,
  type Upgrade,
} from "./http";
import { createSongIdentification } from "./identify-song";
import { createGuide } from "./iptv";
import { lanInterfacePriorities } from "./lan-interfaces";
import {
  createLanListener,
  httpOrigin,
  loopbackPeer,
  secureOrigin,
} from "./lan-listener";
import { systemLanNames } from "./lan-name";
import { createForwarder } from "./live-forward";
import { parseLiveRelay } from "./live-ice";
import { createLiveInputs } from "./live-input";
import { createLocalRelay } from "./live-relay";
import { createLiveStreams, type LiveRendition } from "./live-stream";
import { serveLiveStun } from "./live-stun";
import { logMediaDiagnostic, mediaAddress } from "./media-diagnostics";
import { UnavailableError } from "./media-errors";
import {
  ADMIN_ONLY,
  LIVE_AUDIENCE_ONLY,
  NO_LONGER_ADMIN,
  REMOTES_OFF,
  STORAGE_ERROR,
  VERSION_MISMATCH,
} from "./messages";
import { createMpv } from "./mpv";
import { createNewest } from "./newest";
import { createOftenPlayed } from "./often-played";
import { createPassThrough } from "./pass-through";
import { logPlaybackError, safePlaybackError } from "./playback-log";
import { playbackPreviewResponse } from "./playback-preview";
import { createPlaylists } from "./playlists";
import { playbackMediaId, ViewingError } from "./progress";
import { createProviderMetadata, providerMetadata } from "./provider-metadata";
import {
  createProviders,
  loadProviderList,
  startProviderList,
} from "./providers";
import { lookupPublic, PublicNetworkError } from "./public-network";
import { createRadio } from "./radio";
import { createRadioProgramme } from "./radio-programme";
import { createRadioSettings } from "./radio-settings";
import { createReleaseHistory } from "./release-notes";
import { createTvRemote } from "./remote";
import { createSaved, type Take } from "./saved";
import { createSendspin, type SyncedLoad } from "./sendspin";
import { sendspinGroup } from "./sendspin-group";
import { reportPlaybackFailure } from "./sentry";
import { seriesOfEntry } from "./series";
import { createSession, type MediaSource } from "./session";
import { SongRecognitionError } from "./song-recognition";
import { createSound } from "./sound";
import { createSoundRouting, soundRaised } from "./sound-routing";
import {
  audioInput,
  createSourcePreparation,
  prepareSource,
} from "./source-preparation";
import { createStartup } from "./startup";
import { openStore, type ProgressSnapshot } from "./store";
import { healStreamingCommunityOrigin } from "./streamingcommunity";
import { createStreamingCommunitySettings } from "./streamingcommunity-settings";
import { createSubtitles, subtitleSizeLimit } from "./subtitles";
import { createRepacks } from "./ts-repack";
import { createTvPairing } from "./tv-pairing";
import { createNativeUpdates } from "./updates-native";
import { updateSettings } from "./updates-settings";
import {
  parseCommand,
  parseLiveFailed,
  parseBehind,
  parseLiveSignal,
  parseLiveUploadFailed,
  parsePlayer,
} from "./validation";
import { inspectWebMedia, resolveWebMedia } from "./web-media";

type HubOptions = {
  hostname?: string;
  managedLan?: boolean;
  allowLanHttp?: boolean;
  onAddresses?: (urls: string[]) => void;
  port?: number;
  databasePath: string;
  hostToken: string;
  pairingCode?: string;
  remoteControlEnabled?: boolean;
  adminRecoveryCode?: string;
  nativeBluetooth?: (action: BluetoothAction) => Promise<BluetoothState>;
  nativeDisplay?: (action: DisplayAction) => Promise<DisplayState>;
  nativeUpdates?: (action: UpdateAction) => Promise<UpdateState>;
  helperUpdates?: {
    read(): Promise<HelperUpdates>;
    check(): Promise<HelperUpdates>;
  };
  nativeTvMode?: (enabled: boolean) => Promise<void>;
  native?: boolean;
  advertisedUrls?: string[];
  liveTurn?: RTCIceServer;
  relayExecutable?: string;
  airplayExecutable?: string;
  streamingCommunityFetch?: typeof fetch;
};

const validOriginDomain = (domain: string) =>
  domain.length <= 253 &&
  !isIP(domain) &&
  !/^\d+(?:\.\d+)*$/u.test(domain) &&
  domain
    .split(".")
    .every(
      (label) =>
        label.length <= 63 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/u.test(label)
    );
const originDomainUrl = (value: string, port: number, legacy = false) => {
  const match =
    // oxlint-disable-next-line require-unicode-regexp -- with it, ſ and the Kelvin sign count as s and k, and hosts with them would pass
    /^(?:http:\/\/)?(?<host>[a-z0-9-]+(?:\.[a-z0-9-]+)*)(?::(?<port>\d{1,5}))?\/?$/i.exec(
      value
    );
  if (
    !match ||
    !validOriginDomain(match[1]!.toLowerCase()) ||
    (match[2] && ![80, port].includes(Number(match[2])))
  )
    throw new ControllerError(
      "Enter an HTTP hostname, optionally with Couch's port, without a path."
    );
  const url = new URL(
    `http://${match[1]!.toLowerCase()}${match[2] ? `:${match[2]}` : legacy ? `:${port}` : ""}`
  );
  if (url.hostname !== match[1]!.toLowerCase())
    throw new ControllerError("Enter a DNS hostname for this computer.");
  return url.origin;
};
const LEAVING_MS = 5_000;
type SocketData = {
  trusted: boolean;
  tab: string | null;
  deviceId: string | null;
  vp9: boolean;
  edits: boolean;
  updates: boolean;
  sharing: DeviceSharing;
  quality?: VideoQuality;
  tv: boolean;
  origin: string;
  userAgent: string;
  authorize: () => void;
  window: number;
  count: number;
  moment: number;
  waits?: boolean;
  sendspin?: string;
  failedAt?: number;
  speedHold?: { playbackId: string; release: () => void };
  signaling?: {
    window: number;
    count: number;
    bytes: number;
    peers: Map<string, { descriptions: number; candidates: number }>;
  };
};
const providerListEntries = (
  page: ProviderPage,
  quality?: VideoQuality
): QueueEntry[] =>
  page.items.map((item) => ({
    id: SecureRandom.uuidV4Unsafe(),
    title: item.title,
    source: `web:${item.url}`,
    ...providerMetadata(item),
    ...(item.collection ? { collection: item.collection } : {}),
    ...(quality ? { quality } : {}),
    ...(item.duration === undefined ? {} : { duration: item.duration }),
  }));

export async function createHub(options: HubOptions) {
  if (options.hostToken.length < 32)
    throw new Error(
      "The private host token must contain at least 32 characters."
    );
  if (options.allowLanHttp && !options.managedLan)
    throw new Error("HTTP compatibility requires the managed LAN listener.");
  const suggestedNames =
    options.managedLan && options.advertisedUrls === undefined
      ? await systemLanNames()
      : [];
  const advertised = options.managedLan
    ? []
    : (options.advertisedUrls ?? []).map((value) => {
        const url = new URL(value);
        if (
          !["http:", "https:"].includes(url.protocol) ||
          url.username ||
          url.password ||
          url.pathname !== "/" ||
          url.search ||
          url.hash ||
          /[\s\\]/u.test(value)
        )
          throw new Error(
            "Advertised LAN addresses must be HTTP or HTTPS origins without credentials or paths."
          );
        return url.origin;
      });
  const store = openStore(
    options.databasePath,
    options.remoteControlEnabled ?? true
  );
  let allowLanHttp = store.allowLanHttp() ?? options.allowLanHttp ?? false;
  let savedRelay = store.liveRelay();
  const localRelay = createLocalRelay({
    executable: options.relayExecutable,
    enabled: !!options.managedLan && store.localRelayEnabled(),
    changed: () => publishIce(),
  });
  const externalRelay = () =>
    savedRelay === undefined ? (options.liveTurn ?? null) : savedRelay;
  const liveRelay = () =>
    localRelay.state().enabled ? localRelay.state().relay : externalRelay();
  const relaySettings = () => ({
    relay: externalRelay(),
    source:
      savedRelay === undefined
        ? options.liveTurn
          ? "environment"
          : "none"
        : "saved",
  });
  const iceServers = () => [
    ...(lan?.server?.stun && lan.network
      ? [{ urls: `stun:${lan.network.address}:${port}` }]
      : []),
    ...(liveRelay() ? [liveRelay()!] : []),
  ];
  const pairingCode = options.pairingCode ?? String(randomInt(100000, 1000000));
  const sendspin = createSendspin({
    serverId: store.installationId(),
    privateKey: store.sendspinPrivateKey(),
    name: store.installationName(),
    savedDelay: (id) => store.deviceSyncDelay(id),
    saveDelay: (id, delay) => store.saveDeviceSyncDelay(id, delay),
    admit: (id, loopback) =>
      id === store.hostDevice()?.id
        ? loopback &&
          (!systemAudio ||
            !servedBy(id)?.outputs.some(
              (output) => output.deviceId === id && output.sound
            ) ||
            !common.systemAudio?.error)
        : !!store.device(id) && store.remoteControlEnabled(),
    changed: (devices) => devicesChanged(devices),
    sourceFailed: (sourceId, error) => {
      logPlaybackError(sourceId, "Capture", undefined, error);
      for (const playback of all())
        if (sourceOf(playback) === sourceId) unavailable(playback, error);
      broadcast();
    },
  });
  const hostname = options.managedLan
    ? "127.0.0.1"
    : (options.hostname ?? "0.0.0.0");
  let lan:
    | ReturnType<typeof createLanListener<Listener & { stun?: boolean }>>
    | undefined;
  let lanError: string | null = null;
  let suggestedDomain = "";
  const originSettings = () => ({
    domain: store.originDomain(),
    suggested: suggestedDomain,
  });
  const addresses = new Set(["localhost", "127.0.0.1", "::1"]);
  const lanAddresses = new Set<string>();
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.address.includes("%")) continue;
      addresses.add(entry.address);
      if (!entry.internal) lanAddresses.add(entry.address);
    }
  }
  const urlFor = (address: string, port: number) =>
    `${address === "localhost" || loopbackPeer(address) ? "http" : "https"}://${address.includes(":") ? `[${address}]` : address}:${port}`;
  const tls = () => {
    const name = machineName().toLowerCase();
    const aliases = [
      store.originDomain(),
      ...(options.advertisedUrls ?? []),
    ].flatMap((value) => {
      try {
        return value
          ? [
              new URL(value.includes("://") ? value : `http://${value}`)
                .hostname,
            ]
          : [];
      } catch {
        return [];
      }
    });
    const ownAddresses = Object.values(networkInterfaces()).flatMap((entries) =>
      (entries ?? [])
        .filter((entry) => !entry.address.includes("%"))
        .map((entry) => entry.address)
    );
    return certificate(join(dirname(options.databasePath), "tls"), [
      ...new Set([
        "localhost",
        name,
        ...(name.includes(".") ? [] : [`${name}.local`]),
        ...ownAddresses,
        ...aliases,
        ...suggestedNames,
      ]),
    ]);
  };
  let closed = false;
  const shutdown = new AbortController();
  const inspections = new Map<string, AbortController>();
  const sockets = new Set<Socket<SocketData>>();
  const clientUpdates = new Map<
    Socket<SocketData>,
    ReturnType<typeof createNativeUpdates>
  >();
  const releaseHistory = createReleaseHistory();
  const updateSocket = (id: string) =>
    [...sockets].findLast(
      (socket) => socket.data.deviceId === id && clientUpdates.has(socket)
    );
  const updateTargets = (): UpdateTarget[] => [
    ...(options.nativeUpdates
      ? [
          {
            id: "host",
            name: store.installationName(),
            tv: process.env.COUCH_TV_PRESENTATION === "1",
          },
        ]
      : []),
    ...store.devices().flatMap((device) => {
      const socket = updateSocket(device.id);
      return socket
        ? [{ id: device.id, name: device.name, tv: socket.data.tv }]
        : [];
    }),
  ];
  const invokeUpdate = (action: UpdateAction, id: string) => {
    if (id === "host" && options.nativeUpdates)
      return options.nativeUpdates(action);
    const socket = updateSocket(id);
    if (!socket)
      return Promise.reject(
        new Error("That device is offline. Try again when it's back.")
      );
    return clientUpdates.get(socket)!.request(action);
  };
  const send = (socket: Socket<SocketData>, message: string) => {
    if (pending) flush();
    return socket.bufferedAmount > 4 * 1024 * 1024
      ? socket.terminate()
      : socket.send(message);
  };
  const publishIce = () => {
    if (closed) return;
    const message = JSON.stringify({
      type: "liveIceServers",
      iceServers: iceServers(),
    } satisfies ServerMessage);
    for (const socket of sockets) {
      try {
        socket.data.authorize();
      } catch {
        socket.close(4001, "Pair this device again.");
        continue;
      }
      send(socket, message);
    }
  };
  const streamingCommunitySettings = createStreamingCommunitySettings(store);
  const healStreamingCommunity = () =>
    healStreamingCommunityOrigin(
      store,
      shutdown.signal,
      options.streamingCommunityFetch
    );
  const startupOrigin = healStreamingCommunity();
  void startupOrigin.catch((reason: unknown) => {
    if (reason !== shutdown.signal.reason)
      console.error("Couch: StreamingCommunity address check failed.", reason);
  });
  const streamingCommunityOrigin = async (url: string) =>
    providerForUrl(url) === "streamingcommunity"
      ? healStreamingCommunity()
      : undefined;
  const startup = createStartup(async () => null);
  let soundRouting: ReturnType<typeof createSoundRouting> | undefined;
  const systemAudio = !!options.native && process.platform === "linux";
  const tvAppliance =
    (process.env.COUCH_TV_APPLIANCE ?? process.env.COUCH_TV_PRESENTATION) ===
    "1";
  let sound: ReturnType<typeof createSound> | undefined;
  let radioProgramme: ReturnType<typeof createRadioProgramme> | undefined;
  type TransportIntent = {
    paused?: boolean;
    position?: number;
    speed?: number;
  };
  type Playback = {
    id: string;
    session: ReturnType<typeof createSession>;
    outputs: Output[];
    mixTrim: number;
    compressor: CompressorSettings;
    fx: FxSettings;
    fxEdits?: number;
    trimActor?: string;
    privateTrims: Map<string, number>;
    renderer: Socket<SocketData> | null;
    carrying?: Socket<SocketData>;
    place?: { position: number; at: number };
    asked?: number;
    leaving?: { deviceId: string; end: () => void };
    next?: Socket<SocketData>;
    joining?: Output;
    state?: SessionState;
    createdFor?: PlaybackActor;
    synced?: ReturnType<typeof sendspin.group>;
    loaded?: Extract<PlaybackCommand, { type: "load" }>;
    media?: Pick<
      SyncedLoad,
      | "playbackId"
      | "source"
      | "audioSource"
      | "headers"
      | "live"
      | "mpegts"
      | "publicNetwork"
      | "liveSourceId"
      | "hasAudio"
      | "duration"
    > & { audioOnly?: boolean };
    resolved?: {
      playbackId: string;
      vp9: boolean;
      output?: { picture: boolean; sound: boolean };
      media: ReturnType<typeof resolveEntry>;
    };
    ahead?: {
      key: string;
      until: number;
      media: ReturnType<typeof resolveEntry>;
      next?: {
        playbackId: string;
        media?: MediaSource;
        pending: NonNullable<Playback["pending"]>;
      };
    };
    resolutions?: NonNullable<Playback["resolved"]>[];
    hostMpv?: Set<string>;
    screens: Map<
      Socket<SocketData>,
      {
        playbackId: string;
        generation?: number;
        error?: string;
        started?: boolean;
        playing?: boolean;
      }
    >;
    heard?: PlayerState;
    unmapped?: string;
    seen?: PlayerState;
    delivery?: string;
    pending?: {
      resolved: NonNullable<Playback["resolved"]>;
      media?: NonNullable<Playback["media"]>;
      generation?: number;
      moving?: symbol;
      tab: Socket<SocketData> | null | undefined;
    };
    groupPreparation?: {
      group: NonNullable<Playback["synced"]>;
      generation?: number;
      loaded: NonNullable<Playback["loaded"]>;
      transport: TransportIntent;
    };
    preview?: {
      resolved: NonNullable<Playback["resolved"]>;
      controller: AbortController;
    };
    choosing?: number;
    held?: Output;
    split?: Set<string>;
    entered?: () => void;
    generation?: number;
    moving?: symbol;
    resuming?: Promise<void>;
    inSync?: boolean;
    bufferFailure?: { playbackId: string; error: string };
    silenced?: Map<string, number>;
  };
  const playbacks = new Map<string, Playback>();
  const sourceOutput = (playback: Playback) =>
    playback.joining ??
    (grouped(playback)
      ? {
          picture: playback.outputs.some((output) => output.picture),
          sound: playback.outputs.some((output) => output.sound),
        }
      : playback.outputs[0]) ?? { picture: true, sound: true };
  const decidingTab = (playback: Playback) =>
    playback.renderer ??
    newest(
      (playback.outputs.find((output) => output.picture) ?? playback.outputs[0])
        ?.deviceId ?? ""
    );
  const coversOutput = (
    available: { picture: boolean; sound: boolean } | undefined,
    wanted: { picture: boolean; sound: boolean }
  ) =>
    (!wanted.picture || available?.picture !== false) &&
    (!wanted.sound || available?.sound !== false);
  const renewals = new WeakMap<
    Promise<unknown>,
    NonNullable<MediaSource["renewal"]>
  >();
  const reusable = (resolved: NonNullable<Playback["resolved"]>) =>
    !renewals.get(resolved.media)?.dead;
  const cachedResolution = (
    playback: Playback,
    playbackId: string,
    output: { picture: boolean; sound: boolean },
    tab?: Socket<SocketData> | null
  ) => {
    const resolved = playback.resolved;
    return resolved?.playbackId === playbackId &&
      reusable(resolved) &&
      (!tab || resolved.vp9 === tab.data.vp9) &&
      coversOutput(resolved.output, output)
      ? resolved
      : undefined;
  };
  const reported = new WeakSet<Error>();
  const sharedResolution = (
    playback: Playback,
    entry: QueueEntry,
    playbackId: string,
    output: { picture: boolean; sound: boolean },
    tab: Socket<SocketData> | null | undefined,
    signal: AbortSignal
  ) => {
    playback.resolutions = playback.resolutions?.filter(
      (item) => item.playbackId === playbackId
    );
    const found = [
      playback.resolved,
      playback.ahead?.next?.pending.resolved,
      ...(playback.resolutions ?? []),
    ].find(
      (item) =>
        item?.playbackId === playbackId &&
        reusable(item) &&
        (!tab || item.vp9 === tab.data.vp9) &&
        coversOutput(item.output, output)
    );
    if (found) return found;
    const resolved: NonNullable<Playback["resolved"]> = {
      playbackId,
      vp9: tab?.data.vp9 ?? true,
      output: { ...output },
      media: resolveEntry(entry, playbackId, signal, tab, playback, output),
    };
    (playback.resolutions ??= []).push(resolved);
    resolved.media.catch(
      () =>
        (playback.resolutions = playback.resolutions?.filter(
          (item) => item !== resolved
        ))
    );
    return resolved;
  };
  let mpvPlayback: Playback | null = null;
  const all = () => [...playbacks.values()];
  const hostId = () => store.hostDevice()?.id ?? "host";
  const deviceOf = (socket: Socket<SocketData>) =>
    socket.data.deviceId ?? hostId();
  const newest = (deviceId: string) =>
    [...sockets].findLast((socket) => deviceOf(socket) === deviceId);
  const nameOf = (deviceId: string) =>
    deviceId === AIRPLAY_PUBLISHER
      ? "AirPlay"
      : (playbackActor(deviceId === hostId() ? null : deviceId)?.name ??
        "A Device");
  const liveStreams = createLiveStreams({
    failed: (sourceId, error) => {
      live.upload(sourceId, false);
      log(`live ${sourceId.slice(0, 8)} buffered stream stopped: ${error}`);
      for (const playback of all()) {
        const { player } = stateOf(playback);
        const relayed =
          sourceOf(playback) === sourceId &&
          !playback.synced &&
          player.playbackId &&
          active(player.status)
            ? playback.outputs.filter((output) =>
                live.relayed(sourceId, output.deviceId)
              )
            : [];
        if (!relayed.length) continue;
        playback.bufferFailure = { playbackId: player.playbackId!, error };
        for (const output of relayed) {
          logPlaybackError(
            playback.id,
            `on ${nameOf(output.deviceId)}`,
            undefined,
            `Couch's buffered stream of this live input stopped: ${error}`
          );
          const tab = newest(output.deviceId);
          if (tab) send(tab, playerCommand({ type: "stop" }));
        }
        routeLive(playback, sourceId);
        if (!playback.renderer) unavailable(playback, error);
      }
      broadcast();
    },
  });
  const forwarder = createForwarder({
    executable: options.relayExecutable,
    iceServers: () =>
      localRelay.state().enabled || !externalRelay() ? [] : [externalRelay()!],
    signal: (peerId, signal) => live.forwarded(peerId, signal),
    failed: (peerId, error) =>
      liveFailed(live.unreachable(undefined, peerId), error),
  });
  const live = createLiveInputs<Socket<SocketData>>({
    deviceOf,
    nameOf,
    forwarder,
    reroute: (sourceId) => {
      log(
        `live ${sourceId.slice(0, 8)}: the share couldn't reach Couch's forwarding relay; viewers connect to the sharer.`
      );
      for (const playback of all())
        if (sourceOf(playback) === sourceId) reconcile(playback);
      broadcast();
    },
    send: (socket, message) => send(socket, JSON.stringify(message)),
    ended: (source, publisherName = nameOf(source.deviceId)) => {
      const sourceId = source.id;
      liveStreams.end(sourceId);
      sendspin.endSource(sourceId);
      for (const playback of all()) {
        const state = stateOf(playback);
        const affected = state.queue.some(
          (entry) => entry.liveSourceId === sourceId
        );
        if (
          state.queue.find(
            (entry) =>
              entry.id === (state.currentEntryId ?? state.queueCursorEntryId)
          )?.liveSourceId === sourceId
        ) {
          playback.session.notice(
            { deviceId: source.deviceId, name: publisherName },
            `${publisherName} stopped sharing.`,
            "sharing-stopped"
          );
          flush();
        }
        playback.session.endSource(sourceId);
        if (affected) settle(playback);
      }
    },
    changed: () => broadcast(),
  });
  const airplay = createAirPlay({
    executable: options.airplayExecutable,
    directory: join(dirname(options.databasePath), "airplay"),
    enabled: store.airplayEnabled(),
    network: () => store.remoteControlEnabled(),
    name: () => store.installationName(),
    identity: () => store.airplayIdentity(),
    log: (line) => log(line),
    changed: () => broadcast(),
    sessions: {
      started: (id, sender, timed) => {
        const source = {
          id,
          deviceId: AIRPLAY_PUBLISHER,
          name: `AirPlay · ${sender}`,
          kind: "airplay" as const,
          audio: true,
          video: false,
          audioDelivery: "pcm" as const,
          ...(timed ? { senderTimed: true } : {}),
        };
        live.host(source);
        sendspin.registerSource(id, source);
        const playback = createPlayback();
        const output = (playback.joining = {
          deviceId: hostId(),
          picture: false,
          sound: true,
        });
        playback.entered = () => assign(playback, [output], source);
        try {
          void playback.session.command({
            type: "enqueue",
            entry: {
              id: SecureRandom.uuidV4Unsafe(),
              title: source.name,
              source: `live:${id}`,
              endless: true,
              liveSourceId: id,
            },
            playNow: true,
          });
          reconcile(playback);
        } catch (error) {
          log(
            `airplay ${id.slice(0, 8)} automatic playback failed: ${error instanceof Error ? error.message : String(error)}`
          );
          playback.session.endSource(id);
          settle(playback);
        } finally {
          playback.entered = undefined;
          playback.joining = undefined;
        }
      },
      audio: (id, packet) => {
        sendspin.writeSource(id, packet);
      },
      ended: (id) => live.unhost(id),
    },
  });
  const liveKey = randomBytes(32);
  const liveRendition = (picture: boolean, hasSound: boolean): LiveRendition =>
    picture ? (hasSound ? "av" : "video") : "audio";
  const liveSignature = (
    sourceId: string,
    playbackId: string,
    principal: string,
    rendition: string
  ) =>
    createHmac("sha256", liveKey)
      .update(`${sourceId}\n${playbackId}\n${principal}\n${rendition}`)
      .digest("base64url");
  const liveUrl = (
    sourceId: string,
    playbackId: string,
    principal: string,
    rendition: LiveRendition,
    target = origin
  ) =>
    `${target}/api/live/media/${sourceId}/${playbackId}/${principal}/${rendition}/${liveSignature(sourceId, playbackId, principal, rendition)}/stream.m3u8`;
  const log = (line: string) =>
    console.log(`${new Date().toISOString()} ${line}`);
  const failures = new WeakMap<Socket<SocketData>, Set<string>>();
  const sentStates = new WeakMap<
    Socket<SocketData>,
    Partial<Record<SessionPart, string>>
  >();
  const writtenQueues = new WeakMap<readonly QueueEntry[], string>();
  const queueMessage = (queue: readonly QueueEntry[], actor: string) => {
    const written = writtenQueues.get(queue);
    if (written) return written;
    const shown = queue.map((entry) => {
      const source = live.source(entry.liveSourceId ?? "");
      if (!source || source.kind === "airplay") return entry;
      const owner =
        source.deviceId === actor ? undefined : nameOf(source.deviceId);
      return {
        ...entry,
        title: liveTitle(source),
        subtitle: source.metadata?.description ?? owner,
      };
    });
    const message = JSON.stringify({
      type: "queue",
      queue: shown,
    } satisfies ServerMessage);
    if (!queue.some((entry) => entry.liveSourceId))
      writtenQueues.set(queue, message);
    return message;
  };
  const browserLoads = new WeakMap<
    Socket<SocketData>,
    Extract<PlaybackCommand, { type: "load" }>
  >();
  const nextLoads = new WeakMap<
    Socket<SocketData>,
    Extract<PlaybackCommand, { type: "load" }>
  >();
  const relayedLoads = new WeakMap<Socket<SocketData>, string>();
  const relaying = new WeakMap<Socket<SocketData>, string>();
  const behindOf = new WeakMap<
    Socket<SocketData>,
    { picture: boolean; sound: boolean }
  >();
  const deviceTarget = (tab: Socket<SocketData>, playbackId: string) => ({
    origin: tab.data.origin,
    userAgent: tab.data.userAgent,
    relay: relayedLoads.get(tab) === playbackId,
  });
  const stateOf = (playback: Playback) =>
    (playback.state ??= playback.session.state);
  const sourceOf = (playback: Playback) => {
    const state = stateOf(playback);
    return state.queue.find((entry) => entry.id === state.currentEntryId)
      ?.liveSourceId;
  };
  const servedBy = (deviceId: string) =>
    all().find((playback) =>
      playback.outputs.some((output) => output.deviceId === deviceId)
    );
  const mixOf = (playback: Playback) =>
    playback.held ? [...playback.outputs, playback.held] : playback.outputs;
  const memberOf = (deviceId: string) =>
    servedBy(deviceId) ??
    all().find((playback) => playback.held?.deviceId === deviceId);
  const holding = (entryId: string, includeAutoplay = false) =>
    all().find((playback) => {
      const state = stateOf(playback);
      return (
        state.queue.some((entry) => entry.id === entryId) ||
        (includeAutoplay &&
          state.autoplay?.enabled &&
          state.autoplay.upcoming.some((entry) => entry.id === entryId))
      );
    });
  const playing = (playbackId: string) =>
    all().find(
      (playback) => stateOf(playback).player.playbackId === playbackId
    );
  const named = (id: string) => playing(id) ?? playbacks.get(id);
  const byItem = (action: Action): Action => {
    switch (action.type) {
      case "leave":
      case "pause":
      case "seek":
      case "next":
      case "stop": {
        const playback = playbacks.get(action.playbackId ?? "");
        const playbackId = playback && stateOf(playback).player.playbackId;
        return playbackId ? { ...action, playbackId } : action;
      }
      default:
        return action;
    }
  };
  const views = new Map<string, { had?: string; picked?: string }>();
  const look = (actor: string, playback: Playback) =>
    views.set(actor, { ...views.get(actor), picked: playback.id });
  const remoteControllers = new Map<string, Map<Socket<SocketData>, string>>();
  const tvSocket = (id: string) => {
    const socket = newest(id);
    return socket?.data.tv ? socket : undefined;
  };
  const remote = createTvRemote<Socket<SocketData>>({
    current: (socket) => socket.data.tv && newest(deviceOf(socket)) === socket,
    send: (socket, message) => send(socket, JSON.stringify(message)),
    changed: () => broadcast(),
  });
  const shares = (id: string, actor: string) => {
    try {
      requireControl(id, actor);
      return true;
    } catch {
      return false;
    }
  };
  const chosen = store.playsOn();
  const savePlaysOn = (actorId: string, deviceId: string | null) => {
    if (deviceId) chosen.set(actorId, deviceId);
    else chosen.delete(actorId);
    store.savePlaysOn(actorId, deviceId);
  };
  const remoteTv = (actorId: string) =>
    [...(remoteControllers.get(actorId)?.values() ?? [])].at(-1);
  const playsOn = (actorId: string): PlaysOn => {
    const tv = remoteTv(actorId);
    if (tv) return { deviceId: tv };
    const choice = chosen.get(actorId),
      deviceId = newest(actorId) ? actorId : hostId();
    if (!choice || choice === actorId) return { deviceId };
    const reason =
      choice !== hostId() && !store.device(choice)
        ? "removed"
        : !newest(choice)
          ? "offline"
          : !shares(choice, actorId)
            ? "private"
            : undefined;
    return reason
      ? { deviceId, missing: { deviceId: choice, reason } }
      : { deviceId: choice };
  };
  const selected = (actorId: string) => {
    const tv = remoteTv(actorId);
    if (tv) return tv;
    const playback =
      views.has(actorId) || memberOf(actorId) ? lookedAt(actorId) : undefined;
    return (
      (playback && controlDevice(playback, actorId)) ??
      playsOn(actorId).deviceId
    );
  };
  const playOn = new WeakMap<PlaybackActor, PlayOutput[]>();
  const playingOn = (
    actor: PlaybackActor | undefined,
    on: PlayOutput[] | undefined
  ) => {
    if (actor && on?.length) playOn.set(actor, on);
    return actor;
  };
  const pickOf = (deviceId: string) => {
    const picked = playbacks.get(views.get(deviceId)?.picked ?? "");
    if (!picked || !reaches(picked, deviceId)) return undefined;
    if (goesOn(picked)) return picked;
    const own = memberOf(deviceId),
      waits = !picked.outputs.length && !!stateOf(picked).queue.length;
    return waits && (!own || isStopped(own)) ? picked : undefined;
  };
  const settleViews = () => {
    for (const [deviceId, { had, picked }] of views) {
      if (!picked || pickOf(deviceId)) continue;
      const before = playbacks.get(had ?? "");
      views.set(deviceId, { had: before && !isStopped(before) ? had : picked });
    }
    for (const playback of all())
      if (!isStopped(playback))
        for (const { deviceId } of mixOf(playback)) {
          const picked = views.get(deviceId)?.picked;
          views.set(deviceId, {
            had: playback.id,
            picked: picked === playback.id ? undefined : picked,
          });
        }
  };
  const lookedAt = (deviceId: string) => {
    const tv = remoteTv(deviceId);
    if (tv) return memberOf(tv);
    const view = views.get(deviceId),
      own = memberOf(deviceId),
      had = playbacks.get(view?.had ?? ""),
      inView =
        pickOf(deviceId) ??
        (own && !isStopped(own) ? own : undefined) ??
        (had && reaches(had, deviceId) ? had : undefined) ??
        own ??
        (view ? undefined : memberOf(playsOn(deviceId).deviceId));
    if (inView) return inView;
    const isTv = deviceId === hostId() || store.deviceTv(deviceId);
    if (!view && !isTv) return houseHears(deviceId);
    return all().findLast((playback) => {
      if (playback.outputs.length) return false;
      const source = live.source(sourceOf(playback) ?? "");
      return source
        ? !view || source.deviceId === deviceId || live.hosted(source.id)
        : isTv;
    });
  };
  const houseHears = (
    deviceId: string,
    counts: (playback: Playback) => boolean = () => true
  ) => {
    const heard = all().filter(
        (playback) => controls(playback, deviceId) && counts(playback)
      ),
      waiting = heard.filter((playback) => !playback.outputs.length),
      host = memberOf(hostId());
    return (
      heard.find((playback) => playback === host) ??
      waiting.findLast((playback) => !isStopped(playback)) ??
      heard.findLast(isRunning) ??
      waiting.at(-1)
    );
  };
  const known = (deviceId: string) => {
    if (deviceId !== hostId() && !store.device(deviceId))
      throw new Error("That device is no longer paired.");
  };
  const shared = new Map<string, DeviceSharing>();
  const sharingOf = (id: string): DeviceSharing =>
    id === hostId()
      ? {
          audio: store.remoteControlEnabled(),
          video: store.remoteControlEnabled(),
        }
      : (shared.get(id) ?? defaultDeviceSharing);
  const outputFor = (id: string, actor: string): Output => {
    known(id);
    const sharing = sharingOf(id);
    return {
      deviceId: id,
      picture: id === actor || sharing.video,
      sound: id === actor || sharing.audio,
      local: id === actor,
    };
  };
  const capturing = (playback: Playback, deviceId: string) => {
    const source = live.source(sourceOf(playback) ?? "");
    return !!source && heldOutOf(source) === deviceId;
  };
  const prepareOutput = (
    output: Pick<Output, "deviceId" | "sound">,
    source?: LiveSource
  ) =>
    systemAudio &&
    output.deviceId === hostId() &&
    output.sound &&
    source?.audio !== false &&
    (!source || heldOutOf(source) !== output.deviceId)
      ? soundRouting!.prepare()
      : "";
  const sharingSource = (deviceId: string) =>
    `${nameOf(deviceId)} shares this. Choose another device to play it.`;
  const requireReceiver = (playback: Playback, deviceId: string) => {
    if (capturing(playback, deviceId))
      throw new ControllerError(sharingSource(deviceId), 409);
  };
  let choices = Date.now();
  const choose = (
    playback: Playback,
    deviceId: string,
    message = sharingSource(deviceId)
  ) => {
    playback.choosing = ++choices;
    const { playbackId } = stateOf(playback).player;
    if (playback.synced && playbackId)
      playback.synced.send({ type: "pause", playbackId, paused: true });
    playback.session.wait(message);
  };
  const allows = (output: Output, actor: string) => {
    const allowed = outputFor(output.deviceId, actor);
    return (
      (!output.picture || allowed.picture) && (!output.sound || allowed.sound)
    );
  };
  const requireOutput = (output: Output, actor: string) => {
    if (!allows(output, actor))
      throw new ControllerError(
        `${nameOf(output.deviceId)} doesn't let others use its ${output.picture && !outputFor(output.deviceId, actor).picture ? "screen" : "speakers"}.`,
        403
      );
  };
  const requireReplacement = (deviceId: string, actor: string) => {
    const member = memberOf(deviceId),
      output = member && mixOf(member).find((one) => one.deviceId === deviceId);
    if (output) requireOutput(output, actor);
  };
  const requireControl = (id: string, actor: string) => {
    const output = outputFor(id, actor);
    if (!output.picture && !output.sound)
      throw new ControllerError(
        `${nameOf(id)} doesn't let others play there.`,
        403
      );
  };
  const controls = (playback: Playback, actor: string) =>
    !playback.outputs.length ||
    mixOf(playback).some((output) => allows(output, actor));
  const reaches = (playback: Playback, actor: string) =>
    !playback.outputs.length ||
    mixOf(playback).some(({ deviceId }) => shares(deviceId, actor));
  const requirePlayback = (playback: Playback, actor: string) => {
    if (!controls(playback, actor))
      throw new ControllerError("Others can't control what plays there.", 403);
  };
  const controlDevice = (playback: Playback, actor: string) => {
    const ids = mixOf(playback).flatMap((output) =>
      allows(output, actor) ? output.deviceId : []
    );
    return (
      [playsOn(actor).deviceId, actor].find((id) => ids.includes(id)) ?? ids[0]
    );
  };
  const isStopped = (playback: Playback) => {
    const { currentEntryId, queue, queueCursorEntryId } = stateOf(playback);
    return !currentEntryId && (!queue.length || !!queueCursorEntryId);
  };
  const isOnline = (playback: Playback) =>
    mpvPlayback === playback ||
    playback.outputs.some((output) => newest(output.deviceId));
  const goesOn = (playback: Playback) =>
    !isStopped(playback) && (!playback.outputs.length || isOnline(playback));
  const isRunning = (playback: Playback) => {
    const { currentEntryId, player } = stateOf(playback);
    return (
      !!playback.outputs.length &&
      !!currentEntryId &&
      active(player.status) &&
      isOnline(playback)
    );
  };
  const releaseRemote = (socket: Socket<SocketData>) => {
    const windows = remoteControllers.get(deviceOf(socket));
    if (windows?.delete(socket) && !windows.size)
      remoteControllers.delete(deviceOf(socket));
  };
  const intentOf = (playback: Playback | undefined) =>
    playback && live.source(sourceOf(playback) ?? "")?.intent;
  const requireProgramme = (playback: Playback, actor: string) => {
    requirePlayback(playback, actor);
    if (intentOf(playback) === "live")
      throw new ControllerError(LIVE_AUDIENCE_ONLY, 403);
  };
  const authorizePlayback =
    (
      playback: Playback,
      authorize: () => void,
      actor: string,
      participation = false
    ) =>
    () => {
      authorize();
      if (participation) {
        if (intentOf(playback) !== "live") requirePlayback(playback, actor);
      } else requireProgramme(playback, actor);
    };
  const capabilities = (playback: Playback | undefined, actor: string) =>
    playbackControls({
      intent: playback && intentOf(playback),
      authorized: !playback || controls(playback, actor),
      receiving: !!playback?.outputs.some(
        (output) => output.deviceId === actor
      ),
      scheduled: !!playback?.synced,
      mpv: mpvPlayback === playback,
      capture: !!playback && !!sourceOf(playback),
      seekable: !!playback && stateOf(playback).player.seekable,
      audioDelay: playback ? stateOf(playback).player.audioDelay : undefined,
    });
  const lockedByLive = (
    actor: string,
    id: string,
    playback = lookedAt(actor)
  ) =>
    id !== actor &&
    actor !== hostId() &&
    (intentOf(playback) === "live" || intentOf(memberOf(id)) === "live");
  const addressed = (playbackId: string | undefined, actor: string) => {
    if (playbackId === undefined) {
      const playback = lookedAt(actor);
      if (!playback) throw new Error("Play something first.");
      return playback;
    }
    const playback = playbacks.get(playbackId);
    if (!playback)
      throw new ControllerError("That isn't playing anymore.", 409);
    requirePlayback(playback, actor);
    return playback;
  };
  const requireAction = (playback: Playback, action: Action, actor: string) => {
    if (
      action.type === "track" &&
      (mpvPlayback === playback || (playback.synced && action.kind === "audio"))
    )
      throw new ControllerError(
        "Audio and subtitles can't be changed here.",
        409
      );
    if (!playbackActionAllowed(action, capabilities(playback, actor)))
      throw new ControllerError(
        intentOf(playback) === "live"
          ? LIVE_AUDIENCE_ONLY
          : "That doesn't work with what's playing.",
        403
      );
  };
  const playerCommand = (command: PlaybackCommand) =>
    JSON.stringify({ type: "player", command } satisfies ServerMessage);
  const soundOf = (deviceId: string) =>
    systemAudio && deviceId === hostId()
      ? {
          ...store.deviceSound(deviceId),
          volume: common.systemAudio?.volume ?? 0,
          muted: !!common.systemAudio?.muted,
        }
      : store.deviceSound(deviceId);
  const moving = new Map<
    string,
    { volume: number; by: Socket<SocketData>; before?: number }
  >();
  const heard = (deviceId: string) => {
    const { volume, muted } = soundOf(deviceId);
    return muted ? 0 : (moving.get(deviceId)?.volume ?? volume);
  };
  const trimOf = (playback: Playback, deviceId: string) =>
    intentOf(playback) === "live"
      ? 100
      : (playback.privateTrims.get(deviceId) ?? playback.mixTrim);
  const refreshTrims = (playback: Playback) => {
    let changed = false;
    for (const output of playback.outputs) {
      const before = trimOf(playback, output.deviceId);
      if (
        output.sound &&
        !outputFor(output.deviceId, playback.trimActor ?? "").sound
      ) {
        if (!playback.privateTrims.has(output.deviceId))
          playback.privateTrims.set(output.deviceId, 100);
      } else playback.privateTrims.delete(output.deviceId);
      changed ||= before !== trimOf(playback, output.deviceId);
    }
    return changed;
  };
  const playsAt = (playback: Playback | undefined, deviceId: string) =>
    (soundOf(deviceId).volume *
      (playback?.outputs.some(
        (output) => output.deviceId === deviceId && output.sound
      )
        ? trimOf(playback, deviceId)
        : 100)) /
    100;
  const toneIn = (
    playback: Playback,
    deviceId = playback.outputs[0]?.deviceId
  ) =>
    !deviceId ||
    (sourceOf(playback) &&
      (intentOf(playback) === "live" || !grouped(playback)))
      ? undefined
      : soundOf(deviceId).tone;
  const rendered = (playback: Playback, output: Output | undefined) => {
    if (!output?.sound) return 0;
    const { deviceId } = output,
      volume = systemAudio && deviceId === hostId() ? 100 : heard(deviceId);
    const cantMix =
      stateOf(playback).player.cantMix &&
      !playback.synced &&
      mpvPlayback !== playback;
    return heldBack(
      Math.round((volume * trimOf(playback, deviceId)) / 100),
      cantMix ? undefined : toneIn(playback, deviceId)
    );
  };
  const levelOf = (playback: Playback) =>
    rendered(playback, playback.outputs[0]);
  const deliveryOf = (playback: Playback) =>
    playbackDelivery({
      source: live.source(sourceOf(playback) ?? ""),
      outputs: playback.outputs,
      inSync: playback.inSync,
      mpv: mpvPlayback === playback,
    });
  const grouped = (playback: Playback) => deliveryOf(playback) === "scheduled";
  const bufferFailed = (playback: Playback) =>
    playback.bufferFailure?.playbackId === stateOf(playback).player.playbackId
      ? playback.bufferFailure.error
      : undefined;
  const relays = (playback: Playback, sourceId: string) =>
    playback.outputs.some(
      (output) =>
        live.relayed(sourceId, output.deviceId) && newest(output.deviceId)
    );
  const buffered = (sourceId: string) =>
    all().some(
      (playback) =>
        sourceOf(playback) === sourceId &&
        active(stateOf(playback).player.status) &&
        live.source(sourceId)?.audioDelivery !== "pcm" &&
        (!!playback.synced ||
          (!bufferFailed(playback) && relays(playback, sourceId)))
    );
  const sourceFailure = (playback: Playback) => {
    const { currentEntryId, queue } = stateOf(playback);
    const page = queue
      .find((entry) => entry.id === currentEntryId)
      ?.source.replace(/^web:/u, "");
    const provider = page && providerForUrl(page);
    return `This doesn't play at ${provider ? providerNames[provider] : "the website"} right now. Try again.`;
  };
  const sourceFailed = (playbackId: string, source: string) => {
    const playback = playing(playbackId);
    if (!playback) return;
    const { player } = stateOf(playback);
    const tab = [playback.renderer, ...playback.screens.keys()].find(
      (item) => item && browserLoads.get(item)?.source === source
    );
    const screen = tab && playback.screens.get(tab);
    const waits = screen
      ? !screen.playing
      : player.status === "loading" || player.buffering;
    if (!tab || !waits || !["loading", "playing"].includes(player.status))
      return;
    const error = sourceFailure(playback);
    logPlaybackError(
      playback.id,
      `on ${nameOf(deviceOf(tab))}`,
      playback.media?.source,
      error
    );
    if (screen) {
      screen.error = error;
      broadcast();
    } else unavailable(playback, error);
    relaying.set(tab, playbackId);
    send(tab, playerCommand({ type: "stop" }));
  };
  const unavailable = (playback: Playback, error: string) => {
    const { player } = stateOf(playback);
    if (active(player.status))
      playback.session.observe({
        ...player,
        status: "error",
        buffering: false,
        error,
      });
  };
  const buffer = (
    source: {
      id: string;
      audio: boolean;
      video: boolean;
      audioDelivery?: "pcm";
    },
    signal?: AbortSignal
  ) => {
    if (source.audioDelivery === "pcm") {
      live.upload(source.id, true);
      return Promise.resolve();
    }
    if (!liveStreams.has(source.id))
      void liveStreams
        .start(source.id, source, () => live.position(source.id))
        .then(
          () => {
            if (!liveStreams.has(source.id)) return;
            if (!buffered(source.id)) return liveStreams.end(source.id);
            live.upload(source.id, true);
          },
          () => {}
        );
    return liveStreams.ready(source.id, signal);
  };
  const newGroup = (playback: Playback) => {
    playback.leaving?.end();
    playback.unmapped = undefined;
    playback.heard = undefined;
    const group = sendspin.group(playback.id, (player) => {
      if (playback.synced !== group) return;
      const mapped = followOf(playback).timeline?.mapping;
      playback.heard = player;
      if (player.status !== "loading") relieve(playback);
      playback.unmapped =
        (player.timeline?.mapping === "unavailable" && player.playbackId) ||
        undefined;
      observeSynced(playback);
      if (player.status === "ended") forgetNext(playback);
      if (player.status === "paused" && !grouped(playback))
        return reconcile(playback);
      const now = followOf(playback).timeline?.mapping;
      if (mapped === now || !player.playbackId) return;
      if (now === "unavailable" && playback.resolved?.output)
        playback.resolved.output = {
          ...playback.resolved.output,
          sound: false,
        };
      for (const tab of playback.screens.keys())
        if (browserLoads.get(tab)?.playbackId === player.playbackId)
          send(
            tab,
            playerCommand({
              type: "follow",
              playbackId: player.playbackId,
              follow: followOf(playback),
            })
          );
    });
    return group;
  };
  const syncing = (playback: Playback, deviceId: string) =>
    !!playback.synced &&
    grouped(playback) &&
    sendspin.connected(deviceId) &&
    playback.outputs.some(
      (output) => output.deviceId === deviceId && output.sound
    );
  const members = (playback: Playback) =>
    playback.outputs
      .filter((output) => output.sound)
      .map((output) => ({
        deviceId: output.deviceId,
        level: rendered(playback, output),
      }));
  const stagedMembers = new WeakMap<object, string>();
  const syncMembers = (playback: Playback) => {
    const group = playback.synced;
    if (!group) return;
    const next = members(playback),
      key = JSON.stringify(next);
    if (stagedMembers.get(group) === key) return;
    stagedMembers.set(group, key);
    group.members(next);
  };
  const sounding = (playback: Playback | undefined, deviceId: string) => {
    const ids =
      playback?.outputs.flatMap((output) =>
        output.sound ? [output.deviceId] : []
      ) ?? [];
    return ids.length ? ids : [deviceId];
  };
  const controlled = (playback: Playback | undefined, actor: string) =>
    sounding(playback, selected(actor)).filter(
      (id) => id === actor || sharingOf(id).audio
    );
  const active = (status: string) =>
    ["loading", "playing", "paused"].includes(status);
  const deliver = (playback: Playback, command: PlaybackCommand) => {
    if (mpvPlayback === playback)
      mpv.send(
        command.type === "load"
          ? {
              ...command,
              tone: toneIn(playback, hostId()),
              output: {
                picture: !!playback.outputs[0]?.picture,
                sound: !!playback.outputs[0]?.sound,
              },
            }
          : command
      );
    else if (sourceOf(playback) && command.type !== "load") {
      for (const socket of new Set([
        ...live.receivers(playback.id),
        ...(playback.renderer ? [playback.renderer] : []),
      ]))
        send(socket, playerCommand(command));
    } else if (playback.renderer) {
      if (command.type === "load") {
        failures.delete(playback.renderer);
        browserLoads.set(playback.renderer, command);
        relaying.delete(playback.renderer);
      } else if (command.type === "speed") {
        const load = browserLoads.get(playback.renderer);
        if (load?.playbackId === command.playbackId)
          browserLoads.set(playback.renderer, transportLoad(load, command));
      }
      send(playback.renderer, playerCommand(command));
      if (command.type === "load") void loadReadable(playback).catch(() => {});
    }
  };
  const transportLoad = <T extends Extract<PlaybackCommand, { type: "load" }>>(
    command: T,
    intent: TransportIntent
  ) => ({
    ...command,
    ...(intent.paused !== undefined ? { paused: intent.paused } : {}),
    ...(intent.position !== undefined
      ? { startPosition: intent.position }
      : {}),
    ...(intent.speed !== undefined
      ? { preferences: { ...command.preferences!, speed: intent.speed } }
      : {}),
  });
  const sendPlayer = (playback: Playback, command: PlaybackCommand) => {
    if (command.type === "next") {
      const { compressor, fx } = playback,
        load = { ...command.load, compressor, fx, tone: toneIn(playback) };
      if (playback.synced) {
        playback.synced.send({
          type: "next",
          load: {
            ...load,
            ...playback.ahead!.next!.pending.media,
            captureIntent: "relaxed",
          },
        });
        showNext(playback, load);
      } else if (playback.renderer && mpvPlayback !== playback) {
        const { picture, sound: hasSound } = playback.outputs[0]!;
        send(
          playback.renderer,
          playerCommand({
            type: "next",
            load: {
              ...load,
              output: { picture, sound: hasSound },
              ...(hasSound ? {} : { audioSource: undefined }),
            },
          })
        );
      }
      return;
    }
    forgetNext(playback);
    playback.place = undefined;
    if (command.type === "load") playback.asked = undefined;
    playback.leaving?.end();
    const preparing = playback.groupPreparation;
    if (command.type === "load" || command.type === "stop") {
      if (
        command.type === "load" &&
        preparing?.loaded.playbackId === command.playbackId
      )
        command = transportLoad(command, preparing.transport);
      playback.groupPreparation = undefined;
    } else if (
      preparing &&
      preparing.loaded === playback.loaded &&
      "playbackId" in command &&
      command.playbackId === preparing.loaded.playbackId &&
      stateOf(playback).player.playbackId === command.playbackId
    ) {
      if (command.type === "pause") preparing.transport.paused = command.paused;
      else if (command.type === "seek")
        preparing.transport.position = command.position;
      else if (command.type === "speed")
        preparing.transport.speed = command.speed;
    }
    if (
      command.type === "load" &&
      playback.pending?.resolved.playbackId === command.playbackId &&
      playback.pending.media?.playbackId === command.playbackId &&
      stateOf(playback).player.playbackId === command.playbackId
    ) {
      playback.resolved = playback.pending.resolved;
      playback.media = playback.pending.media;
      playback.pending = undefined;
    }
    if (
      command.type === "load" &&
      playback.resolved?.playbackId === command.playbackId &&
      playback.preview?.resolved !== playback.resolved
    ) {
      playback.preview?.controller.abort();
      playback.preview = {
        resolved: playback.resolved,
        controller: new AbortController(),
      };
    }
    if (command.type === "stop") {
      playback.preview?.controller.abort();
      playback.preview = undefined;
    }
    const sourceId = sourceOf(playback);
    if (command.type === "load")
      command = {
        ...command,
        compressor: sourceId ? undefined : playback.compressor,
        fx: sourceId ? undefined : playback.fx,
        tone: toneIn(playback),
      };
    if (
      command.type === "stop" ||
      (command.type === "load" && (!sourceId || grouped(playback)))
    )
      live.closePlayback(playback.id);
    if (command.type === "stop") playback.loaded = undefined;
    if (command.type === "load") {
      const source = sourceId ? live.source(sourceId) : undefined;
      const kept = source
        ? [
            ...playback.outputs,
            ...(playback.held && playback.held.deviceId !== heldOutOf(source)
              ? [playback.held]
              : []),
          ]
        : [];
      if (source?.audioDelivery === "pcm" && !sendspin.hasSource(source.id))
        throw new Error("That sound is gone. Start sharing again.");
      if (
        source &&
        kept.length &&
        !kept.some(
          (output) =>
            output.deviceId === heldOutOf(source) ||
            (output.picture && source.video) ||
            (output.sound && source.audio)
        )
      ) {
        playback.loaded = command;
        if (playback.choosing)
          playback.session.wait(
            stateOf(playback).player.error ?? sharingSource(source.deviceId)
          );
        else choose(playback, source.deviceId);
        return;
      }
      transition(playback, source);
      if (!source) playback.choosing = undefined;
      if (source && !playback.outputs.length) {
        playback.loaded = command;
        choose(playback, source.deviceId);
        return;
      }
      if (
        playback.hostMpv?.has(command.playbackId) &&
        playback.outputs.some((output) => output.deviceId === hostId())
      )
        command = {
          ...command,
          mpv: true,
          source:
            playback.media?.playbackId === command.playbackId
              ? playback.media.source
              : command.source,
        };
      if (!playback.outputs.length)
        throw new Error("Choose a device to play it.");
      if (
        command.mpv &&
        !playback.outputs.some((output) => output.deviceId === hostId())
      )
        throw new Error(`This channel plays only on ${nameOf(hostId())}.`);
      for (const output of playback.outputs)
        requireOutput(output, output.local ? output.deviceId : "");
      if (command.mpv)
        requireOutput(
          {
            deviceId: hostId(),
            picture: true,
            sound: playback.outputs[0]?.sound ?? true,
          },
          playback.outputs.some(
            (output) => output.deviceId === hostId() && output.local
          )
            ? hostId()
            : ""
        );
    }
    if (command.type === "load") {
      playback.loaded = command;
      for (const [tab, screen] of playback.screens)
        if (screen.error) playback.screens.delete(tab);
    }
    if (
      command.type === "load" &&
      !!command.mpv !== (mpvPlayback === playback)
    ) {
      if (command.mpv) {
        if (playback.renderer)
          send(playback.renderer, playerCommand({ type: "stop" }));
        assign(playback, [
          {
            deviceId: hostId(),
            picture: true,
            sound: playback.outputs[0]?.sound ?? true,
            local: playback.outputs.some(
              (output) => output.deviceId === hostId() && output.local
            ),
          },
        ]);
        mpvPlayback = playback;
      } else {
        mpv.send({ type: "stop" });
        mpvPlayback = null;
      }
    }
    if (command.type === "load" && grouped(playback) !== !!playback.synced) {
      if (playback.synced) {
        relieve(playback);
        playback.synced.close();
        playback.synced = undefined;
        hide(playback);
        playback.renderer = playback.outputs[0]
          ? (newest(playback.outputs[0].deviceId) ?? null)
          : null;
      } else {
        playback.synced = newGroup(playback);
        syncMembers(playback);
        if (playback.renderer) {
          send(playback.renderer, playerCommand({ type: "stop" }));
          playback.renderer = null;
        }
      }
    }
    if (playback.synced) {
      relieve(playback);
      playback.synced.send(
        command.type === "load"
          ? {
              ...command,
              ...(playback.media?.playbackId === command.playbackId
                ? playback.media
                : {}),
              ...groupSelection(playback),
              captureIntent: intentOf(playback) ?? "relaxed",
            }
          : command
      );
      if (command.type === "load") {
        syncMembers(playback);
        show(playback);
      } else if (command.type === "stop") hide(playback);
      else if (
        command.type === "addSubtitle" ||
        command.type === "subtitleDelay" ||
        (command.type === "track" && command.kind === "subtitle")
      )
        for (const tab of playback.screens.keys())
          send(tab, playerCommand(command));
      return;
    }
    if (mpvPlayback !== playback && !playback.renderer) {
      if (command.type === "load")
        throw new Error(
          playback.outputs[0]
            ? `${nameOf(playback.outputs[0].deviceId)} is offline.`
            : "Choose a device to play it."
        );
      return;
    }
    if (command.type === "load" && sourceId) {
      routeLive(playback, sourceId);
      return;
    }
    deliver(
      playback,
      command.type === "load"
        ? {
            ...command,
            output: {
              picture: !!playback.outputs[0]?.picture,
              sound: !!playback.outputs[0]?.sound,
            },
            ...(!playback.outputs[0]?.sound ? { audioSource: undefined } : {}),
          }
        : command
    );
    if (command.type === "load")
      deliver(playback, { type: "volume", volume: levelOf(playback) });
  };
  const assign = (
    playback: Playback,
    outputs: Output[],
    source = live.source(sourceOf(playback) ?? "")
  ) => {
    playback.generation = (playback.generation ?? 0) + 1;
    const publisher = source && heldOutOf(source);
    if (source) {
      playback.held =
        outputs.find((output) => output.deviceId === publisher) ??
        playback.held;
      outputs = outputs.filter((output) => output.deviceId !== publisher);
      if (
        outputs.length &&
        !outputs.some(
          (output) =>
            (output.picture && source.video) || (output.sound && source.audio)
        )
      )
        throw new Error("Choose a device that can play this.");
    }
    for (const output of outputs) {
      claim(playback, output.deviceId);
      const previous = servedBy(output.deviceId);
      if (previous && previous !== playback) {
        release(previous, output.deviceId);
        reconcile(previous);
      }
    }
    for (const output of playback.outputs)
      if (!outputs.some((item) => item.deviceId === output.deviceId))
        release(playback, output.deviceId, false);
    playback.outputs = outputs;
    refreshTrims(playback);
    if (playback.synced && !grouped(playback)) {
      relieve(playback);
      playback.synced.close();
      playback.synced = undefined;
      hide(playback);
    }
    syncMembers(playback);
    if (!playback.renderer && outputs[0])
      playback.renderer = newest(outputs[0].deviceId) ?? null;
    if (outputs[0]) playback.choosing = undefined;
  };
  const claim = (playback: Playback, deviceId: string) => {
    for (const other of all())
      if (other !== playback && other.held?.deviceId === deviceId)
        other.held = undefined;
  };
  const restore = (
    playback: Playback,
    source = live.source(sourceOf(playback) ?? "")
  ) => {
    const held = playback.held!;
    playback.held = undefined;
    if (
      servedBy(held.deviceId) ||
      !allows(held, held.local ? held.deviceId : "")
    )
      return;
    assign(playback, [...playback.outputs, held], source);
    if (grouped(playback) && live.source(sourceOf(playback) ?? "") === source)
      reconcile(playback);
  };
  const transition = (
    playback: Playback,
    source: ReturnType<typeof live.source>
  ) => {
    if (
      playback.held &&
      playback.held.deviceId !== (source && heldOutOf(source))
    )
      restore(playback, source);
    if (source)
      assign(
        playback,
        source.intent === "live"
          ? playback.outputs
              .map((output) => ({
                ...output,
                picture: false,
                sound: output.sound && source.audio,
              }))
              .filter(
                (output) =>
                  output.sound || output.deviceId === heldOutOf(source)
              )
          : playback.outputs,
        source
      );
  };
  const waitingForDevice = "Waiting for a device.";
  const release = (playback: Playback, deviceId: string, wait = true) => {
    live.closePlayback(playback.id, deviceId);
    if (playback.leaving?.deviceId === deviceId) playback.leaving.end();
    playback.outputs = playback.outputs.filter(
      (output) => output.deviceId !== deviceId
    );
    playback.privateTrims.delete(deviceId);
    if (mpvPlayback === playback && deviceId === hostId()) {
      mpv.send({ type: "stop" });
      mpvPlayback = null;
    }
    if (playback.renderer && deviceOf(playback.renderer) === deviceId) {
      send(playback.renderer, playerCommand({ type: "stop" }));
      playback.renderer = null;
    }
    playback.generation = (playback.generation ?? 0) + 1;
    if (wait && !playback.outputs.length && intentOf(playback) !== "live")
      playback.session.wait(waitingForDevice);
  };
  const leave = (playback: Playback, deviceId: string) => {
    release(playback, deviceId);
    if (intentOf(playback) === "live")
      views.set(deviceId, { picked: views.get(deviceId)?.picked });
  };
  const handOver = (playback: Playback, socket: Socket<SocketData>) => {
    if (playback.synced) return show(playback);
    if (sourceOf(playback)) {
      if (!playback.renderer || !sockets.has(playback.renderer))
        playback.renderer = socket;
      playback.session.reload();
      return;
    }
    if (
      playback.renderer &&
      playback.renderer !== socket &&
      sockets.has(playback.renderer)
    )
      send(playback.renderer, playerCommand({ type: "stop" }));
    playback.renderer = socket;
    playback.session.reload();
  };
  const followOf = (
    playback: Playback,
    playbackId = playback.loaded?.playbackId ??
      stateOf(playback).player.playbackId
  ): Follow => ({
    group: sendspinGroup(playback.id),
    pts: !!playback.media?.live,
    timeline: {
      kind: playback.media?.live ? "source-pts" : "position",
      generation: playbackId ?? playback.id,
      mapping: playback.media?.live
        ? (playback.loaded?.mpegts && !pictureGroup(playback)) ||
          (!sourceOf(playback) && playback.media.hasAudio === false) ||
          (!!playback.unmapped &&
            playback.unmapped === playback.loaded?.playbackId)
          ? "unavailable"
          : "hls"
        : "media",
    },
  });
  const pictureGroup = (playback: Playback) =>
    grouped(playback) && playback.outputs.some((output) => output.picture);
  const repackaged = async <
    T extends { source: string; mpegts?: boolean; mpv?: boolean },
  >(
    playback: Playback,
    playbackId: string,
    media: T,
    signal: AbortSignal
  ): Promise<T & { hls?: boolean }> =>
    media.mpegts && !media.mpv && pictureGroup(playback)
      ? {
          ...media,
          source: await repacks.playlist(playbackId, media.source, signal),
          mpegts: undefined,
          hls: true,
        }
      : media;
  const show = (playback: Playback) => {
    const { player, queue, currentEntryId } = stateOf(playback);
    const loaded =
      playback.loaded?.playbackId === player.playbackId && active(player.status)
        ? playback.loaded
        : undefined;
    const pictured = !!loaded && !loaded.radio && !playback.media?.audioOnly;
    const wanted = new Set(
      playback.synced && pictured
        ? playback.outputs.flatMap((output) => {
            const tab = output.picture && newest(output.deviceId);
            return tab ? [tab] : [];
          })
        : []
    );
    for (const tab of playback.screens.keys())
      if (!wanted.has(tab)) {
        playback.screens.delete(tab);
        if (sockets.has(tab) && tab !== playback.carrying)
          send(tab, playerCommand({ type: "stop" }));
      }
    playback.synced?.screens([...wanted].map(deviceOf));
    const entry = queue.find((item) => item.id === currentEntryId);
    if (!loaded || !entry) return;
    for (const tab of wanted) {
      const previous = playback.screens.get(tab),
        generation = playback.generation,
        group = playback.synced;
      if (previous?.playbackId === loaded.playbackId && !previous.error) {
        previous.generation = generation;
        continue;
      }
      if (
        previous?.playbackId === loaded.playbackId &&
        previous.generation === generation
      )
        continue;
      const screen: {
        playbackId: string;
        generation?: number;
        error?: string;
        started?: boolean;
      } = {
        playbackId: loaded.playbackId,
        generation,
      };
      playback.screens.set(tab, screen);
      const isCurrent = () => {
        const output = playback.outputs.find(
          (one) => one.deviceId === deviceOf(tab)
        );
        return (
          playback.screens.get(tab) === screen &&
          sockets.has(tab) &&
          newest(deviceOf(tab)) === tab &&
          generation === playback.generation &&
          playback.synced === group &&
          playback.loaded === loaded &&
          stateOf(playback).player.playbackId === loaded.playbackId &&
          !!output?.picture &&
          allows(output, output.local ? output.deviceId : "")
        );
      };
      const superseded = () => {
        if (playback.screens.get(tab) !== screen) return;
        playback.screens.delete(tab);
        if (playbacks.has(playback.id)) show(playback);
      };
      const ready = nextLoads.get(tab);
      nextLoads.delete(tab);
      void (
        ready?.playbackId === loaded.playbackId
          ? Promise.resolve({ ...ready, preferences: loaded.preferences })
          : screenLoad(playback, entry, loaded, tab)
      ).then(
        (command) => {
          if (!isCurrent()) return superseded();
          if (command.type === "load" && command.mpv) {
            playback.session.reload();
            return;
          }
          failures.delete(tab);
          browserLoads.set(tab, command);
          relaying.delete(tab);
          send(tab, playerCommand(command));
          send(tab, playerCommand({ type: "volume", volume: 0 }));
          if (previous?.error) broadcast();
        },
        (reason) => {
          if (!isCurrent()) return superseded();
          screen.error =
            safePlaybackError(
              reason instanceof Error ? reason.message : ""
            ).trim() || "The picture didn't load.";
          send(tab, playerCommand({ type: "stop" }));
          logPlaybackError(
            playback.id,
            `on ${nameOf(deviceOf(tab))}`,
            entry.source,
            screen.error,
            !(reason instanceof UnavailableError) && !reported.has(reason)
          );
          broadcast();
        }
      );
    }
  };
  const hide = (playback: Playback, next?: string) => {
    for (const tab of playback.screens.keys()) {
      if (next && nextLoads.get(tab)?.playbackId === next) continue;
      if (sockets.has(tab)) send(tab, playerCommand({ type: "stop" }));
      playback.screens.delete(tab);
    }
  };
  const showNext = (
    playback: Playback,
    loaded: Extract<PlaybackCommand, { type: "load" }>
  ) => {
    const { next } = playback.ahead!,
      entry = playback.session.upNext;
    if (!entry || next!.pending.media?.audioOnly) return;
    for (const tab of playback.screens.keys())
      screenLoad(playback, entry, loaded, tab).then(
        (load) => {
          if (playback.ahead?.next !== next || load.mpv) return;
          nextLoads.set(tab, load);
          send(tab, playerCommand({ type: "next", load }));
        },
        () => {}
      );
  };
  const screenLoad = async (
    playback: Playback,
    entry: QueueEntry,
    loaded: NonNullable<Playback["loaded"]>,
    tab: Socket<SocketData>
  ): Promise<Extract<PlaybackCommand, { type: "load" }>> => {
    const signal = AbortSignal.any([
      shutdown.signal,
      AbortSignal.timeout(30_000),
    ]);
    const output = { picture: true, sound: false };
    const { headers = {}, ...media } = await (entry.liveSourceId
      ? resolveEntry(entry, loaded.playbackId, signal, tab, playback, output)
      : sharedResolution(
          playback,
          entry,
          loaded.playbackId,
          output,
          tab,
          signal
        ).media.then((found) =>
          repackaged(playback, loaded.playbackId, found, signal)
        ));
    if (
      playback.session.pictureQualities(loaded.playbackId, media.videoQualities)
    )
      broadcast();
    const picked = entry.liveSourceId
      ? media
      : await prepareSource(
          { ...media, headers },
          { picture: true, sound: false },
          signal
        );
    const fresh = entry.liveSourceId
      ? {
          ...media,
          source: liveUrl(
            entry.liveSourceId,
            loaded.playbackId,
            deviceOf(tab),
            "video",
            tab.data.origin
          ),
        }
      : await passThrough.prepare(
          loaded.playbackId,
          picked,
          headers,
          deviceTarget(tab, loaded.playbackId),
          signal,
          playback.compressor.enabled
        );
    const { player } = stateOf(playback);
    return {
      ...loaded,
      source: fresh.source,
      audioSource: fresh.audioSource,
      mpegts: fresh.mpegts,
      hls: fresh.hls,
      mpv: fresh.mpv,
      eventStart: fresh.eventStart,
      startPosition: playback.media?.live
        ? undefined
        : loaded.playbackId === player.playbackId
          ? player.position
          : 0,
      paused: true,
      output: { picture: true, sound: false },
      follow: followOf(playback, loaded.playbackId),
      compressor: entry.liveSourceId ? undefined : playback.compressor,
    };
  };
  const webAudio = (playback: Playback, deviceId?: string) =>
    playback.compressor.enabled ||
    fxActive(playback.fx) ||
    !!toneIn(playback, deviceId);
  const webAudioLoad = (
    load: Extract<PlaybackCommand, { type: "load" }> | undefined
  ) => !!load?.compressor?.enabled || fxActive(load?.fx) || !!load?.tone;
  const needsReadable = (tab: Socket<SocketData>, playbackId: string) => {
    const load = browserLoads.get(tab);
    return !load || !passThrough.readable(playbackId, load);
  };
  const directMedia = async (
    playback: Playback,
    tab: Socket<SocketData>,
    playbackId: string,
    audioCors = webAudio(playback),
    output = playback.outputs.find((one) => one.deviceId === deviceOf(tab)) ?? {
      picture: true,
      sound: true,
    }
  ) => {
    const state = stateOf(playback),
      entry = state.queue.find((item) => item.id === state.currentEntryId);
    if (!entry || entry.liveSourceId || state.player.playbackId !== playbackId)
      throw new Error("This isn't playing anymore.");
    const signal = AbortSignal.any([
      shutdown.signal,
      AbortSignal.timeout(30_000),
    ]);
    const resolved = cachedResolution(playback, playbackId, output, tab) ?? {
      playbackId,
      vp9: tab.data.vp9,
      output: { picture: output.picture, sound: output.sound },
      media: resolveEntry(entry, playbackId, signal, tab, playback, output),
    };
    const { headers = {}, ...media } = await resolved.media;
    const picked = await prepareSource(
      { ...media, headers },
      output,
      signal,
      undefined,
      sourceSelection(playback)
    );
    const prepared = await passThrough.prepare(
      playbackId,
      picked,
      headers,
      deviceTarget(tab, playbackId),
      signal,
      audioCors
    );
    return {
      prepared,
      resolved,
      media: {
        playbackId,
        source: media.source,
        audioSource: media.audioSource,
        headers,
        publicNetwork: media.publicNetwork,
        live: media.metadata?.endless ?? !!entry.endless,
        audioOnly: media.audioOnly,
        hasAudio: media.hasAudio,
        duration:
          media.metadata?.duration ??
          entry.duration ??
          state.player.duration ??
          undefined,
      },
    };
  };
  const compressionMedia = async (
    playback: Playback,
    tab: Socket<SocketData>,
    playbackId: string
  ) => (await directMedia(playback, tab, playbackId, true)).prepared;
  const loadReadable = async (playback: Playback) => {
    const tab = playback.renderer,
      { playbackId } = stateOf(playback).player,
      load = tab && browserLoads.get(tab);
    const isLoaded = () => {
      const now = browserLoads.get(tab!);
      return (
        now?.source === load!.source && now.audioSource === load!.audioSource
      );
    };
    const isNeeded = () =>
      playback.renderer === tab &&
      !playback.synced &&
      mpvPlayback !== playback &&
      !sourceOf(playback) &&
      stateOf(playback).player.playbackId === playbackId &&
      isLoaded() &&
      webAudio(playback) &&
      needsReadable(tab!, playbackId!);
    if (!tab?.data.origin || load?.playbackId !== playbackId || !isNeeded())
      return false;
    const media = await compressionMedia(playback, tab, playbackId!);
    if (
      media.source === load!.source &&
      media.audioSource === load!.audioSource
    )
      return false;
    if (!isNeeded()) return false;
    playback.session.reload(media);
    return true;
  };
  const relayFallback = (
    tab: Socket<SocketData>,
    loaded: Extract<PlaybackCommand, { type: "load" }>,
    report: PlayerState
  ) => {
    const playback = all().find(
      (item) => item.renderer === tab || item.screens.has(tab)
    );
    const { playbackId } = loaded;
    if (
      !playback ||
      mpvPlayback === playback ||
      sourceOf(playback) ||
      loaded.mpv ||
      relayedLoads.get(tab) === playbackId ||
      stateOf(playback).player.playbackId !== playbackId ||
      !(playback.synced
        ? playback.screens.has(tab)
        : playback.renderer === tab) ||
      playback.media?.playbackId !== playbackId ||
      !playback.media.publicNetwork ||
      !passThrough.direct(playbackId, [loaded.source, loaded.audioSource])
    )
      return false;
    relayedLoads.set(tab, playbackId);
    log(
      `relay fallback ${playback.id.slice(0, 8)}: ${nameOf(deviceOf(tab))} couldn't read its source directly (${safePlaybackError(report.error ?? "")}); loading it through Couch.`
    );
    if (playback.synced) {
      playback.screens.delete(tab);
      show(playback);
      return true;
    }
    const generation = playback.generation;
    const current = () =>
      !playback.synced &&
      playback.renderer === tab &&
      playback.generation === generation &&
      stateOf(playback).player.playbackId === playbackId;
    relaying.set(tab, playbackId);
    const settled = () => {
      if (relaying.get(tab) === playbackId) relaying.delete(tab);
    };
    void directMedia(playback, tab, playbackId).then(
      ({ prepared }) => {
        settled();
        if (current()) playback.session.reload(prepared);
      },
      () => {
        settled();
        if (current()) playback.session.observe(report);
      }
    );
    return true;
  };
  const observeSynced = (playback: Playback) => {
    const { heard: told, seen } = playback;
    if (!told || playback.carrying) return;
    const picture = seen?.playbackId === told.playbackId ? seen : undefined;
    const waiting =
      playback.choosing && told.status === "paused"
        ? { error: stateOf(playback).player.error }
        : {};
    playback.session.observe({
      ...told,
      ...(picture
        ? {
            tracks: [
              ...(picture.tracks?.filter((track) => track.kind !== "audio") ??
                []),
              ...(told.tracks ?? []),
            ],
            subtitleDelay: picture.subtitleDelay,
          }
        : {}),
      ...waiting,
    });
  };
  const groupSelection = (playback: Playback) => {
    const audioSelection = playback.session.audioSelection();
    return audioSelection
      ? { audioSelection, audioTrack: audioSelection.index }
      : {};
  };
  const sourceSelection = (playback: Playback, isNext = false) => ({
    ...(isNext ? {} : groupSelection(playback)),
    audioLanguage: stateOf(playback).preferences?.profile.audioLanguage,
  });
  const routeLive = (playback: Playback, sourceId: string) => {
    const source = live.source(sourceId),
      { player } = stateOf(playback);
    const load =
      playback.loaded?.playbackId === player.playbackId && active(player.status)
        ? playback.loaded
        : undefined;
    const failed = !!bufferFailed(playback);
    const isRelaying =
      !!source && !!load && !failed && relays(playback, sourceId);
    if (isRelaying && !liveStreams.available(sourceId))
      void buffer(source)
        .then(() => {
          if (stateOf(playback).player.playbackId === load.playbackId)
            playback.session.reload();
        })
        .catch(() => {});
    const receivers = playback.outputs.flatMap((output) => {
      const socket = newest(output.deviceId),
        picture = output.picture && !!source?.video,
        hasSound = output.sound && !!source?.audio,
        relayed = live.relayed(sourceId, output.deviceId);
      const relay = relayed
        ? liveStreams.available(sourceId) && load
          ? liveUrl(
              sourceId,
              load.playbackId,
              output.deviceId,
              liveRendition(picture, hasSound),
              socket?.data.origin
            )
          : null
        : undefined;
      return socket && (picture || hasSound) && !(relayed && failed)
        ? [
            {
              socket,
              deviceId: output.deviceId,
              picture,
              sound: hasSound,
              volume: rendered(playback, output),
              relay,
            },
          ]
        : [];
    });
    playback.renderer =
      (receivers.find((receiver) => receiver.relay !== null) ?? receivers[0])
        ?.socket ?? null;
    live.route(
      playback.id,
      sourceId,
      load,
      receivers.flatMap(({ relay, ...receiver }) =>
        relay === null ? [] : [{ ...receiver, relay }]
      )
    );
  };
  const liveFailed = (
    peer: ReturnType<typeof live.unreachable>,
    error: string
  ) => {
    const playback = peer && playbacks.get(peer.playbackId);
    if (!peer || !playback) return;
    log(
      `live fallback ${playback.id.slice(0, 8)}: ${safePlaybackError(`Direct connection to ${nameOf(peer.deviceId)} failed (${error}); trying Couch's buffered stream.`)}`
    );
    if (
      sourceOf(playback) === peer.sourceId &&
      playback.outputs.some((output) => output.deviceId === peer.deviceId)
    ) {
      reconcile(playback);
      broadcast();
    }
  };
  const soundOutput = (playback: Playback, tab: Socket<SocketData>) =>
    playback.outputs.find(
      (output) => output.sound && output.deviceId === deviceOf(tab)
    );
  const relieve = (playback: Playback) => {
    const tab = playback.carrying;
    playback.carrying = undefined;
    if (!tab || !sockets.has(tab)) return;
    const screen = playback.screens.get(tab);
    if (!screen) {
      send(tab, playerCommand({ type: "stop" }));
      return;
    }
    send(
      tab,
      playerCommand({
        type: "follow",
        playbackId: screen.playbackId,
        follow: followOf(playback),
      })
    );
    send(tab, playerCommand({ type: "volume", volume: 0 }));
  };
  const overlapMs = 150;
  const retire = (
    playback: Playback,
    group: NonNullable<Playback["synced"]>,
    tab: Socket<SocketData>
  ) => {
    group.members(members(playback));
    const end = () => {
      if (playback.leaving !== leaving) return;
      playback.leaving = undefined;
      group.close();
    };
    const leaving = { deviceId: deviceOf(tab), end };
    playback.leaving = leaving;
    setTimeout(() => {
      if (closed) return;
      end();
      broadcast();
    }, overlapMs);
  };
  const canGoOn = (playback: Playback, tab: Socket<SocketData>) => {
    const { player } = stateOf(playback),
      load = browserLoads.get(tab),
      screen = playback.screens.get(tab);
    return (
      !playback.carrying &&
      !playback.session.pendingTransport &&
      player.status === "playing" &&
      !player.buffering &&
      !!screen?.playing &&
      !screen.error &&
      screen.playbackId === player.playbackId &&
      load?.playbackId === player.playbackId &&
      !load.follow &&
      !!load.output?.sound &&
      sendspin.started(deviceOf(tab)) &&
      webAudioLoad(load) === webAudio(playback) &&
      (!webAudio(playback) || !needsReadable(tab, load.playbackId)) &&
      (load.preferences?.speed ?? 1) === (player.speed ?? 1)
    );
  };
  const playsInGroup = (playback: Playback, output: Output | undefined) => {
    const { player } = stateOf(playback),
      { heard: told, loaded, screens } = playback,
      tab = output && newest(output.deviceId);
    return (
      !!tab &&
      !sourceOf(playback) &&
      !playback.session.pendingTransport &&
      !fxActive(playback.fx) &&
      !(output.picture && loaded?.mpegts) &&
      player.status === "playing" &&
      told?.playbackId === player.playbackId &&
      told.status === "playing" &&
      (output.sound
        ? sendspin.started(output.deviceId)
        : !!screens.get(tab)?.started)
    );
  };
  const level = (playback: Playback) => {
    const sourceId = sourceOf(playback);
    if (playback.synced) {
      syncMembers(playback);
      const { carrying } = playback;
      if (carrying)
        send(
          carrying,
          playerCommand({
            type: "volume",
            volume: rendered(playback, soundOutput(playback, carrying)),
          })
        );
    } else if (sourceId && mpvPlayback !== playback)
      routeLive(playback, sourceId);
    else deliver(playback, { type: "volume", volume: levelOf(playback) });
  };
  const groupMedia = async (playback: Playback, playbackId: string) => {
    const signal = AbortSignal.any([
      shutdown.signal,
      AbortSignal.timeout(30_000),
    ]);
    const state = stateOf(playback),
      entry = state.queue.find((item) => item.id === state.currentEntryId);
    if (!entry || state.player.playbackId !== playbackId)
      throw new Error("This isn't playing anymore.");
    const output = {
        picture: playback.outputs.some((one) => one.picture),
        sound: playback.outputs.some((one) => one.sound),
      },
      tab = newest(playback.outputs.find((one) => one.picture)?.deviceId ?? "");
    const resolved =
      cachedResolution(playback, playbackId, output) ??
      sharedResolution(playback, entry, playbackId, output, tab, signal);
    const { headers = {}, ...media } = await repackaged(
      playback,
      playbackId,
      await resolved.media,
      signal
    );
    const isLive =
      media.metadata?.endless ??
      (playback.media?.playbackId === playbackId && !!playback.media.live);
    const hasSound =
      (output.sound || (isLive && !media.radio && !media.mpegts)) &&
      media.hasAudio !== false;
    const picked = hasSound
      ? await createSourcePreparation(
          signal,
          passThrough.reader(playbackId)
        ).select(
          { ...media, headers },
          { picture: false, sound: true },
          sourceSelection(playback)
        )
      : media;
    if (hasSound && resolved.output)
      resolved.output = { ...resolved.output, sound: true };
    const relay =
      hasSound &&
      (media.publicNetwork ||
        !!picked.audioManifest ||
        (!entry.liveSourceId && picked.hls));
    const core = relay
      ? await passThrough.prepare(
          playbackId,
          { ...picked, mpv: false },
          headers,
          {
            origin: await passThrough.coreOrigin(),
            userAgent: "Couch",
            relay: true,
          },
          signal,
          true
        )
      : picked;
    return {
      resolved,
      media: {
        playbackId,
        source: core.source,
        audioSource: core.audioSource,
        headers: relay ? {} : headers,
        publicNetwork: media.publicNetwork,
        live: isLive,
        mpegts: media.mpegts,
        audioOnly: media.audioOnly,
        hasAudio: media.hasAudio,
        duration:
          media.metadata?.duration ?? state.player.duration ?? undefined,
      },
    };
  };
  const audibleSource = async (
    playback: Playback,
    entry: QueueEntry,
    playbackId: string,
    signal: AbortSignal
  ) => {
    const soundOnly = { picture: false, sound: true };
    const { headers = {}, ...media } = await (entry.endless
      ? resolveEntry(entry, playbackId, signal, null, playback, soundOnly)
      : (
          cachedResolution(playback, playbackId, soundOnly) ??
          sharedResolution(playback, entry, playbackId, soundOnly, null, signal)
        ).media);
    await lookupPublic(
      new URL(media.source).hostname.replace(/^\[|\]$/gu, "")
    ).catch((error: unknown) => {
      throw error instanceof PublicNetworkError
        ? new SongRecognitionError(
            "This plays from a private address, so Couch can't listen in.",
            409
          )
        : error;
    });
    const selection = sourceSelection(playback);
    const picked = await createSourcePreparation(
      signal,
      passThrough.reader(playbackId)
    ).select({ ...media, headers }, soundOnly, selection);
    const { source, audioSource = source } = await passThrough.prepare(
      playbackId,
      { ...picked, publicNetwork: true, mpv: false },
      headers,
      {
        origin: await passThrough.coreOrigin(),
        userAgent: "Couch",
        relay: true,
      },
      signal,
      true
    );
    return audioInput(
      audioSource,
      {},
      signal,
      false,
      true,
      undefined,
      selection
    );
  };
  const heardFrom = ({ session }: Playback) =>
    Math.max(
      0,
      Math.floor(session.clock ? positionAt(session.clock, Date.now()) : 0) - 8
    );
  const reconcile = (playback: Playback, keepsGroup = true) => {
    refreshTrims(playback);
    const sourceId = sourceOf(playback),
      source = sourceId && live.source(sourceId);
    const own =
      source &&
      playback.outputs.find((output) => output.deviceId === heldOutOf(source));
    if (own) {
      playback.held = own;
      release(playback, own.deviceId, false);
      if (!playback.outputs.length) choose(playback, own.deviceId);
    }
    if (grouped(playback)) {
      const fresh = !playback.synced;
      if (playback.carrying && !soundOutput(playback, playback.carrying))
        relieve(playback);
      live.closePlayback(playback.id);
      playback.synced ??= newGroup(playback);
      const { player } = stateOf(playback);
      const missingSound =
        !source &&
        playback.outputs.some((output) => output.sound) &&
        !!player.playbackId &&
        !cachedResolution(playback, player.playbackId, {
          picture: false,
          sound: true,
        });
      const missingRepack =
        pictureGroup(playback) &&
        !!playback.media?.mpegts &&
        playback.media.playbackId === player.playbackId;
      const pending = playback.groupPreparation;
      const preparing =
        !!pending &&
        pending.group === playback.synced &&
        pending.loaded === playback.loaded &&
        pending.generation === playback.generation;
      if (!missingSound) syncMembers(playback);
      if (
        !preparing &&
        (fresh || missingSound || missingRepack || !!pending) &&
        playback.loaded?.playbackId === player.playbackId &&
        active(player.status)
      ) {
        const renderer = playback.renderer;
        if (!source && !playback.loaded?.mpegts && renderer) {
          if (
            playback.outputs.some(
              (output) =>
                output.picture && output.deviceId === deviceOf(renderer)
            )
          )
            playback.screens.set(renderer, {
              playbackId: player.playbackId!,
              generation: playback.generation,
            });
          playback.carrying = renderer;
          playback.renderer = null;
          if (player.status !== "playing" || !soundOutput(playback, renderer))
            relieve(playback);
        }
        if (source) {
          const group = playback.synced;
          playback.loaded = undefined;
          void buffer(source, shutdown.signal).then(
            () => {
              if (
                playback.synced === group &&
                live.source(source.id) === source &&
                stateOf(playback).player.playbackId === player.playbackId &&
                active(stateOf(playback).player.status)
              )
                playback.session.reload();
            },
            (reason: unknown) => {
              if (
                playback.synced === group &&
                stateOf(playback).player.playbackId === player.playbackId
              )
                playback.session.observe({
                  ...stateOf(playback).player,
                  status: "error",
                  buffering: false,
                  error:
                    reason instanceof Error
                      ? reason.message
                      : "This isn't shared anymore.",
                });
            }
          );
        } else {
          const group = playback.synced,
            loaded = playback.loaded,
            generation = playback.generation;
          const preparation: NonNullable<Playback["groupPreparation"]> = {
            group,
            generation,
            loaded,
            transport:
              playback.groupPreparation?.loaded === loaded
                ? { ...playback.groupPreparation.transport }
                : {},
          };
          playback.groupPreparation = preparation;
          const isCurrent = () =>
            playback.synced === group &&
            stateOf(playback).player.playbackId === player.playbackId &&
            grouped(playback) &&
            playback.loaded === loaded &&
            playback.generation === generation &&
            playback.groupPreparation === preparation;
          void groupMedia(playback, player.playbackId!)
            .then(({ media, resolved }) => {
              if (!isCurrent()) return;
              for (const output of playback.outputs)
                requireOutput(output, output.local ? output.deviceId : "");
              if (media.playbackId !== loaded.playbackId)
                throw new Error("What plays changed meanwhile. Try again.");
              playback.resolved = resolved;
              playback.media = media;
              const current = stateOf(playback).player,
                { asked, carrying, place } = playback;
              const behindMs =
                asked && place && place.at - asked - place.position * 1000;
              group.send(
                transportLoad(
                  {
                    ...loaded,
                    ...media,
                    ...groupSelection(playback),
                    ...(loaded.radio &&
                    carrying &&
                    behindMs !== undefined &&
                    behindMs > -1000
                      ? { since: Date.now() + behindMs }
                      : {}),
                    ...(loaded.radio || media?.live
                      ? {}
                      : carrying && place
                        ? { startPosition: place.position, since: place.at }
                        : { startPosition: current.position }),
                    paused: playback.session.isPaused,
                    preferences: {
                      ...loaded.preferences!,
                      ...(current.speed ? { speed: current.speed } : {}),
                    },
                  },
                  preparation.transport
                )
              );
              syncMembers(playback);
              playback.groupPreparation = undefined;
            })
            .catch((reason: unknown) => {
              if (isCurrent()) {
                playback.groupPreparation = undefined;
                relieve(playback);
                unavailable(
                  playback,
                  reason instanceof Error
                    ? reason.message
                    : "The sound didn't start. Try again."
                );
              }
            });
        }
      }
      if (playback.renderer) {
        send(playback.renderer, playerCommand({ type: "stop" }));
        playback.renderer = null;
      }
      show(playback);
    } else if (playback.synced) {
      const held = {
        paused: stateOf(playback).player.status === "paused",
        pauses: playback.session.pauses,
        position: playback.session.position,
      };
      const [output] = playback.outputs;
      const tab = output && newest(output.deviceId);
      const tabGoesOn = !!tab && !source && canGoOn(playback, tab);
      const staysInGroup =
        !tabGoesOn && keepsGroup && playsInGroup(playback, output);
      if (tabGoesOn || staysInGroup) playback.groupPreparation = undefined;
      if (staysInGroup) {
        syncMembers(playback);
        show(playback);
        return;
      }
      relieve(playback);
      if (tabGoesOn) retire(playback, playback.synced, tab);
      else playback.synced.close();
      playback.synced = undefined;
      const { playbackId } = stateOf(playback).player;
      if (
        tab &&
        !source &&
        playback.screens.get(tab)?.playbackId === playbackId
      )
        playback.screens.delete(tab);
      show(playback);
      if (tab && !source) {
        playback.renderer = tab;
        if (tabGoesOn) {
          deliver(playback, {
            type: "follow",
            playbackId: playbackId!,
            follow: null,
            compressor: playback.compressor,
            fx: playback.fx,
            tone: toneIn(playback),
          });
          level(playback);
        }
        const generation = playback.generation;
        if (
          playbackId &&
          playback.loaded?.playbackId === playbackId &&
          active(stateOf(playback).player.status)
        )
          void directMedia(playback, tab, playbackId).then(
            ({ prepared, resolved, media }) => {
              const shown = playback.outputs.find(
                (one) => one.deviceId === deviceOf(tab)
              );
              if (
                !playback.synced &&
                playback.renderer === tab &&
                newest(deviceOf(tab)) === tab &&
                playback.generation === generation &&
                stateOf(playback).player.playbackId === playbackId &&
                shown &&
                allows(shown, shown.local ? shown.deviceId : "")
              ) {
                playback.resolved = resolved;
                playback.media = media;
                if (!tabGoesOn) playback.session.reload(prepared, false, held);
              }
            },
            (reason: unknown) => {
              if (
                !tabGoesOn &&
                !playback.synced &&
                playback.renderer === tab &&
                playback.generation === generation &&
                stateOf(playback).player.playbackId === playbackId
              )
                unavailable(
                  playback,
                  reason instanceof Error
                    ? reason.message
                    : "The sound didn't start. Try again."
                );
            }
          );
      }
    }
    if (source && !grouped(playback)) {
      const failed = bufferFailed(playback);
      const output = playback.outputs.find(
        (one) =>
          ((one.picture && source.video) || (one.sound && source.audio)) &&
          newest(one.deviceId) &&
          !(failed && live.relayed(source.id, one.deviceId))
      );
      playback.renderer = output ? (newest(output.deviceId) ?? null) : null;
      if (playback.renderer && active(stateOf(playback).player.status))
        playback.session.reload();
      else {
        live.closePlayback(playback.id);
        if (failed && playback.outputs.some((one) => newest(one.deviceId)))
          unavailable(playback, failed);
      }
    }
    offline(playback);
  };
  const offline = (
    playback: Playback,
    deviceId = playback.outputs[0]?.deviceId,
    brokeOff = false
  ) => {
    if (
      intentOf(playback) === "live" ||
      !deviceId ||
      mpvPlayback === playback ||
      playback.outputs.some((output) => newest(output.deviceId))
    )
      return;
    const { playbackId } = stateOf(playback).player;
    if (playback.synced && playbackId)
      playback.synced.send({ type: "pause", playbackId, paused: true });
    if (playback.groupPreparation)
      playback.groupPreparation.transport.paused = true;
    playback.session.wait(`${nameOf(deviceId)} is offline.`, brokeOff);
  };
  const createPlayback = (id: string = SecureRandom.uuidV4Unsafe()) => {
    const saved = store.playback(id);
    const playback = {
      id,
      outputs: [],
      mixTrim: saved.mixTrim(),
      compressor: saved.compressor(),
      fx: saved.fx(),
      inSync: saved.inSync(),
      privateTrims: new Map(),
      renderer: null,
      screens: new Map(),
    } as unknown as Playback;
    const prepareMedia = async (
      resolved: MediaSource & { headers?: Record<string, string> },
      pending: NonNullable<Playback["pending"]>,
      signal: AbortSignal,
      next?: QueueEntry
    ) => {
      signal.throwIfAborted();
      const { playbackId } = pending.resolved;
      const { headers = {}, preview: _preview, ...original } = resolved;
      const media = pending.moving
        ? original
        : await repackaged(playback, playbackId, original, signal);
      const tab = pending.tab;
      if (
        media.mpv &&
        !(playback.joining
          ? playback.joining.deviceId === hostId()
          : playback.outputs.some((output) => output.deviceId === hostId()))
      )
        throw new Error(`This channel plays only on ${nameOf(hostId())}.`);
      const entry =
        next ??
        stateOf(playback).queue.find(
          (item) => item.id === stateOf(playback).currentEntryId
        );
      let isLiveMedia = media.metadata?.endless ?? !!entry?.endless;
      const output = pending.moving
        ? (pending.resolved.output ?? { picture: true, sound: true })
        : { ...sourceOutput(playback) };
      const preparation = createSourcePreparation(
        signal,
        passThrough.reader(playbackId)
      );
      const picked = entry?.liveSourceId
        ? media
        : await preparation.select(
            { ...media, headers },
            output,
            sourceSelection(playback, !!next)
          );
      let preview: ReturnType<typeof hlsPreview>;
      if (!isLiveMedia && entry && /^https?:/u.test(entry.source))
        isLiveMedia = await preparation
          .live(picked.source, picked, (master, playlist) => {
            preview = hlsPreview(master.url, master.lines.join("\n"), {
              url: playlist.url,
              text: playlist.lines.join("\n"),
            });
          })
          .catch(() => false);
      if (!isLiveMedia && preview) resolved.preview ??= preview;
      const prepared = entry?.liveSourceId
        ? media
        : await passThrough.prepare(
            playbackId,
            picked,
            headers,
            tab?.data.origin
              ? deviceTarget(tab, playbackId)
              : picked.publicNetwork
                ? {
                    origin: await passThrough.coreOrigin(),
                    userAgent: "Couch",
                    relay: true,
                  }
                : null,
            signal,
            webAudio(playback, tab ? deviceOf(tab) : undefined)
          );
      const groupSound =
        grouped(playback) &&
        (playback.outputs.some((one) => one.sound) ||
          (isLiveMedia && !media.radio && !media.mpegts)) &&
        media.hasAudio !== false;
      const coreSelected =
        groupSound && !entry?.liveSourceId
          ? await preparation.select(
              { ...media, headers },
              { picture: false, sound: true },
              sourceSelection(playback, !!next)
            )
          : media;
      if (groupSound && pending.resolved.output)
        pending.resolved.output = { ...pending.resolved.output, sound: true };
      const coreRelay =
        groupSound &&
        (media.publicNetwork ||
          !!coreSelected.audioManifest ||
          (!entry?.liveSourceId && coreSelected.hls));
      const core = coreRelay
        ? await passThrough.prepare(
            playbackId,
            { ...coreSelected, mpv: false },
            headers,
            {
              origin: await passThrough.coreOrigin(),
              userAgent: "Couch",
              relay: true,
            },
            signal,
            true
          )
        : coreSelected;
      const coreHeaders = coreRelay ? {} : headers;
      signal.throwIfAborted();
      if (
        playback.generation !== pending.generation ||
        (!next && playback.pending !== pending)
      ) {
        if (
          !pending.moving &&
          !playback.moving &&
          playback.pending === pending &&
          stateOf(playback).player.playbackId === playbackId &&
          playback.outputs.length
        )
          return null;
        throw new Error("The devices changed meanwhile. Try again.");
      }
      for (const wanted of playback.joining
        ? [playback.joining]
        : playback.outputs)
        requireOutput(wanted, wanted.local ? wanted.deviceId : "");
      pending.media = {
        playbackId,
        source: core.source,
        audioSource: core.audioSource,
        headers: coreHeaders,
        publicNetwork: media.publicNetwork,
        live: isLiveMedia,
        mpegts: media.mpegts,
        audioOnly: media.audioOnly,
        hasAudio: media.hasAudio,
        duration: media.metadata?.duration ?? entry?.duration,
        ...(entry?.liveSourceId ? { liveSourceId: entry.liveSourceId } : {}),
      };
      return isLiveMedia
        ? { ...prepared, metadata: { ...prepared.metadata, endless: true } }
        : prepared;
    };
    const prepareResolution = async (
      resolved: NonNullable<Playback["resolved"]>,
      tab: Socket<SocketData> | null | undefined,
      signal: AbortSignal
    ) => {
      const pending: NonNullable<Playback["pending"]> = {
        resolved,
        tab,
        generation: playback.generation,
        moving: playback.moving,
      };
      playback.pending = pending;
      try {
        let media = await resolved.media;
        while (true) {
          while (
            !pending.moving &&
            playback.pending === pending &&
            stateOf(playback).player.playbackId ===
              pending.resolved.playbackId &&
            playback.outputs.length
          ) {
            const output = { ...sourceOutput(playback) };
            pending.tab = decidingTab(playback);
            pending.generation = playback.generation;
            if (
              media.mpv ||
              (coversOutput(pending.resolved.output, output) &&
                (!pending.tab || pending.resolved.vp9 === pending.tab.data.vp9))
            )
              break;
            const state = stateOf(playback),
              entry = state.queue.find(
                (item) => item.id === state.currentEntryId
              );
            if (!entry) throw new Error("This isn't playing anymore.");
            pending.resolved = {
              playbackId: resolved.playbackId,
              vp9: pending.tab?.data.vp9 ?? true,
              output,
              media: resolveEntry(
                entry,
                resolved.playbackId,
                signal,
                pending.tab,
                playback,
                output
              ),
            };
            // oxlint-disable-next-line no-await-in-loop -- begins anew only when the devices changed meanwhile
            media = await pending.resolved.media;
          }
          // oxlint-disable-next-line no-await-in-loop -- begins anew only when the devices changed meanwhile
          const prepared = await prepareMedia(media, pending, signal);
          if (prepared !== null) return prepared;
        }
      } catch (error) {
        if (playback.pending === pending) playback.pending = undefined;
        throw error;
      }
    };
    const prepareNext = async (
      entry: QueueEntry,
      ahead: NonNullable<Playback["ahead"]>,
      tab: Socket<SocketData> | null | undefined,
      output: { picture: boolean; sound: boolean }
    ) => {
      const playbackId = SecureRandom.uuidV4Unsafe(),
        vp9 = tab?.data.vp9 ?? true,
        resolved = { playbackId, vp9, output, media: ahead.media },
        pending = { resolved, tab, generation: playback.generation },
        next: NonNullable<typeof ahead.next> = { playbackId, pending };
      ahead.next = next;
      const found = await ahead.media;
      if (!isMusic(entry, found)) return;
      const media = await prepareMedia(found, pending, shutdown.signal, entry);
      if (!media || media.metadata?.endless || playback.ahead?.next !== next)
        return;
      next.media = media;
      playback.session.prepared(playbackId, media);
    };
    playback.session = createSession(
      {
        ...store,
        ...saved,
        saveProgress(...progress) {
          const isWatched = store.saveProgress(...progress);
          const [, item, entry, next] = progress;
          if (
            item.watched &&
            item.lastPlayedAt &&
            entry &&
            !next &&
            seriesOfEntry(entry)
          )
            void continuing.follow(entry, item.lastPlayedAt);
          if (isWatched) queueMicrotask(() => invalidate("for-later"));
          return isWatched;
        },
      },
      (command) => sendPlayer(playback, command),
      (state, clock) => publish(playback, state, clock),
      {
        systemAudio,
        invalidate: (...domains) => invalidate(...domains),
        resolveContinuation: (entry, signal) =>
          entry.liveSourceId ? null : continuation(entry, signal),
        ...(systemAudio
          ? {
              prepareAudio: (entry?: QueueEntry) => {
                const source = live.source(
                  entry?.liveSourceId ?? sourceOf(playback) ?? ""
                );
                const output = (
                  playback.joining ? [playback.joining] : mixOf(playback)
                ).find((one) => one.deviceId === hostId());
                return output ? prepareOutput(output, source) : "";
              },
            }
          : {}),
        resolveSource: async (entry, playbackId, signal) => {
          const tab = playback.next ?? decidingTab(playback);
          const output = { ...sourceOutput(playback) };
          return prepareResolution(
            {
              playbackId,
              vp9: tab?.data.vp9 ?? true,
              output,
              media: resolveEntry(
                entry,
                playbackId,
                signal,
                tab,
                playback,
                output
              ),
            },
            tab,
            signal
          );
        },
        prepareRecoveredSource: async (media, playbackId, signal) => {
          const tab = playback.next ?? decidingTab(playback);
          return prepareResolution(
            {
              playbackId,
              vp9: tab?.data.vp9 ?? true,
              output: { ...sourceOutput(playback) },
              media: Promise.resolve(media),
            },
            tab,
            signal
          );
        },
        comesNext: (entry) => {
          if (!/^(?:web|https?):/u.test(entry.source)) return;
          const tab = decidingTab(playback),
            output = { ...sourceOutput(playback) },
            key = aheadKey(entry, tab, playback, output);
          if (playback.ahead?.key !== key) {
            const media = resolveEntry(
              entry,
              AHEAD,
              shutdown.signal,
              tab,
              playback,
              output
            );
            media.catch(() => {});
            playback.ahead = { key, until: Date.now() + aheadMs, media };
          }
          const { ahead } = playback;
          if (
            (!ahead.next ||
              ahead.next.pending.generation !== playback.generation) &&
            Date.now() < ahead.until &&
            grouped(playback) === !!playback.synced &&
            !placeOf(entry)
          )
            void prepareNext(entry, ahead, tab, output).catch(() => {});
        },
        takeNext: (entry) => {
          const { media, pending, playbackId } = nextOf(playback, entry) ?? {};
          if (
            !media ||
            (!playback.synced && Date.now() >= playback.ahead!.until)
          )
            return;
          playback.ahead = undefined;
          playback.pending = pending;
          hide(
            playback,
            stateOf(playback).player.status === "ended" ? playbackId : undefined
          );
          return { playbackId: playbackId!, media };
        },
        observe: (player) => subtitles.observe(player),
        stopped: (playbackId) => subtitles.stopped(playbackId),
        moved: (from, to) => subtitles.moved(from, to),
        entered: () => playback.entered?.(),
      }
    );
    playbacks.set(id, playback);
    return playback;
  };
  const namedOutputs = (on: PlayOutput[], actorId: string) =>
    on.map(({ deviceId, picture, sound: hasSound }): Output => {
      requireControl(deviceId, actorId);
      if (on.length > 1 && !newest(deviceId))
        throw new Error(`${nameOf(deviceId)} is offline.`);
      const allowed = outputFor(deviceId, actorId),
        output = {
          ...allowed,
          picture: picture ?? (hasSound === false || allowed.picture),
          sound: hasSound ?? (picture === false || allowed.sound),
        };
      requireOutput(output, actorId);
      requireReplacement(deviceId, actorId);
      return output;
    });
  const showPlay = (
    actorId: string,
    playback: Playback,
    deviceId: string,
    keeps: boolean
  ) => {
    if (keeps) {
      remoteControllers.delete(actorId);
      savePlaysOn(actorId, deviceId);
    }
    if (!remoteControllers.has(actorId)) look(actorId, playback);
  };
  const splitOf = (on: PlayOutput[]) =>
    new Set(
      on
        .filter(
          ({ picture, sound: hasSound }) =>
            picture === false || hasSound === false
        )
        .map((output) => output.deviceId)
    );
  const completed = (playback: Playback, deviceId: string, actorId: string) => {
    const online = playback.outputs.filter((output) => newest(output.deviceId));
    if (
      !playback.split?.has(deviceId) ||
      (online.some((output) => output.picture) &&
        online.some((output) => output.sound))
    )
      return playback.outputs;
    playback.split.delete(deviceId);
    const allowed = outputFor(deviceId, actorId);
    return playback.outputs.map((output) =>
      output.deviceId === deviceId
        ? {
            ...output,
            picture: output.picture || allowed.picture,
            sound: output.sound || allowed.sound,
          }
        : output
    );
  };
  const own = (
    actor: PlaybackActor | undefined,
    source?: LiveSource,
    place = playsOn(actor?.deviceId ?? hostId()).deviceId
  ) => {
    const actorId = actor?.deviceId ?? hostId(),
      on = actor && playOn.get(actor),
      outputs = on && namedOutputs(on, actorId),
      deviceId = outputs?.[0]?.deviceId ?? place;
    requireControl(deviceId, actorId);
    const stays = (playback: Playback) => {
      const mix = mixOf(playback).map((output) => output.deviceId);
      if (intentOf(playback) === "live") return !on && deviceId !== actorId;
      return (
        !on ||
        (mix.length === on.length &&
          on.every((output) => mix.includes(output.deviceId)))
      );
    };
    let playback = on ? servedBy(deviceId) : memberOf(deviceId);
    if (playback && stays(playback)) {
      requireProgramme(playback, actorId);
      if (isStopped(playback))
        for (const [id, { had, picked }] of views)
          if (id !== actorId)
            views.set(id, {
              had: had === playback.id ? undefined : had,
              picked: picked === playback.id ? undefined : picked,
            });
      const next = source
        ? playback.outputs
        : (outputs ?? completed(playback, deviceId, actorId));
      if (next !== playback.outputs) assign(playback, next);
    } else {
      if (playback && intentOf(playback) !== "live")
        requireProgramme(playback, actorId);
      playback = createPlayback();
      playback.createdFor = actor;
      assign(playback, outputs ?? [outputFor(deviceId, actorId)]);
    }
    if (on) playback.split = splitOf(on);
    showPlay(actorId, playback, deviceId, !!on && !source);
    playback.outputs = playback.outputs.map((output) => ({
      ...output,
      local: output.local || output.deviceId === actorId,
    }));
    return playback;
  };
  const queuesOn = (actorId: string) =>
    !chosen.has(actorId) &&
    !remoteControllers.has(actorId) &&
    !store.deviceTv(actorId) &&
    newest(hostId()) &&
    shares(hostId(), actorId)
      ? hostId()
      : undefined;
  const viewed = (actor: PlaybackActor | undefined) => {
    const actorId = actor?.deviceId ?? hostId(),
      playback = lookedAt(actorId) ?? own(actor, undefined, queuesOn(actorId));
    requireProgramme(playback, actorId);
    return playback;
  };
  const queued = (actor: PlaybackActor | undefined) => {
    const actorId = actor?.deviceId ?? hostId();
    if (
      remoteControllers.has(actorId) ||
      actorId === hostId() ||
      store.deviceTv(actorId)
    )
      return viewed(actor);
    const inView = views.has(actorId)
      ? lookedAt(actorId)
      : memberOf(playsOn(actorId).deviceId);
    const isShared = ({ outputs }: Playback) =>
      outputs.length !== 1 ||
      !outputs[0]?.local ||
      outputs[0].deviceId === hostId();
    const isHeard = (playback: Playback) =>
      !!playback.outputs.length || !sourceOf(playback);
    const takesQueue = (playback: Playback) =>
      isShared(playback) && isHeard(playback) && intentOf(playback) !== "live";
    const playback =
      (inView?.outputs.length && goesOn(inView) ? inView : undefined) ??
      houseHears(actorId, (one) => goesOn(one) && takesQueue(one)) ??
      (inView && isHeard(inView) ? inView : undefined) ??
      houseHears(actorId, takesQueue) ??
      own(actor, undefined, queuesOn(actorId));
    requireProgramme(playback, actorId);
    look(actorId, playback);
    return playback;
  };
  const mediaPlayback = (actor: PlaybackActor | undefined, playNow: boolean) =>
    playNow ? own(actor) : queued(actor);
  const present = (playback: Playback, actor: PlaybackActor | undefined) => {
    const actorId = actor?.deviceId ?? hostId();
    requirePlayback(playback, actorId);
    if (!playback.outputs.length) {
      const on = actor && playOn.get(actor),
        asked = on && namedOutputs(on, actorId),
        deviceId = asked?.[0]?.deviceId ?? playsOn(actorId).deviceId,
        mix = on ? undefined : servedBy(deviceId),
        outputs =
          asked ??
          (mix
            ? completed(mix, deviceId, actorId)
            : [outputFor(deviceId, actorId)]);
      requireControl(deviceId, actorId);
      for (const output of outputs)
        requireReplacement(output.deviceId, actorId);
      if (mix) {
        for (const output of outputs) release(mix, output.deviceId);
        reconcile(mix);
      }
      assign(playback, outputs);
      playback.split = on ? splitOf(on) : mix?.split;
      if (outputs.length > 1) reconcile(playback);
      showPlay(actorId, playback, deviceId, !!on);
    }
    playback.outputs = playback.outputs.map((output) => ({
      ...output,
      local: output.local || output.deviceId === actorId,
    }));
    return playback;
  };
  const shownPlayback = (
    id: string,
    actor: PlaybackActor | undefined,
    playNow: boolean
  ) => {
    const playback = playbacks.get(id);
    if (!playback) throw new Error("This isn't playing anymore.");
    requireProgramme(playback, actor?.deviceId ?? hostId());
    return playNow ? present(playback, actor) : playback;
  };
  const sendTo = async (
    playback: Playback,
    output: Output,
    authorize: () => void,
    actor: string,
    resumes = !!playback.choosing
  ) => {
    const permitted = () => {
      authorize();
      if (!output.picture && !output.sound)
        throw new Error("That device isn't available anymore. Choose another.");
      requireOutput(output, actor);
      requireReplacement(output.deviceId, actor);
      requireReceiver(playback, output.deviceId);
      prepareOutput(output, live.source(sourceOf(playback) ?? ""));
    };
    permitted();
    if (playback.moving)
      throw new ControllerError(
        "It's already moving. Try again in a moment.",
        409
      );
    const tab = newest(output.deviceId);
    if (!tab) throw new Error(`${nameOf(output.deviceId)} is offline.`);
    if (mpvPlayback === playback)
      throw new Error(`This channel plays only on ${nameOf(hostId())}.`);
    if (
      playback.outputs.length === 1 &&
      playback.outputs[0]!.deviceId === output.deviceId
    )
      return;
    const here = playback.outputs.find(
        ({ deviceId }) => deviceId === output.deviceId
      ),
      { subtitleDelay, tracks } = stateOf(playback).player;
    if (
      playback.synced &&
      here?.sound &&
      (playback.loaded?.radio || here.picture === output.picture) &&
      output.sound &&
      !(here.picture && playback.screens.get(tab)?.error) &&
      !subtitleDelay &&
      !tracks?.some((track) => track.kind === "subtitle" && track.selected) &&
      playsInGroup(playback, here)
    ) {
      for (const { deviceId } of playback.outputs)
        if (deviceId !== output.deviceId) release(playback, deviceId);
      playback.outputs = [output];
      reconcile(playback);
      broadcast();
      return;
    }
    const { playbackId } = stateOf(playback).player;
    if (resumes && playbackId)
      await playback.session.command(
        { type: "pause", playbackId, paused: false },
        permitted
      );
    const thisMove = (playback.moving = Symbol());
    const generation = playback.generation,
      source = live.source(sourceOf(playback) ?? "");
    const current = () => {
      permitted();
      if (
        playback.moving !== thisMove ||
        playback.generation !== generation ||
        source !== live.source(sourceOf(playback) ?? "") ||
        !sockets.has(tab) ||
        newest(output.deviceId) !== tab
      )
        throw new Error("Something changed meanwhile. Try again.");
    };
    playback.next = tab;
    playback.joining = output;
    try {
      await playback.session.move(() => {
        current();
        assign(playback, [output]);
        playback.renderer = tab;
      }, current);
    } finally {
      if (playback.moving === thisMove) {
        if (playback.pending?.moving === thisMove) playback.pending = undefined;
        playback.next = undefined;
        playback.joining = undefined;
        playback.moving = undefined;
      }
    }
    broadcast();
  };
  const resume = async (
    playback: Playback,
    authorize: () => void,
    actor: string
  ) => {
    const tv = store.deviceTv(actor),
      deviceId = tv ? actor : playsOn(actor).deviceId;
    const free = () => {
      authorize();
      requireControl(deviceId, actor);
      const other = memberOf(deviceId);
      if (other && other !== playback)
        throw new ControllerError(
          `${nameOf(deviceId)} is playing something else. Stop it there, then press Play again.`,
          409
        );
    };
    free();
    try {
      playback.resuming = sendTo(
        playback,
        outputFor(deviceId, actor),
        free,
        actor,
        true
      );
      await playback.resuming;
    } catch (error) {
      if (!playback.outputs.length) playback.session.wait(waitingForDevice);
      throw error;
    } finally {
      playback.resuming = undefined;
    }
    if (!tv) return;
    remoteControllers.delete(actor);
    look(actor, playback);
    broadcast();
  };
  const requireOutputDelay = (playback: Playback, deviceId: string) => {
    if (!syncing(playback, deviceId))
      throw new ControllerError(
        `Sync adjustment applies while ${nameOf(deviceId)} plays in sync with other devices.`,
        409
      );
  };
  const setOutput = async (
    playback: Playback,
    deviceId: string,
    change: { picture?: boolean; sound?: boolean; delay?: number },
    authorize: () => void,
    actor: string
  ) => {
    authorize();
    requireOutput(
      {
        deviceId,
        picture: change.picture === true,
        sound: change.sound === true || change.delay !== undefined,
      },
      actor
    );
    if (change.picture || change.sound) requireReceiver(playback, deviceId);
    if (change.delay !== undefined) {
      requireOutputDelay(playback, deviceId);
      sendspin.setDelay(deviceId, change.delay);
    }
    if (change.picture === undefined && change.sound === undefined) return;
    const joining =
      playback.joining?.deviceId === deviceId ? playback.joining : undefined;
    const current =
      playback.outputs.find((output) => output.deviceId === deviceId) ??
      joining;
    if (current)
      requireOutput(
        {
          deviceId,
          picture: change.picture !== undefined && current.picture,
          sound: change.sound !== undefined && current.sound,
        },
        actor
      );
    const next: Output = {
      deviceId,
      picture: change.picture ?? current?.picture ?? false,
      sound: change.sound ?? current?.sound ?? false,
      local: current?.local || deviceId === actor,
    };
    requireOutput(next, next.local ? deviceId : actor);
    if (next.sound && !current?.sound)
      prepareOutput(next, live.source(sourceOf(playback) ?? ""));
    if (next.picture !== current?.picture || next.sound !== current?.sound)
      playback.split?.delete(deviceId);
    if (joining) {
      Object.assign(joining, next);
      return;
    }
    if (!current && !playback.outputs.length) {
      if (next.picture || next.sound)
        await sendTo(playback, next, authorize, actor);
      return;
    }
    const playbackId = stateOf(playback).player.playbackId,
      source = live.source(sourceOf(playback) ?? ""),
      tab = playback.renderer,
      joinsLive = source?.intent === "live" && !memberOf(deviceId);
    let direct: Awaited<ReturnType<typeof directMedia>> | undefined;
    if (
      !playback.synced &&
      !source &&
      current &&
      (next.picture || next.sound) &&
      (next.picture !== current.picture || next.sound !== current.sound) &&
      tab &&
      playbackId &&
      playback.resolved?.playbackId === playbackId
    ) {
      const generation = (playback.generation = (playback.generation ?? 0) + 1);
      direct = await directMedia(
        playback,
        tab,
        playbackId,
        webAudio(playback),
        next
      );
      authorize();
      if (
        playback.generation !== generation ||
        playback.synced ||
        playback.renderer !== tab ||
        newest(deviceId) !== tab ||
        stateOf(playback).player.playbackId !== playbackId ||
        !playback.outputs.includes(current)
      )
        throw new Error("Something changed meanwhile. Try again.");
      requireOutput(next, next.local ? deviceId : actor);
    }
    if (!current) {
      if (!next.picture && !next.sound) return;
      if (mpvPlayback === playback)
        throw new Error(`This channel plays only on ${nameOf(hostId())}.`);
      if (!newest(deviceId)) throw new Error(`${nameOf(deviceId)} is offline.`);
      const previous = servedBy(deviceId);
      requireReplacement(deviceId, actor);
      if (previous) {
        release(previous, deviceId);
        reconcile(previous);
      }
      claim(playback, deviceId);
      playback.outputs = [...playback.outputs, next];
    } else if (!next.picture && !next.sound) leave(playback, deviceId);
    else {
      playback.outputs = playback.outputs.map((output) =>
        output === current ? next : output
      );
    }
    playback.generation = (playback.generation ?? 0) + 1;
    if (
      playback.choosing &&
      source &&
      playbackId &&
      ((next.picture && source.video) || (next.sound && source.audio))
    ) {
      await playback.session.command(
        { type: "pause", playbackId, paused: false },
        authorize
      );
      if (
        playback.synced &&
        playback.loaded?.playbackId === playbackId &&
        playback.heard?.playbackId !== playbackId
      )
        playback.session.reload();
      playback.choosing = undefined;
    }
    if (
      deviceId === hostId() &&
      (next.picture || next.sound) &&
      playbackId &&
      playback.hostMpv?.has(playbackId) &&
      mpvPlayback !== playback
    )
      playback.session.reload();
    reconcile(playback);
    if (direct) {
      playback.resolved = direct.resolved;
      playback.media = direct.media;
      playback.session.reload(direct.prepared);
    }
    if (!playback.synced && current && next.sound !== current.sound)
      level(playback);
    broadcast(joinsLive ? [deviceId, actor] : undefined);
  };
  const arrange = async (
    playback: Playback,
    on: PlayOutput[],
    authorize: () => void,
    actor: string
  ) => {
    const currentOf = (deviceId: string) =>
      playback.outputs.find((output) => output.deviceId === deviceId);
    const allowed = () => {
      authorize();
      const joining = namedOutputs(
        on.filter(({ deviceId }) => !currentOf(deviceId)),
        actor
      );
      if (joining.length && mpvPlayback === playback)
        throw new Error(`This channel plays only on ${nameOf(hostId())}.`);
      const next = on.flatMap(
        ({ deviceId, picture, sound: hasSound }): Output[] => {
          const joins = joining.find((output) => output.deviceId === deviceId);
          if (joins) return [joins];
          const current = currentOf(deviceId)!;
          const output = {
            ...current,
            picture: picture ?? current.picture,
            sound: hasSound ?? current.sound,
          };
          return output.picture || output.sound ? [output] : [];
        }
      );
      if (!next.length) throw new Error("Choose a device that plays it.");
      for (const { deviceId } of joining) {
        if (!newest(deviceId))
          throw new Error(`${nameOf(deviceId)} is offline.`);
        requireReceiver(playback, deviceId);
      }
      for (const current of playback.outputs) {
        const changed = next.find(
          (output) => output.deviceId === current.deviceId
        );
        requireOutput(
          {
            deviceId: current.deviceId,
            picture: (changed?.picture ?? false) !== current.picture,
            sound: (changed?.sound ?? false) !== current.sound,
          },
          actor
        );
      }
      const touched = new Set(
        [...on, ...playback.outputs].map((output) => output.deviceId)
      );
      if (
        [...touched].some((deviceId) => lockedByLive(actor, deviceId, playback))
      )
        throw new ControllerError(LIVE_AUDIENCE_ONLY, 403);
      return next;
    };
    if (playback.moving)
      throw new ControllerError(
        "It's already moving. Try again in a moment.",
        409
      );
    if (!playback.outputs.length)
      throw new ControllerError("Play it somewhere first.", 409);
    const next = allowed(),
      left = playback.outputs
        .map((output) => output.deviceId)
        .filter(
          (deviceId) => !next.some((output) => output.deviceId === deviceId)
        );
    const [only] = next;
    if (next.length === 1 && only) {
      const current = currentOf(only.deviceId);
      if (current && !left.length)
        await setOutput(
          playback,
          only.deviceId,
          { picture: only.picture, sound: only.sound },
          authorize,
          actor
        );
      else await sendTo(playback, only, () => void allowed(), actor);
    } else {
      const source = live.source(sourceOf(playback) ?? "");
      for (const output of next) {
        const current = currentOf(output.deviceId);
        if (output.sound && !current?.sound) prepareOutput(output, source);
        if (
          output.picture !== current?.picture ||
          output.sound !== current?.sound
        )
          playback.split?.delete(output.deviceId);
      }
      assign(playback, next, source);
      const { playbackId } = stateOf(playback).player;
      if (
        playbackId &&
        playback.hostMpv?.has(playbackId) &&
        next.some((output) => output.deviceId === hostId())
      )
        playback.session.reload();
      reconcile(playback);
      if (!playback.synced) level(playback);
    }
    broadcast();
  };
  const setSound = async (
    deviceId: string,
    change: { volume?: number; muted?: boolean },
    authorize: () => void,
    actor: string
  ) => {
    const permitted = () => {
      authorize();
      requireOutput({ deviceId, picture: false, sound: true }, actor);
    };
    permitted();
    if (systemAudio && deviceId === hostId()) {
      if (change.volume !== undefined)
        await soundRouting!.volume(change.volume, permitted);
      if (change.muted !== undefined)
        await soundRouting!.mute(change.muted, permitted);
      return;
    }
    const previous = soundOf(deviceId);
    const moved = change.volume !== undefined && moving.delete(deviceId);
    if (
      !moved &&
      (change.volume === undefined || change.volume === previous.volume) &&
      (change.muted === undefined || change.muted === previous.muted)
    )
      return;
    store.saveDeviceSound(deviceId, change);
    const playback = servedBy(deviceId);
    if (playback) {
      playback.leaving?.end();
      level(playback);
    }
    broadcast();
  };
  const moveTo = (
    deviceIds: string[],
    volumes: number[],
    by: Socket<SocketData>,
    levels?: number[]
  ) => {
    for (const [index, deviceId] of deviceIds.entries()) {
      requireOutput({ deviceId, picture: false, sound: true }, deviceOf(by));
      if (!systemAudio || deviceId !== hostId())
        moving.set(deviceId, {
          volume: volumes[index]!,
          by,
          before: levels?.[index],
        });
    }
    for (const playback of new Set(deviceIds.map(servedBy)))
      if (playback) level(playback);
  };
  const endMoving = (by: Socket<SocketData>, deviceId?: string) => {
    for (const [id, step] of moving)
      if (step.by === by && (deviceId ?? id) === id) {
        moving.delete(id);
        const playback = servedBy(id);
        if (playback) level(playback);
      }
  };
  const setTone = async (
    deviceId: string,
    tone: Tone,
    authorize: () => void,
    actor: string
  ) => {
    authorize();
    requireOutput({ deviceId, picture: false, sound: true }, actor);
    store.saveDeviceSound(deviceId, { tone });
    broadcast([deviceId, actor]);
    const playback = servedBy(deviceId);
    if (!playback) return;
    level(playback);
    if ((await loadReadable(playback)) || playback.synced || sourceOf(playback))
      return;
    const { playbackId } = stateOf(playback).player;
    if (playbackId)
      sendPlayer(playback, {
        type: "tone",
        playbackId,
        tone: toneIn(playback),
      });
  };
  const setVolume = async (
    deviceIds: string[],
    volume: number,
    authorize: () => void,
    actor: string,
    movedBy?: Socket<SocketData>,
    playback?: Playback
  ) => {
    const at = deviceIds.map((id) => playsAt(playback, id)),
      ownLevels = deviceIds.map((id) => soundOf(id).volume),
      silenced = deviceIds.map((id) => playback?.silenced?.get(id) ?? 0);
    const levels =
        [at, ownLevels, silenced].find((row) => Math.max(0, ...row)) ?? at,
      loudest = Math.max(0, ...levels);
    const volumes = levels.map((one) =>
      loudest ? Math.round((one * volume) / loudest) : volume
    );
    if (movedBy) return moveTo(deviceIds, volumes, movedBy, playback && levels);
    for (const [index, id] of deviceIds.entries())
      // oxlint-disable-next-line no-await-in-loop -- sets one device after another, and none after one that was refused
      await setSound(id, { volume: volumes[index] }, authorize, actor);
    if (playback && !volume && loudest)
      playback.silenced = new Map(
        deviceIds.map((id, index) => [id, levels[index]!])
      );
  };
  const setTrim = (playback: Playback, trim: number, actor: string) => {
    for (const output of playback.outputs)
      if (output.sound) {
        if (!outputFor(output.deviceId, actor).sound)
          playback.privateTrims.set(
            output.deviceId,
            trimOf(playback, output.deviceId)
          );
        else playback.privateTrims.delete(output.deviceId);
      }
    playback.mixTrim = trim;
    playback.trimActor = actor;
    store.playback(playback.id).saveMixTrim(trim);
    playback.leaving?.end();
    level(playback);
    broadcast();
  };
  const unsilence = (playback: Playback | undefined, actor = hostId()) => {
    if (playback?.mixTrim === 0 && intentOf(playback) !== "live")
      setTrim(playback, 100, actor);
  };
  const consented = (output: Output) => {
    const sharing = sharingOf(output.deviceId);
    return {
      ...output,
      picture: output.picture && (!!output.local || sharing.video),
      sound: output.sound && (!!output.local || sharing.audio),
    };
  };
  const applyConsent = () => {
    if (closed) return;
    for (const playback of all()) {
      let changed: string | undefined;
      if (playback.held) {
        const held = consented(playback.held);
        playback.held = held.picture || held.sound ? held : undefined;
      }
      for (const output of [...playback.outputs]) {
        const next = consented(output);
        if (next.picture === output.picture && next.sound === output.sound)
          continue;
        changed = output.deviceId;
        if (output.picture && !next.picture)
          for (const tab of playback.screens.keys())
            if (deviceOf(tab) === output.deviceId) {
              send(tab, playerCommand({ type: "stop" }));
              playback.screens.delete(tab);
            }
        if (!next.picture && !next.sound) {
          leave(playback, output.deviceId);
          const player = stateOf(playback).player;
          if (
            !playback.outputs.length &&
            playback.pending?.resolved.playbackId === player.playbackId &&
            !sourceOf(playback)
          ) {
            try {
              requireOutput(output, output.local ? output.deviceId : "");
            } catch (error) {
              playback.session.observe({
                ...player,
                playbackId: null,
                status: "unavailable",
                error:
                  error instanceof Error
                    ? error.message
                    : "That device doesn't let others play there anymore.",
              });
            }
          }
        } else
          playback.outputs = playback.outputs.map((item) =>
            item === output ? next : item
          );
      }
      const source = changed && live.source(sourceOf(playback) ?? "");
      if (
        source &&
        !playback.outputs.some(
          (output) =>
            (output.picture && source.video) || (output.sound && source.audio)
        )
      ) {
        const left = playback.outputs
          .filter((output) => !output.local)
          .map((output) => output.deviceId);
        for (const deviceId of left) leave(playback, deviceId);
        if (source.intent !== "live")
          choose(
            playback,
            changed!,
            `${nameOf(changed!)} doesn't let others play this there. Choose another device.`
          );
      }
      const trimChanged = refreshTrims(playback);
      if (changed || trimChanged) {
        playback.generation = (playback.generation ?? 0) + 1;
        const wasGroup = !!playback.synced;
        reconcile(playback);
        if (
          changed &&
          !wasGroup &&
          !playback.choosing &&
          !playback.synced &&
          playback.outputs.length &&
          mpvPlayback !== playback
        )
          playback.session.reload();
        else if (trimChanged && !playback.synced) level(playback);
      }
    }
    broadcast();
  };

  const common: Pick<
    SessionState,
    | "versions"
    | "installationName"
    | "setupStep"
    | "appearance"
    | "askEveryDevice"
    | "administratorClaimed"
    | "activeProfile"
    | "preferences"
    | "systemAudio"
  > = {
    askEveryDevice: store.askEveryDevice(),
    versions: {},
    installationName: store.installationName(),
    setupStep: store.setupStep(),
    appearance: {
      size: store.tvInterfaceSize(),
      confirmedSize: store.tvInterfaceSize(),
      preview: null,
    },
    administratorClaimed: store.administratorExists(),
    activeProfile: store.activeProfile(),
    preferences: store.playbackPreferences(store.activeProfile().id),
  };
  const idle = (): SessionState => ({
    queue: [],
    currentEntryId: null,
    activeProfile: common.activeProfile,
    player: {
      playbackId: null,
      status: "idle",
      position: 0,
      duration: null,
      volume: 0,
      seekable: false,
      error: null,
    },
  });
  let pending: "all" | Set<string> | undefined;
  const tell = (to: "all" | string[]) => {
    if (!pending) setImmediate(flush);
    pending =
      to === "all" || pending === "all"
        ? "all"
        : new Set([...(pending ?? []), ...to]);
  };
  const moments = 20;
  let opened = 0,
    moment = 0,
    turns: ReturnType<typeof setInterval> | undefined;
  const nextMoment = () => {
    const waiting = [...sockets].filter(({ data }) => data.waits);
    if (!waiting.length) {
      clearInterval(turns);
      turns = undefined;
      return;
    }
    moment = (moment + 1) % moments;
    const due = waiting.filter(({ data }) => data.moment === moment);
    if (due.length) tell(due.map(deviceOf));
  };
  const broadcast = (devices?: string[]) => {
    if (closed) return;
    queueMicrotask(() => {
      for (const playback of all())
        if (playback.synced && playback.ahead?.next?.media && !nextOf(playback))
          forgetNext(playback);
    });
    tell(devices ?? "all");
    if (pending === "all") return;
    for (const { data } of sockets) data.waits = true;
    turns ??= setInterval(nextMoment, 48);
  };
  const devicesChanged = (devices?: string[]) =>
    broadcast(
      devices?.every((id) => {
        const playback = memberOf(id);
        if (playback) return intentOf(playback) === "live";
        return (
          id !== hostId() &&
          ![...chosen].some(([by, to]) => to === id && by !== id)
        );
      })
        ? devices
        : undefined
    );
  const flush = () => {
    const to = pending;
    if (!to) return;
    pending = undefined;
    settleViews();
    if (closed || !sockets.size) return;
    const hears = (socket: Socket<SocketData>) =>
      to === "all" || to.has(deviceOf(socket));
    for (const socket of sockets) {
      if (!hears(socket)) continue;
      socket.data.waits = false;
      try {
        socket.data.authorize();
      } catch {
        sockets.delete(socket);
        socket.close(4001, "Pair this device again.");
        continue;
      }
    }
    for (const source of live.sources())
      if (liveStreams.has(source.id) && !buffered(source.id)) {
        liveStreams.end(source.id);
        queueMicrotask(() => live.upload(source.id, false));
      }
    for (const playback of all()) {
      const sourceId = sourceOf(playback),
        relayed = (deviceId: string) =>
          !!sourceId && !playback.synced && live.relayed(sourceId, deviceId);
      const delivery = `${intentOf(playback) === "live" ? "Live" : playback.synced ? "Synced" : "Direct"} on ${playback.outputs.map((output) => `${nameOf(output.deviceId)}${relayed(output.deviceId) ? (bufferFailed(playback) ? " (unavailable)" : " (buffered)") : ""}`).join(", ")}`;
      if (playback.outputs.length && playback.delivery !== delivery)
        log(`playback ${playback.id.slice(0, 8)} ${delivery}`);
      playback.delivery = delivery;
    }
    const outputsOf = (playback: Playback) =>
      playback.outputs.map((output): Output => {
        const sourceId = sourceOf(playback);
        const delay = sendspin.delay(output.deviceId);
        const { player } = stateOf(playback);
        const tab = newest(output.deviceId),
          screen = tab && playback.screens.get(tab),
          current =
            screen?.playbackId === player.playbackId &&
            screen.generation === playback.generation;
        const screenError =
          output.picture && current ? screen.error : undefined;
        const liveRelayed =
          !!sourceId &&
          !playback.synced &&
          live.relayed(sourceId, output.deviceId) &&
          !live.hosted(sourceId);
        const error =
          (systemAudio && output.deviceId === hostId() && output.sound
            ? common.systemAudio?.error
            : undefined) ||
          (playback.synced
            ? (sourceId ? sendspin.sourceError(sourceId) : undefined) ||
              player.error ||
              screenError ||
              sendspin.receiverError(output.deviceId)
            : liveRelayed
              ? bufferFailed(playback)
              : player.status === "error"
                ? (player.error ?? undefined)
                : undefined);
        const behind = tab && behindOf.get(tab);
        const joining = playback.synced
          ? (output.sound && !sendspin.started(output.deviceId)) ||
            (output.picture && !!screen && !(current && screen.started))
          : player.status === "loading";
        const state: ReceiverState | undefined = !active(player.status)
          ? undefined
          : error
            ? "cant-play"
            : output.sound &&
                playback.synced &&
                sendspin.stalled(output.deviceId)
              ? "stalled"
              : player.status !== "paused" && joining
                ? "joining"
                : (output.picture && behind?.picture) ||
                    (output.sound && behind?.sound)
                  ? "behind"
                  : liveRelayed ||
                      (!!tab && relayedLoads.get(tab) === player.playbackId)
                    ? "relayed"
                    : "playing";
        return {
          ...output,
          ...(error ? { error } : {}),
          ...(state ? { state } : {}),
          ...(delay === undefined ? {} : { delay }),
          ...(syncing(playback, output.deviceId) ? { delayActive: true } : {}),
        };
      });
    const outputViews = new Map(
      all().map((playback) => [playback, outputsOf(playback)])
    );
    const forEveryone = {
      ...common,
      playbacks: all().map((playback): PlaybackSummary => {
        const state = stateOf(playback);
        const cursor = state.queue.findIndex(
          (entry) =>
            entry.id === (state.currentEntryId ?? state.queueCursorEntryId)
        );
        const loaded =
          playback.loaded?.playbackId === state.player.playbackId
            ? playback.loaded
            : undefined;
        const source = live.source(sourceOf(playback) ?? "");
        const current = state.currentEntryId ? state.queue[cursor] : undefined,
          mediaId = current && playbackMediaId(current);
        const shown = current ?? state.queue[cursor + 1],
          series = shown && episodeSeries(shown);
        return {
          id: playback.id,
          title:
            source && (current || source.intent === "live")
              ? liveTitle(source)
              : (shown?.title ?? null),
          ...(series ? { series } : {}),
          thumbnail:
            pickImage(current?.images, { width: 200 })?.url ??
            current?.thumbnail,
          ...(mediaId ? { mediaId } : {}),
          ...(state.player.playbackId
            ? { playing: state.player.playbackId }
            : {}),
          running: isRunning(playback) || undefined,
          status: state.player.status,
          outputs: outputViews.get(playback)!,
          delivery: playback.synced ? "scheduled" : deliveryOf(playback),
          mode:
            intentOf(playback) === "live"
              ? "live"
              : deliveryOf(playback) === "scheduled"
                ? "relaxed"
                : "direct",
          plays: !source
            ? "media"
            : source.kind === "airplay"
              ? "airplay"
              : source.video
                ? "screen"
                : "sound",
          ...(mpvPlayback === playback ? { hostOnly: true } : {}),
          ...(common.askEveryDevice && playback.choosing
            ? { choosing: playback.choosing }
            : {}),
          ...(playback.held ? { held: playback.held } : {}),
          ...(playback.inSync ? { inSync: true } : {}),
          ...(sourceOf(playback)
            ? {
                liveSourceId: sourceOf(playback),
                audioOnly: !live.source(sourceOf(playback)!)?.video,
              }
            : loaded && (loaded.radio || playback.media?.audioOnly)
              ? { audioOnly: true }
              : {}),
        };
      }),
      devices: store.devices().map((device) => ({
        id: device.id,
        name: device.name,
        online: !!newest(device.id),
        updates: !!updateSocket(device.id),
        tv: store.deviceTv(device.id),
        ...(device.role === "host" ? { host: true as const } : {}),
        sharing: sharingOf(device.id),
        quality: newest(device.id)?.data.quality,
        ...soundOf(device.id),
      })),
      groups: store.groups(),
      liveSources: live.sources(),
    };
    const playbackViews = new Map<string, string>();
    const couchViews = new Map<string, string>();
    const outputMessages = new Map<Playback | undefined, string>();
    const edits = new Map<string, { message: string; text: string }>();
    const edited = (part: SessionPart, before: string, message: string) => {
      const made = edits.get(before);
      if (made?.message === message) return made.text;
      const edit = JSON.stringify({
        type: "edit",
        part,
        edit: editOf(before, message),
      } satisfies ServerMessage);
      const text = edit.length < message.length ? edit : message;
      edits.set(before, { message, text });
      return text;
    };
    const levels = new Map<Playback | undefined, Map<string, number>>();
    const levelAt = (playback: Playback | undefined, deviceId: string) => {
      let projected = levels.get(playback);
      if (!projected) {
        projected = new Map();
        levels.set(playback, projected);
      }
      if (!projected.has(deviceId))
        projected.set(deviceId, playsAt(playback, deviceId));
      return projected.get(deviceId)!;
    };
    const hearing = new Set(
      all().flatMap((playback) => [
        ...(playback.synced
          ? members(playback).map((member) => member.deviceId)
          : []),
        ...(playback.leaving ? [playback.leaving.deviceId] : []),
      ])
    );
    for (const socket of sockets) {
      if (!hears(socket)) continue;
      const actor = deviceOf(socket);
      const privateIds = new Set<string>();
      const ownShares = new Set<string>();
      for (const playback of playbacks.values()) {
        if (controls(playback, actor)) continue;
        privateIds.add(playback.id);
        if (live.source(sourceOf(playback) ?? "")?.deviceId === actor)
          ownShares.add(playback.id);
      }
      const couchView = [...privateIds]
        .map((id) => (ownShares.has(id) ? `${id}+` : id))
        .join(",");
      if (!couchViews.has(couchView)) {
        const summaries = forEveryone.playbacks.map(
          (summary): PlaybackSummary =>
            privateIds.has(summary.id)
              ? {
                  ...summary,
                  title: undefined,
                  series: undefined,
                  thumbnail: undefined,
                  mediaId: undefined,
                  playing: undefined,
                  liveSourceId: ownShares.has(summary.id)
                    ? summary.liveSourceId
                    : undefined,
                  private: true,
                }
              : summary
        );
        couchViews.set(
          couchView,
          JSON.stringify({
            type: "couch",
            couch: { ...forEveryone, playbacks: summaries },
          } satisfies ServerMessage)
        );
      }
      const target = lookedAt(actor),
        playback = target && !privateIds.has(target.id) ? target : undefined,
        device = selected(actor),
        moves = controlled(playback, actor);
      const volume = Math.round(
          Math.max(
            0,
            ...(moves.length ? moves : sounding(playback, device)).map((id) =>
              levelAt(playback, id)
            )
          )
        ),
        actions = capabilities(target, actor),
        playsOnView = playsOn(actor),
        view = `${playback?.id}:${device}:${volume}:${JSON.stringify([actions, playsOnView])}`;
      const state = playback ? stateOf(playback) : idle();
      if (!playbackViews.has(view)) {
        const { queue: _queue, outputs: _outputs, ...session } = state;
        const clock = playback?.session.clock,
          anchored =
            clock?.playbackId === state.player.playbackId ? clock : undefined;
        playbackViews.set(
          view,
          JSON.stringify({
            type: "playback",
            playback: {
              ...session,
              player: {
                ...state.player,
                volume,
                position: anchored?.position ?? state.player.position,
              },
              ...(anchored ? { positionAt: anchored.at } : {}),
              controlling: device,
              playsOn: playsOnView,
              textField: remote.field(tvSocket(device)),
              playback: playback?.id ?? null,
              mixTrim: playback?.mixTrim ?? 100,
              compressor: playback?.compressor,
              fx: playback?.fx,
              controls: actions,
            },
          } satisfies ServerMessage)
        );
      }
      if (!outputMessages.has(playback))
        outputMessages.set(
          playback,
          JSON.stringify({
            type: "outputs",
            outputs: playback ? outputViews.get(playback)! : [],
          } satisfies ServerMessage)
        );
      const sent = sentStates.get(socket) ?? {};
      sentStates.set(socket, sent);
      const queue = queueMessage(state.queue, actor);
      if (sent.queue !== queue) sent.playback = undefined;
      for (const [part, message] of [
        ["couch", couchViews.get(couchView)!],
        ["queue", queue],
        ["playback", playbackViews.get(view)!],
        ["outputs", outputMessages.get(playback)!],
      ] as const)
        if (sent[part] !== message) {
          const before = socket.data.edits ? sent[part] : undefined;
          sent[part] = message;
          send(socket, before ? edited(part, before, message) : message);
        }
      const listen =
          hearing.has(deviceOf(socket)) && newest(deviceOf(socket)) === socket,
        watch = all().some((one) => one.screens.has(socket));
      const serving = servedBy(deviceOf(socket));
      const liveSettings =
        intentOf(serving) === "live"
          ? { ...store.liveAudioSettings(), sourceId: sourceOf(serving!)! }
          : undefined;
      const instruction = JSON.stringify({
        type: "sendspin",
        listen,
        watch,
        ...(liveSettings ? { live: liveSettings } : {}),
        tone: listen && serving ? toneIn(serving, deviceOf(socket)) : undefined,
      } satisfies ServerMessage);
      if (socket.data.sendspin !== instruction) {
        socket.data.sendspin = instruction;
        send(socket, instruction);
      }
    }
  };
  const publish = (
    playback: Playback,
    state: SessionState,
    clock?: PlaybackClock
  ) => {
    playback.state = state;
    if (
      playback.preview &&
      (playback.preview.resolved.playbackId !== state.player.playbackId ||
        !active(state.player.status))
    ) {
      playback.preview.controller.abort();
      playback.preview = undefined;
    }
    radioProgramme?.observe(state, playback.id);
    sound?.interrupt();
    if (!clock) {
      broadcast();
      queueMicrotask(() => settle(playback));
      return;
    }
    if (closed) return;
    const message = JSON.stringify({
      type: "clock",
      ...clock,
    } satisfies ServerMessage);
    for (const socket of sockets)
      if (
        lookedAt(deviceOf(socket)) === playback &&
        controls(playback, deviceOf(socket))
      )
        send(socket, message);
  };
  const settle = (playback: Playback) => {
    if (playbacks.get(playback.id) !== playback) return;
    if (playback.session.stoppedId || playback.session.holdsRemoval) return;
    const state = stateOf(playback);
    const cursor = state.queue.findIndex(
      (entry) => entry.id === (state.currentEntryId ?? state.queueCursorEntryId)
    );
    const done =
      (state.currentEntryId === null && !state.autoplay?.total) ||
      (state.player.status === "ended" && !state.autoplay?.pending);
    if (!done || state.queue.length > cursor + 1) return;
    live.closePlayback(playback.id);
    playbacks.delete(playback.id);
    for (const output of [...playback.outputs])
      release(playback, output.deviceId, false);
    radioProgramme?.remove(playback.id);
    playback.synced?.close();
    hide(playback);
    playback.session.close();
    try {
      store.forgetPlayback(playback.id);
    } catch {}
    broadcast();
  };
  const invalidate = (...domains: Domain[]) => {
    if (closed) return;
    const versions = { ...common.versions };
    for (const domain of domains)
      versions[domain] = (versions[domain] ?? 0) + 1;
    common.versions = versions;
    if (domains.includes("devices")) {
      Object.assign(common, {
        installationName: store.installationName(),
        setupStep: store.setupStep(),
        administratorClaimed: store.administratorExists(),
      });
      for (const playback of all()) playback.session.renamed();
      void airplay.refresh();
    }
    broadcast();
  };
  const setViewing = (profile: WatchingProfile, reset = false) => {
    common.activeProfile = profile;
    common.preferences = store.playbackPreferences(profile.id);
    for (const playback of all())
      playback.session.viewing(profile, common.preferences, reset);
  };
  const busy = (mediaId?: string) =>
    all().some((playback) => playback.session.busy(mediaId));
  const viewing: Viewing = {
    get state() {
      const states = all().map(stateOf);
      return {
        activeProfile: common.activeProfile,
        queue: states.flatMap((view) => view.queue),
        currentEntryId:
          states.find((view) => view.currentEntryId)?.currentEntryId ?? null,
      };
    },
    createProfile(name) {
      const profile = store.createProfile(name);
      invalidate("progress");
      return profile;
    },
    renameProfile(id, name, expectedName) {
      const profile = store.renameProfile(id, name, expectedName);
      if (common.activeProfile.id === id) setViewing(profile);
      invalidate("progress");
      return profile;
    },
    namePerson(id, name, expectedName) {
      if (id !== common.activeProfile.id)
        throw new ViewingError(
          "The active history changed on another device. Reopen Your name before saving.",
          409
        );
      const profile = store.namePerson(id, name, expectedName);
      setViewing(profile);
      invalidate("progress");
      return profile;
    },
    removeProfile(id, expectedName) {
      if (busy())
        throw new ViewingError(
          "Stop playback before removing a watching profile. Pausing keeps the current profile.",
          409
        );
      const wasActive = common.activeProfile.id === id;
      const profile = store.removeProfile(id, expectedName);
      for (const playback of all()) playback.session.forgetProfile(id);
      if (wasActive) setViewing(profile, true);
      invalidate("progress");
      return profile;
    },
    selectProfile(id) {
      if (busy())
        throw new ViewingError(
          "Stop playback before selecting another watching profile.",
          409
        );
      for (const playback of all()) playback.session.finish();
      setViewing(store.selectProfile(id), true);
      invalidate("progress");
      return common.activeProfile;
    },
    loadQueue: (entries, mode, authorize, playedBy, placement) => {
      const playback = mediaPlayback(playedBy, mode === "play");
      playback.session.loadQueue(
        entries,
        mode,
        authorizePlayback(playback, authorize, playedBy?.deviceId ?? hostId()),
        playedBy,
        placement
      );
    },
    playHistory: (mediaId, startAt, authorize, playedBy, selection) => {
      if (!store.sharedProgress(mediaId))
        throw new ViewingError("It's no longer in Played.", 404);
      const saved =
        all()
          .flatMap((playback) => stateOf(playback).queue)
          .find((entry) => playbackMediaId(entry) === mediaId) ??
        store.historySource(mediaId);
      if (!saved || playbackMediaId(saved) !== mediaId)
        throw new ViewingError(
          "Couch doesn't know this anymore. Search for it again.",
          409
        );
      const waiting = selection
        ? undefined
        : all().findLast((playback) => {
            const { queue, queueCursorEntryId } = stateOf(playback);
            const place = queue.find(
              (entry) => entry.id === queueCursorEntryId
            );
            return (
              !playback.outputs.length &&
              place &&
              playbackMediaId(place) === mediaId
            );
          });
      const playback = waiting ? present(waiting, playedBy) : own(playedBy);
      playback.session.playHistory(
        mediaId,
        startAt,
        authorizePlayback(playback, authorize, playedBy?.deviceId ?? hostId()),
        playedBy,
        selection
      );
    },
  };
  let mpvFailure = "";
  const mpv = createMpv((player) => {
    const problem =
      mpvPlayback && player.status === "error"
        ? `${player.playbackId} ${player.error}`
        : "";
    if (mpvPlayback && problem && problem !== mpvFailure)
      logPlaybackError(
        mpvPlayback.id,
        "mpv",
        mpvPlayback.media?.source,
        player.error ?? ""
      );
    mpvFailure = problem;
    mpvPlayback?.session.observe(player);
  });
  const passThrough = createPassThrough(
    (playbackId) =>
      !!playing(playbackId) ||
      all().some(({ ahead }) => ahead?.next?.playbackId === playbackId),
    undefined,
    sourceFailed
  );
  const repacks = createRepacks((playbackId) => {
    const playback = playing(playbackId);
    return !!playback?.synced && active(stateOf(playback).player.status);
  });
  const aheadMs = 30_000;
  const AHEAD = "ahead";
  const isMusic = (entry: QueueEntry, { audioOnly }: MediaSource) => {
    const url = entry.source.replace(/^web:/u, "");
    return (
      audioOnly ||
      ["youtube", "spotify"].includes(providerForUrl(url) ?? "") ||
      audioExtensions.has(
        new URL(url).pathname.split(".").at(-1)!.toLowerCase()
      )
    );
  };
  const placeOf = (entry: QueueEntry) =>
    store.sharedProgress(playbackMediaId(entry)!)?.position;
  const aheadKey = (
    { id, quality }: QueueEntry,
    tab: Socket<SocketData> | null | undefined,
    playback: Playback,
    { picture, sound: hasSound }: { picture: boolean; sound: boolean }
  ) => {
    const { speed, subtitleLanguage } =
        stateOf(playback).preferences?.profile ?? {},
      vp9 = tab?.data.vp9 ?? true;
    return JSON.stringify([
      id,
      quality,
      vp9,
      subtitleLanguage,
      speed,
      picture,
      hasSound,
    ]);
  };
  const nextOf = (playback: Playback, entry = playback.session.upNext) => {
    const { ahead, generation } = playback;
    return entry &&
      ahead?.next?.media &&
      ahead.next.pending.generation === generation &&
      ahead.key ===
        aheadKey(entry, decidingTab(playback), playback, sourceOutput(playback))
      ? ahead.next
      : undefined;
  };
  const forgetNext = (playback: Playback) => {
    if (playback.ahead?.next?.media) playback.synced?.send({ type: "next" });
    if (playback.ahead) playback.ahead.next = undefined;
  };
  function resolveEntry(...args: Parameters<typeof resolveEntryOnce>) {
    const media = resolveEntryOnce(...args);
    void media.then(
      ({ renewal }) => renewal && renewals.set(media, renewal),
      () => {}
    );
    return media;
  }
  async function resolveEntryOnce(
    entry: QueueEntry,
    playbackId: string,
    signal: AbortSignal,
    tab: Socket<SocketData> | null | undefined,
    playback: Playback,
    output = sourceOutput(playback)
  ): Promise<MediaSource & { headers?: Record<string, string> }> {
    if (entry.liveSourceId) {
      const source = live.source(entry.liveSourceId);
      if (!source) throw new Error("That isn't shared anymore.");
      if (grouped(playback) && !playback.joining) await buffer(source, signal);
      signal.throwIfAborted();
      if (live.source(source.id) !== source)
        throw new Error("That isn't shared anymore.");
      return {
        source:
          source.audioDelivery === "pcm"
            ? ""
            : liveUrl(source.id, playbackId, "core", "av"),
        ...(source.audioDelivery === "pcm"
          ? { liveSourceId: source.id }
          : { hls: true }),
        audioOnly: !source.video,
        hasAudio: source.audio,
        metadata: { endless: true },
      };
    }
    if (entry.source.startsWith("web:")) {
      const { ahead } = playback;
      if (
        ahead?.key === aheadKey(entry, tab, playback, output) &&
        Date.now() < ahead.until
      ) {
        playback.ahead = undefined;
        const media = await ahead.media.catch(() => undefined);
        if (media) return media;
      }
      logMediaDiagnostic("resolve", playbackId, {
        playback: playback.id.slice(0, 8),
        host: mediaAddress(entry.source.slice(4)).host,
        quality: entry.quality ?? "auto",
        vp9: tab?.data.vp9 ?? true,
      });
      try {
        return await resolveWebMedia(
          entry.source.slice(4),
          signal,
          entry.quality,
          await streamingCommunityOrigin(entry.source.slice(4)),
          tab?.data.vp9 ?? true,
          stateOf(playback).preferences?.profile.subtitleLanguage,
          playbackId,
          output
        );
      } catch (error) {
        if (playbackId === AHEAD) throw error;
        const message = safePlaybackError(
          error instanceof Error ? error.message : "Couch couldn't open this."
        );
        logMediaDiagnostic("resolve-failed", playbackId, {
          canceled: signal.aborted,
          error: message,
        });
        const timedOut =
          signal.reason instanceof DOMException &&
          signal.reason.name === "TimeoutError";
        if (
          (!signal.aborted || timedOut) &&
          !(error instanceof UnavailableError)
        ) {
          reportPlaybackFailure(
            "resolve",
            mediaAddress(entry.source.slice(4)).host,
            message
          );
          if (error instanceof Error) reported.add(error);
        }
        throw error;
      }
    }
    if (entry.source.startsWith("iptv:")) {
      const { hostMpv, ...media } = await guide.getPlayable(
        entry.source.slice(5),
        signal,
        playback.joining
          ? playback.joining.deviceId === hostId()
          : playback.outputs.some((one) => one.deviceId === hostId())
      );
      playback.hostMpv ??= new Set();
      for (const id of playback.hostMpv)
        if (
          id !== playbackId &&
          id !== stateOf(playback).player.playbackId &&
          id !== playback.resolved?.playbackId
        )
          playback.hostMpv.delete(id);
      if (hostMpv || media.mpv) playback.hostMpv.add(playbackId);
      else playback.hostMpv.delete(playbackId);
      radioProgramme?.load(playbackId, entry.source, entry.source, playback.id);
      return media;
    }
    if (entry.source.startsWith("radio:")) {
      const station = radio.getPlayable(entry.source.slice(6));
      radioProgramme?.load(
        playbackId,
        entry.source,
        station.source,
        playback.id
      );
      return { ...station, radio: true };
    }
    if (!/^https?:/u.test(entry.source))
      throw new Error("Couch can't play this anymore. Remove it from Up next.");
    return { source: entry.source };
  }
  const subtitles = createSubtitles(
    (playbackId) => playing(playbackId) && stateOf(playing(playbackId)!).player,
    (playbackId, subtitle) =>
      playing(playbackId)?.session.addSubtitle(playbackId, subtitle)
  );
  for (const id of store.playbackIds()) settle(createPlayback(id));
  const shownTo = (actor: PlaybackActor | undefined) => {
    const deviceId = actor?.deviceId ?? hostId();
    const playback = lookedAt(deviceId);
    if (playback) requirePlayback(playback, deviceId);
    return playback;
  };
  const queueOf = (actor: PlaybackActor | undefined) => {
    const playback = shownTo(actor);
    return playback ? stateOf(playback) : idle();
  };
  const playlists = createPlaylists({
    databasePath: options.databasePath,
    onChange: () => invalidate("playlists"),
    queue: (playedBy) => queueOf(playedBy).queue,
    evening: (playedBy) => shownTo(playedBy)?.session.evening() ?? [],
    upNext: (playedBy) => upcomingQueue(queueOf(playedBy)),
    loadQueue: (entries, mode, authorize, playedBy, title) => {
      const playback = mediaPlayback(playedBy, mode === "play");
      playback.session.loadQueue(
        entries,
        mode === "next" ? "append" : mode,
        authorizePlayback(
          playback,
          authorize ?? (() => {}),
          playedBy?.deviceId ?? hostId()
        ),
        playedBy,
        mode === "next" ? "next" : undefined,
        title
      );
    },
    resolveSource: async (source) => {
      const page = await loadProviderList(
        source.provider,
        source.url,
        shutdown.signal
      );
      return {
        name: page.title ?? "Playlist",
        entries: providerListEntries(page),
      };
    },
  });
  const continuation = createContinuationResolver();
  const radio = createRadio({
    databasePath: options.databasePath,
    onChange: () => invalidate("radio"),
  });
  const songIdentification = createSongIdentification({
    databasePath: options.databasePath,
    onChange: () => invalidate("identified"),
    authorizePlayback: (playbackId, actor, authorize) => () => {
      const playback = playing(playbackId);
      if (!playback)
        throw new SongRecognitionError("This isn't playing anymore.", 404);
      authorizePlayback(playback, authorize, actor.deviceId)();
    },
    playing: async (playbackId, signal) => {
      const playback = playing(playbackId)!;
      const state = stateOf(playback);
      const entry = state.queue.find(
        (item) => item.id === state.currentEntryId
      )!;
      if (entry.liveSourceId)
        throw new SongRecognitionError(
          "This comes straight from the device that shares it, so Couch can't listen in.",
          409
        );
      const programme =
        freshRadioProgramme(state.radioProgramme)?.title ??
        entry.collection?.parent?.title ??
        entry.collection?.title;
      const mediaId = playbackMediaId(entry);
      const heardIn = {
        title: entry.title,
        ...(programme ? { programme } : {}),
        ...(mediaId ? { mediaId, position: heardFrom(playback) } : {}),
      };
      return {
        sound: await audibleSource(playback, entry, playbackId, signal),
        heardIn,
      };
    },
    signal: shutdown.signal,
  });
  const channelProgramme = (source: string) => {
    const { now, nextStart } = guide.programmeAt(source.slice(5));
    const at = Date.now(),
      until = Math.min(
        now?.end ?? Infinity,
        nextStart ?? Infinity,
        at + 15 * 60_000
      );
    return {
      programme: now
        ? {
            stationId: source.slice(5),
            provider: "xmltv" as const,
            title: now.title,
            ...(now.description ? { description: now.description } : {}),
            start: now.start,
            end: now.end,
            sampledAt: at,
            expiresAt: until,
          }
        : null,
      retryAt: until,
    };
  };
  radioProgramme = createRadioProgramme({
    station: (source) =>
      source.startsWith("iptv:")
        ? { id: source, streamUrl: source }
        : radio.programmeStation(source),
    metadata: {
      get: async (id, streamUrl, signal) =>
        id.startsWith("iptv:")
          ? channelProgramme(id)
          : radio.metadata.get(id, streamUrl, signal),
    },
    publish: (playbackId, programme) =>
      playing(playbackId)?.session.updateRadioProgramme(playbackId, programme),
  });
  const radioSettings = createRadioSettings(radio);
  const guide = createGuide({
    databasePath: options.databasePath,
    onChange: () => invalidate("iptv"),
    onSourcesChanged: (channelIds) => {
      for (const playback of all()) {
        const state = stateOf(playback);
        const current = state.queue.find(
          (entry) => entry.id === state.currentEntryId
        );
        if (current && channelIds.some((id) => current.source === `iptv:${id}`))
          void playback.session.command({ type: "stop" });
      }
    },
    enqueue: (channel, playNow, authorize, playedBy, placement) => {
      const playback = mediaPlayback(playedBy, !!playNow);
      const permitted = authorizePlayback(
        playback,
        authorize,
        playedBy?.deviceId ?? hostId()
      );
      const waiting = upcomingQueue(stateOf(playback)),
        same = (entry: QueueEntry) => entry.source === `iptv:${channel.id}`;
      const existing = (placement ? waiting : stateOf(playback).queue).find(
        same
      );
      if (existing) {
        if (placement && existing !== waiting[0])
          void playback.session.command(
            {
              type: "move",
              entryId: existing.id,
              beforeEntryId: waiting[0]!.id,
            },
            permitted,
            playedBy
          );
        else if (playNow)
          void playback.session.command(
            { type: "play", entryId: existing.id, fromStart: true },
            permitted,
            playedBy
          );
      } else
        void playback.session.command(
          {
            type: "enqueue",
            entry: {
              id: SecureRandom.uuidV4Unsafe(),
              title: channel.name,
              source: `iptv:${channel.id}`,
              endless: true,
              station: { id: channel.id, name: channel.name },
            },
            playNow,
            ...(placement ? { placement } : {}),
          },
          permitted,
          playedBy
        );
    },
  });
  const providers = createProviders({
    databasePath: options.databasePath,
    onChange: () => invalidate("providers"),
    streamingCommunityOrigin: healStreamingCommunity,
  });
  const oftenPlayed = createOftenPlayed(store);
  const whatsNew = createNewest({
    databasePath: options.databasePath,
    followed: async () => {
      const saved = providers.publishers();
      return [...saved, ...(await oftenPlayed(saved))];
    },
    read: providers.latest,
    onChange: () => invalidate("providers"),
  });
  const hidden = createHidden({
    databasePath: options.databasePath,
    onChange: () => invalidate("hidden"),
  });
  const home = createHome({
    databasePath: options.databasePath,
    onChange: () => invalidate("home"),
  });
  const forLater = createForLater({
    webMetadata: (url, collection) =>
      providerMetadata(providers.cachedItem(url, collection), !!collection),
    databasePath: options.databasePath,
    onChange: () => invalidate("for-later"),
    lookup: async (reference) => {
      const entry =
        holding(reference.id) &&
        stateOf(holding(reference.id)!).queue.find(
          (item) => item.id === reference.id
        );
      if (!entry) throw new ControllerError("It's no longer in Up next.", 404);
      if (entry.liveSourceId)
        throw new ControllerError("What a device shares can't be saved.", 400);
      return entry;
    },
    isLiked: (mediaId) =>
      busy(mediaId) || !!store.sharedProgress(mediaId)?.watched,
    prepare: async (entry) => {
      if (entry.source.startsWith("radio:"))
        radio.getPlayable(entry.source.slice(6));
    },
    reservePlay: (playedBy) => own(playedBy).session.reservePlay(),
    enqueue: (entry, intent, authorize, playedBy, placement) => {
      const playback = mediaPlayback(playedBy, intent !== undefined),
        permitted = authorizePlayback(
          playback,
          authorize,
          playedBy?.deviceId ?? hostId()
        );
      if (intent !== undefined)
        playback.session.playNewEntries([entry], {
          intent,
          authorize: permitted,
          playedBy,
        });
      else
        void playback.session.command(
          { type: "enqueue", entry, ...(placement ? { placement } : {}) },
          permitted,
          playedBy
        );
    },
  });
  const PLAYING_NOW = "It's playing now. Stop it first.";
  const takeProgress = (
    asked: Parameters<Take>[0],
    take: (mediaId: string) => ProgressSnapshot,
    putBack: (rows: ProgressSnapshot, left: ProgressSnapshot) => void
  ) => {
    const free = asked.filter(({ id }) => !busy(id));
    if (!free.length) throw new ControllerError(PLAYING_NOW, 409);
    const taken = free.flatMap(({ id }) => {
      const rows = take(id);
      if (!rows.length) return [];
      for (const playback of all()) playback.session.forget(id);
      return [{ rows, left: store.sharedProgressRows(id) }];
    });
    if (!taken.length) return;
    invalidate("progress");
    return {
      count: taken.length,
      putBack() {
        for (const { rows, left } of taken) putBack(rows, left);
        invalidate("progress");
      },
    };
  };
  const saved = createSaved({
    databasePath: options.databasePath,
    onMove: (changed) =>
      invalidate(...changed.map((kind) => savedDomains[kind])),
    takes: {
      later: forLater.take,
      provider: providers.take,
      radio: radio.takeFavorites,
      list: playlists.take,
      played: (asked) =>
        takeProgress(asked, store.takeSharedProgress, (rows) => {
          if (rows[0] && !store.sharedProgress(rows[0].mediaId))
            store.restoreSharedProgress(rows);
        }),
      continue: (asked) =>
        takeProgress(
          asked,
          (id) => {
            const rows = store.sharedProgressRows(id);
            store.clearResume(id);
            return rows;
          },
          (rows, left) => {
            if (rows[0] && busy(rows[0].mediaId))
              throw new ControllerError(PLAYING_NOW, 409);
            store.restoreSharedProgress(rows, left);
          }
        ),
    },
  });
  const retireDevice = (id: string, name?: string) => {
    void options.nativeBluetooth?.({ op: "cancel", owner: id }).catch(() => {});
    sendspin.drop(id);
    for (const playback of all()) {
      if (playback.held?.deviceId === id) playback.held = undefined;
      if (playback.outputs.some((output) => output.deviceId === id)) {
        leave(playback, id);
        reconcile(playback);
      }
    }
    shared.delete(id);
    views.delete(id);
    chosen.delete(id);
    remoteControllers.delete(id);
    for (const socket of sockets)
      if (socket.data.deviceId === id) {
        live.disconnect(socket, name);
        sockets.delete(socket);
        socket.close(4001, "This device was removed. Pair again.");
      }
  };
  const devices = createDevices({
    store,
    pairingCode,
    recoveryCode: options.adminRecoveryCode,
    onChange: (device) => {
      if (device?.role === "controller")
        void options
          .nativeBluetooth?.({ op: "cancel", owner: device.id })
          .catch(() => {});
      invalidate("devices");
    },
    onRevoke: async (id, name) => {
      retireDevice(id, name);
      broadcast();
      await localRelay.revoke();
    },
  });
  if (systemAudio)
    soundRouting = createSoundRouting({
      saved: store.audioOutput,
      savedProfile: store.audioProfile,
      save: store.saveAudioOutput,
      active: () => busy(),
      lost: (error) => {
        const playback = servedBy(hostId());
        if (
          !playback?.outputs.some(
            (output) => output.deviceId === hostId() && output.sound
          )
        )
          return;
        if (intentOf(playback) === "live") {
          sendspin.drop(hostId());
          broadcast();
        } else playback.session.audioLost(error);
      },
      changed: (value) => {
        const raised = soundRaised(common.systemAudio, value),
          playback = servedBy(hostId());
        common.systemAudio = value;
        for (const each of all()) each.session.updateSystemAudio(value);
        invalidate("sound");
        if (
          raised &&
          playback?.outputs.some(
            (output) => output.deviceId === hostId() && output.sound
          )
        )
          unsilence(playback);
      },
    });
  const reconnectBluetooth = store.audioProfile()?.bluetoothAddress;
  if (systemAudio && reconnectBluetooth)
    void options
      .nativeBluetooth?.({
        op: "reconnect",
        owner: "boot",
        device: reconnectBluetooth,
      })
      .catch(() => {});
  sound = createSound({
    routing: soundRouting,
    delay: {
      get: () => common.preferences!.device.audioDelay,
      set: (delay) => {
        store.saveAudioDelay(delay);
        common.preferences = store.playbackPreferences(common.activeProfile.id);
        for (const playback of all()) playback.session.saveAudioDelay(delay);
        broadcast();
      },
    },
    available: systemAudio,
    idle: () =>
      !closed &&
      all().every((playback) => stateOf(playback).player.status === "idle"),
  });
  const appearance = createAppearance(store, (value) => {
    common.appearance = value;
    broadcast();
  });
  const metadata = createProviderMetadata({
    store,
    cachedItem: providers.cachedItem,
    onChange: () => invalidate("progress"),
  });
  const continuing = createContinue({
    store,
    nextEpisode: async (finished) => {
      await streamingCommunityOrigin(finished.source.slice(4));
      return nextEpisode(finished, shutdown.signal);
    },
    onChange: () => invalidate("progress"),
  });
  const catalog = createCatalog({
    radio,
    viewing: {
      store,
      session: viewing,
      continuing,
      refreshHistory: metadata.refreshHistory,
    },
  });
  let pairWindow = Date.now();
  let wrongCodes = 0;
  const tvPairing = createTvPairing(store, () => invalidate("devices"));

  const allowed = (request: Request, requireOrigin: boolean): boolean => {
    if (
      options.managedLan &&
      !loopbackPeer(requestPeer(request)) &&
      !store.remoteControlEnabled()
    )
      return false;
    const host = request.headers.get("host");
    if (!host || !allowedHosts.has(host.toLowerCase())) return false;
    const origin = request.headers.get("origin");
    return origin === null ? !requireOrigin : allowedOrigins.has(origin);
  };
  const cors = (request: Request, response: Response) => {
    response.headers.set("Cache-Control", "no-store");
    const origin = request.headers.get("origin");
    if (origin) {
      response.headers.set("Access-Control-Allow-Origin", origin);
      response.headers.set("Vary", "Origin");
    }
    return response;
  };

  const playbackActor = (
    deviceId: string | null,
    tabName?: string | null
  ): PlaybackActor | undefined => {
    const tab =
      tabName && /^[\w-]{1,64}$/u.test(tabName) ? { tab: tabName } : {};
    if (deviceId === null)
      return {
        deviceId: store.hostDevice()?.id ?? "host",
        name: store.installationName(),
        ...tab,
      };
    const device = store.device(deviceId);
    return device
      ? { deviceId: device.id, name: device.name, ...tab }
      : undefined;
  };

  const enqueueMedia = (
    action: Action,
    authorize: () => void,
    playedBy?: PlaybackActor,
    remoteTarget?: string
  ): Promise<void> | undefined => {
    type Intake =
      | { entry: QueueEntry; fromStart?: boolean; inspectUrl?: string }
      | {
          entries: QueueEntry[];
          title: string;
          more?: Promise<{ entries: QueueEntry[]; short: boolean }>;
        };
    const actor = playedBy?.deviceId ?? hostId(),
      authenticated = authorize;
    authorize = () => {
      authenticated();
      if (!remoteTarget) return;
      if (selected(actor) !== remoteTarget)
        throw new Error("Remote moved to another TV. Choose this one again.");
      requireControl(remoteTarget, actor);
      if (!tvSocket(remoteTarget))
        throw new Error("The TV isn't connected. Try again when it's back.");
    };
    const authorized = () => {
      if (closed) return false;
      authorize();
      return true;
    };
    const web = (
      link: Omit<Extract<Action, { type: "enqueueWeb" }>, "type">
    ): Intake => {
      const spotify = spotifyLink(link.url);
      const item =
        spotify?.kind === "track" ? { ...link, url: spotify.url } : link;
      const title = item.title?.trim();
      const url = new URL(item.url);
      const linkTitle =
        `${url.host.replace(/^www\./u, "")}${url.pathname.replace(/\/$/u, "")}${url.search}`.slice(
          0,
          200
        );
      return {
        entry: {
          id: item.entryId,
          source: `web:${item.url}`,
          title: title || linkTitle,
          automaticTitle: !title,
          ...(item.thumbnail ? { thumbnail: item.thumbnail } : {}),
          ...metadata.cached(item.url),
          ...(item.quality ? { quality: item.quality } : {}),
        },
        fromStart: item.fromStart,
        ...(!title ? { inspectUrl: item.url } : {}),
      };
    };
    const list = async (
      provider: ProviderId,
      url: string,
      quality?: VideoQuality,
      playNow?: boolean
    ): Promise<Intake> => {
      const { more, ...page }: Awaited<ReturnType<typeof startProviderList>> =
        playNow
          ? await startProviderList(provider, url, shutdown.signal)
          : await loadProviderList(provider, url, shutdown.signal);
      const rest = more?.then(({ items, short }) => ({
        entries: providerListEntries({ items }, quality),
        short,
      }));
      rest?.catch(() => {});
      return {
        entries: providerListEntries(page, quality),
        title: page.title || "Playlist",
        ...(rest ? { more: rest } : {}),
      };
    };
    let prepare: () => Intake | null | Promise<Intake | null>;
    switch (action.type) {
      case "enqueueWeb":
        prepare = () => web(action);
        break;
      case "enqueueProvider":
        prepare =
          action.shape === "atom"
            ? () => web({ ...action, entryId: SecureRandom.uuidV4Unsafe() })
            : () =>
                list(
                  action.provider,
                  action.url,
                  action.quality,
                  action.playNow
                );
        break;
      case "enqueueRadio":
        prepare = () => {
          const station = radio.getPlayable(action.stationId);
          return {
            entry: {
              id: action.entryId,
              title: station.title,
              source: `radio:${action.stationId}`,
              kind: "radio",
              endless: true,
              station: { id: action.stationId, name: station.title },
              ...station.metadata,
            },
          };
        };
        break;
      default:
        return;
    }
    return (async () => {
      if (!authorized()) return;
      let coming = prepare();
      if (coming instanceof Promise && playedBy && playOn.has(playedBy)) {
        coming = await coming;
        if (!authorized()) return;
      }
      if (coming instanceof Promise) coming.catch(() => {});
      const shown =
          action.type === "enqueueProvider" ? action.playbackId : undefined,
        playback = shown
          ? shownPlayback(shown, playedBy, !!action.playNow)
          : mediaPlayback(playedBy, !!action.playNow),
        { session } = playback;
      const bound = authorize;
      authorize = authorizePlayback(
        playback,
        () => {
          bound();
          if (remoteTarget && servedBy(remoteTarget) !== playback)
            throw new Error("What plays on the TV changed. Try again.");
        },
        actor
      );
      const intent = action.playNow ? session.reservePlay() : undefined;
      const prepared = coming instanceof Promise ? await coming : coming;
      if (!prepared || !authorized()) return;
      for (const entry of "entry" in prepared
        ? [prepared.entry]
        : prepared.entries) {
        const mediaId = playbackMediaId(entry);
        if (
          mediaId &&
          (entry.creator ||
            entry.collection ||
            entry.subtitle ||
            entry.description ||
            entry.thumbnail)
        ) {
          const details = {
            ...(entry.creator ? { creator: entry.creator } : {}),
            ...(entry.subtitle ? { subtitle: entry.subtitle } : {}),
            ...(entry.description ? { description: entry.description } : {}),
            ...(entry.thumbnail ? { thumbnail: entry.thumbnail } : {}),
            ...(entry.images ? { images: entry.images } : {}),
            ...(entry.collection ? { collection: entry.collection } : {}),
          };
          try {
            if (store.enrichHistorySource(mediaId, entry.source, details))
              invalidate("progress");
          } catch {}
        }
      }
      if ("entry" in prepared) {
        const { entry, inspectUrl } = prepared;
        if (action.type === "enqueueProvider" && action.collection)
          entry.collection =
            providers.cachedItem(action.url, action.collection)?.collection ??
            action.collection;
        if (intent !== undefined)
          session.playNewEntries([entry], {
            intent,
            startAt: prepared.fromStart ? 0 : undefined,
            authorize,
            playedBy,
          });
        else
          void session.command(
            {
              type: "enqueue",
              entry,
              ...(action.placement ? { placement: action.placement } : {}),
            },
            authorize,
            playedBy
          );
        if (entry.source.startsWith("web:")) {
          void metadata
            .load(entry.source.slice(4))
            .then((details) => {
              if (!closed && Object.keys(details).length) {
                authorize();
                holding(entry.id)?.session.enrichEntry(
                  entry.id,
                  entry.source,
                  details,
                  true
                );
              }
            })
            .catch(() => {});
        }
        if (inspectUrl) {
          const controller = new AbortController();
          inspections.set(entry.id, controller);
          const state = stateOf(playback);
          const resolution =
            playback.pending?.resolved.playbackId === state.player.playbackId
              ? playback.pending.resolved
              : playback.resolved;
          const resolving =
            state.currentEntryId === entry.id &&
            resolution?.playbackId === state.player.playbackId
              ? resolution.media
              : undefined;
          void (async () => {
            const details = await resolving?.then(
              (media) => media.metadata,
              () => undefined
            );
            controller.signal.throwIfAborted();
            return (
              details ??
              inspectWebMedia(
                inspectUrl,
                controller.signal,
                await streamingCommunityOrigin(inspectUrl)
              )
            );
          })()
            .then((details) => {
              if (!closed && !controller.signal.aborted) {
                authorize();
                holding(entry.id)?.session.enrichEntry(
                  entry.id,
                  entry.source,
                  details
                );
              }
            })
            .catch(() => {})
            .finally(() => {
              if (inspections.get(entry.id) === controller)
                inspections.delete(entry.id);
            });
        }
      } else {
        if (intent !== undefined) {
          const entries = prepared.entries.map((entry) => ({
            ...entry,
            id: SecureRandom.uuidV4Unsafe(),
          }));
          session.playNewEntries(entries.slice(0, 1), {
            intent,
            startAt: 0,
            authorize,
            playedBy,
            continuation: { title: prepared.title, entries: entries.slice(1) },
          });
          const more = prepared.more;
          if (more)
            void session
              .extendContinuation(
                entries.at(-1)!.id,
                more.then((part) => part.entries)
              )
              .then(async (extended) => {
                if (!extended) return;
                const { entries: later, short } = await more;
                if (!short) return;
                const total = entries.length + later.length;
                session.notice(
                  playedBy ?? playbackActor(null)!,
                  `Playing ${total} tracks, the rest stay on the list's page`,
                  "list-short",
                  actor
                );
              })
              .catch(() => {});
        } else {
          const room = 500 - stateOf(playback).queue.length;
          session.loadQueue(
            room > 0 ? prepared.entries.slice(0, room) : prepared.entries,
            "append",
            authorize,
            playedBy,
            action.placement
          );
        }
      }
    })();
  };

  const writes: [RegExp, Domain[]][] = [
    [/^\/api\/settings\/streamingcommunity$/u, ["settings", "providers"]],
    [/^\/api\/settings\//u, ["settings"]],
    [/^\/api\/sound(?:\/|$)/u, ["sound"]],
    [/^\/api\/bluetooth(?:\/|$)/u, ["bluetooth", "sound"]],
    [/^\/api\/display(?:\/|$)/u, ["display"]],
  ];
  type Fetch = (
    request: Request,
    upgrade: Upgrade<SocketData>
  ) => Promise<Response | undefined>;
  const publishWrites =
    (handle: Fetch): Fetch =>
    async (request, upgrade) => {
      const response = await handle(request, upgrade);
      if (
        response?.ok &&
        !["GET", "HEAD", "OPTIONS"].includes(request.method)
      ) {
        const path = new URL(request.url).pathname;
        const domains = writes.find(([pattern]) => pattern.test(path))?.[1];
        if (domains) invalidate(...domains);
      }
      return response;
    };

  const status = () =>
    all()
      .map((playback) => stateOf(playback).player.status)
      .find((value) => ["loading", "playing", "paused"].includes(value)) ??
    (airplay.active() || live.sources().length > 0 ? "playing" : "idle");
  const frontend = createFrontend();
  type Respond = (body: unknown, status?: number) => Response;
  const publicPairing =
    (
      handle: (
        body: Record<string, unknown>,
        respond: Respond
      ) => Promise<Response>
    ) =>
    async (request: Request) => {
      if (!allowed(request, true))
        return json(
          {
            error:
              "This address doesn't work. Open Couch at the address it shows.",
          },
          403
        );
      const respond: Respond = (body, code = 200) =>
        cors(request, json(body, code));
      if (!store.remoteControlEnabled())
        return respond({ error: REMOTES_OFF(store.installationName()) }, 503);
      if (
        request.headers.get("content-type")?.split(";")[0]?.trim() !==
        "application/json"
      )
        return respond({ error: "Send a JSON pairing request." }, 415);
      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return respond({ error: "Invalid pairing request." }, 400);
      }
      if (!store.remoteControlEnabled())
        return respond({ error: REMOTES_OFF(store.installationName()) }, 503);
      if (!Predicate.isObjectOrArray(body))
        return respond({ error: "Invalid pairing request." }, 400);
      try {
        return await handle(body as Record<string, unknown>, respond);
      } catch (error) {
        return cors(request, failure(error, STORAGE_ERROR("this device")));
      }
    };
  const routes: Record<
    string,
    (request: Request) => Response | Promise<Response>
  > = {
    "/api/health": (request) =>
      allowed(request, false)
        ? json({ ok: true, player: status() })
        : json(
            {
              error:
                "This address doesn't work. Open Couch at the address it shows.",
            },
            403
          ),
    "/api/connection": (request) =>
      allowed(request, false)
        ? cors(
            request,
            json({
              name: store.installationName(),
              installationId: store.installationId(),
              urls: connectionUrls,
              player: status(),
              remoteControlEnabled: store.remoteControlEnabled(),
              ...(options.managedLan ? { lanError } : {}),
              tvPresentation: process.env.COUCH_TV_PRESENTATION === "1",
              tvAppliance,
              tvModeChangeable: !!options.nativeTvMode && !tvAppliance,
              systemAudio,
              airplay: airplay.availability(),
              updates: !!options.nativeUpdates,
            })
          )
        : json(
            {
              error:
                "This address doesn't work. Open Couch at the address it shows.",
            },
            403
          ),
    "POST /api/pair": publicPairing(async (body, respond) => {
      if (Date.now() - pairWindow >= 60_000) {
        pairWindow = Date.now();
        wrongCodes = 0;
      }
      if (wrongCodes >= 20)
        return respond(
          { error: "Too many tries. Try again in a minute." },
          429
        );
      if (!("code" in body) || body.code !== pairingCode) {
        wrongCodes++;
        return respond(
          { error: "That code is wrong. Enter the one Couch shows now." },
          401
        );
      }
      const previous =
        typeof body.id === "string" ? store.device(body.id) : null;
      const token = store.pair(
        "id" in body ? body.id : undefined,
        "name" in body ? body.name : undefined
      );
      if (previous) retireDevice(previous.id, previous.name);
      invalidate("devices");
      return respond({
        token,
        device: store.deviceForToken(token),
        installationId: store.installationId(),
      });
    }),
    "POST /api/pair/tv": publicPairing(async (body, respond) =>
      respond(tvPairing.request(body.id, body.name))
    ),
    "POST /api/pair/tv/poll": publicPairing(async (body, respond) =>
      respond(tvPairing.collect(body.code, body.secret))
    ),
  };
  const api = publishWrites(async (request, upgrade) => {
    const url = new URL(request.url);
    const upload = url.pathname === "/api/live/upload";
    const websocket = url.pathname === "/api/ws" || upload;
    if (!allowed(request, websocket))
      return json(
        {
          error:
            "This address doesn't work. Open Couch at the address it shows.",
        },
        403
      );
    if (request.method === "OPTIONS")
      return cors(
        request,
        new Response(null, {
          status: 204,
          headers: {
            "Access-Control-Allow-Methods": "GET, POST, DELETE",
            "Access-Control-Allow-Headers": "Authorization, Content-Type",
            "Access-Control-Max-Age": "600",
            ...(url.pathname === "/api/audio/session"
              ? { "Access-Control-Allow-Credentials": "true" }
              : {}),
          },
        })
      );
    const token = websocket
      ? (url.searchParams.get("token") ?? "")
      : (request.headers.get("authorization")?.replace(/^Bearer /u, "") ?? "");
    const trusted =
      token === options.hostToken &&
      (!options.managedLan || loopbackPeer(requestPeer(request)));
    if (!trusted && !store.remoteControlEnabled())
      return cors(
        request,
        json({ error: REMOTES_OFF(store.installationName()) }, 503)
      );
    const identity = (): DeviceIdentity | null => {
      if (closed) return null;
      if (trusted)
        return {
          device: store.hostDevice(),
          authority: "host",
          claimAvailable: devices.claimAvailable(),
        };
      if (!store.remoteControlEnabled()) return null;
      const device = store.deviceForToken(token);
      return device
        ? {
            device,
            authority: device.role,
            claimAvailable: devices.claimAvailable(),
          }
        : null;
    };
    if (websocket && !upload) {
      const previous = trusted ? null : store.deviceForToken(token);
      if (
        store.identify(trusted ? null : token, url.searchParams.get("device"))
      ) {
        if (previous) retireDevice(previous.id, previous.name);
        invalidate("devices");
      }
    }
    const caller = identity();
    if (!caller)
      return cors(request, json({ error: "Pair this device first." }, 401));
    if (url.pathname === "/api/live/ice-servers")
      return cors(
        request,
        request.method === "GET"
          ? json(iceServers())
          : new Response(null, { status: 405, headers: { Allow: "GET" } })
      );
    const administrator = () =>
      caller.authority === "controller"
        ? cors(request, json({ error: ADMIN_ONLY }, 403))
        : null;
    const stillAdministrator = () => {
      const current = identity();
      if (!current || current.authority === "controller")
        throw new ControllerError(NO_LONGER_ADMIN, 403);
    };
    if (url.pathname === "/api/settings/live-relay/local") {
      const refused = administrator();
      if (refused) return refused;
      if (request.method === "GET")
        return cors(request, json(localRelay.state()));
      if (request.method !== "POST")
        return cors(
          request,
          new Response(null, { status: 405, headers: { Allow: "GET, POST" } })
        );
      try {
        const enabled = await settingField(request, "enabled");
        if (typeof enabled !== "boolean")
          throw new ControllerError(
            "Choose whether to run the built-in relay."
          );
        if (!options.managedLan)
          throw new ControllerError(
            "The built-in relay requires Couch's managed LAN listener."
          );
        stillAdministrator();
        store.saveLocalRelayEnabled(enabled);
        await localRelay.setEnabled(enabled);
        return cors(request, json(localRelay.state()));
      } catch (error) {
        return cors(
          request,
          failure(error, "Couldn't save the local relay setting.")
        );
      }
    }
    if (
      url.pathname === "/api/settings/airplay" ||
      url.pathname === "/api/settings/airplay/code" ||
      url.pathname === "/api/settings/airplay/ask-code"
    ) {
      const refused = administrator();
      if (refused) return refused;
      if (request.method === "GET" && url.pathname === "/api/settings/airplay")
        return cors(request, json(airplay.state()));
      if (request.method !== "POST")
        return cors(
          request,
          new Response(null, {
            status: 405,
            headers: {
              Allow:
                url.pathname === "/api/settings/airplay" ? "GET, POST" : "POST",
            },
          })
        );
      try {
        if (url.pathname.endsWith("/code")) {
          stillAdministrator();
          store.newAirPlayCode();
          await airplay.renew();
        } else if (url.pathname.endsWith("/ask-code")) {
          const askCode = await settingField(request, "enabled");
          if (typeof askCode !== "boolean")
            throw new ControllerError(
              "Choose whether AirPlay asks for a code."
            );
          stillAdministrator();
          store.saveAirPlayAskCode(askCode);
          await airplay.renew();
        } else {
          const enabled = await settingField(request, "enabled");
          if (typeof enabled !== "boolean")
            throw new ControllerError("Choose whether to receive AirPlay.");
          const { status: airplayStatus, error } = airplay.state();
          if (
            enabled &&
            (airplayStatus === "unsupported" || airplayStatus === "unavailable")
          )
            throw new ControllerError(error!, 409);
          stillAdministrator();
          store.saveAirPlayEnabled(enabled);
          await airplay.setEnabled(enabled);
        }
        stillAdministrator();
        return cors(request, json(airplay.state()));
      } catch (error) {
        return cors(
          request,
          failure(error, "Couldn't save the AirPlay setting.")
        );
      }
    }
    if (url.pathname === "/api/settings/live-relay") {
      const refused = administrator();
      if (refused) return refused;
      if (request.method === "GET") return cors(request, json(relaySettings()));
      if (request.method !== "POST")
        return cors(
          request,
          new Response(null, { status: 405, headers: { Allow: "GET, POST" } })
        );
      try {
        const relay = parseLiveRelay(await settingField(request, "relay"));
        stillAdministrator();
        store.saveLiveRelay(relay);
        savedRelay = relay;
        publishIce();
        return cors(request, json(relaySettings()));
      } catch (error) {
        return cors(request, failure(error, "Couldn't save the live relay."));
      }
    }
    if (upload) {
      const sourceId = url.searchParams.get("sourceId") ?? "",
        key = url.searchParams.get("key") ?? "",
        uploadId = url.searchParams.get("uploadId") ?? undefined;
      if (
        !live.acceptsUpload(
          sourceId,
          trusted ? hostId() : caller.device!.id,
          key,
          uploadId
        )
      )
        return json({ error: "This capture upload is not authorized." }, 403);
      if (
        trusted &&
        loopbackPeer(requestPeer(request)) &&
        request.headers.has(directUploadHeader) &&
        live.source(sourceId)?.audioDelivery === "pcm"
      ) {
        const location = await sendspin.directUpload(sourceId);
        return location
          ? new Response(null, { status: 307, headers: { Location: location } })
          : json({ error: "The capture upload is no longer available." }, 409);
      }
      return upgrade((socket) => {
        const source = live.source(sourceId),
          deviceId = trusted ? hostId() : caller.device!.id;
        const admitted = () => {
          const current = identity();
          return (
            !!current &&
            (trusted || current.device?.id === deviceId) &&
            live.source(sourceId) === source &&
            live.acceptsUpload(sourceId, deviceId, key, uploadId)
          );
        };
        if (!admitted())
          return void socket.close(
            1008,
            "The capture upload is no longer authorized."
          );
        socket.on("message", () => {
          if (!admitted())
            socket.close(1008, "The capture upload is no longer authorized.");
        });
        if (
          !(source?.audioDelivery === "pcm"
            ? sendspin.acceptSource(socket, sourceId)
            : liveStreams.accept(sourceId, socket))
        )
          socket.close(1008, "The capture upload is no longer available.");
      })
        ? undefined
        : json({ error: "WebSocket upgrade required." }, 426);
    }
    if (url.pathname === "/api/audio/session" && request.method === "POST") {
      const response = cors(request, new Response(null, { status: 204 }));
      response.headers.set(
        "Set-Cookie",
        `couch_audio=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/sendspin${url.protocol === "https:" ? "; Secure" : ""}`
      );
      response.headers.set("Access-Control-Allow-Credentials", "true");
      return response;
    }
    if (url.pathname === "/api/settings/live-audio") {
      const refused = administrator();
      if (refused) return refused;
      if (request.method === "GET")
        return cors(request, json(store.liveAudioSettings()));
      if (request.method !== "POST")
        return cors(
          request,
          new Response(null, { status: 405, headers: { Allow: "GET, POST" } })
        );
      try {
        const settings = await settingField(request, "settings");
        stillAdministrator();
        store.saveLiveAudioSettings(settings);
        broadcast();
        return cors(request, json(store.liveAudioSettings()));
      } catch (error) {
        return cors(
          request,
          failure(error, "Couldn't save the audio settings.")
        );
      }
    }
    if (url.pathname === "/api/settings/sharing") {
      if (request.method === "GET")
        return cors(request, json({ enabled: store.remoteControlEnabled() }));
      if (request.method !== "POST")
        return cors(
          request,
          new Response(null, { status: 405, headers: { Allow: "GET, POST" } })
        );
      const refused = administrator();
      if (refused) return refused;
      try {
        const enabled = await settingField(request, "enabled");
        if (typeof enabled !== "boolean")
          throw new ControllerError("Choose whether to share on the network.");
        stillAdministrator();
        if (
          enabled
            ? !store.remoteControlEnabled()
            : loopbackPeer(requestPeer(request))
        )
          await lan?.setEnabled(enabled);
        store.saveRemoteControlEnabled(enabled);
        void airplay.refresh();
        if (!enabled && lan && !loopbackPeer(requestPeer(request)))
          void lan
            .setEnabled(
              false,
              // oxlint-disable-next-line promise/avoid-new -- it comes later, and something else waits for it
              new Promise<void>((resolve) => afterResponse(request, resolve))
            )
            .catch((reason: unknown) =>
              console.error("Couch: couldn't stop the LAN listener.", reason)
            );
        if (!enabled) {
          for (const device of store.devices())
            if (device.role !== "host") sendspin.drop(device.id);
          for (const socket of sockets)
            if (!socket.data.trusted) {
              sockets.delete(socket);
              socket.close(4003, "Sharing is off. Your pairing is remembered.");
            }
        }
        if (!enabled)
          for (const playback of all()) {
            playback.outputs = playback.outputs.map((output) =>
              output.deviceId === hostId() ? { ...output, local: true } : output
            );
            if (playback.held?.deviceId === hostId())
              playback.held = { ...playback.held, local: true };
          }
        applyConsent();
        invalidate("devices");
        return cors(request, json({ enabled }));
      } catch (error) {
        return cors(
          request,
          errorAnswer(error, "Couldn't save Share on network.")
        );
      }
    }
    if (url.pathname === "/api/settings/http") {
      if (!options.managedLan)
        return cors(
          request,
          json(
            { error: "HTTP connections need Couch's managed LAN listener." },
            404
          )
        );
      if (request.method === "GET")
        return cors(request, json({ enabled: allowLanHttp }));
      if (request.method !== "POST")
        return cors(
          request,
          new Response(null, { status: 405, headers: { Allow: "GET, POST" } })
        );
      const refused = administrator();
      if (refused) return refused;
      try {
        const enabled = await settingField(request, "enabled");
        if (typeof enabled !== "boolean")
          throw new ControllerError(
            "Choose whether to allow HTTP connections."
          );
        stillAdministrator();
        store.saveAllowLanHttp(enabled);
        allowLanHttp = enabled;
        lan?.server?.setAllowHttp(enabled, request);
        publishLanUrls();
        invalidate("devices");
        return cors(request, json({ enabled }));
      } catch (error) {
        return cors(
          request,
          errorAnswer(error, "Couldn't save HTTP connections.")
        );
      }
    }
    if (url.pathname === "/api/settings/tv-mode") {
      if (request.method !== "POST")
        return cors(
          request,
          new Response(null, { status: 405, headers: { Allow: "POST" } })
        );
      const refused = administrator();
      if (refused) return refused;
      try {
        const enabled = await settingField(request, "enabled");
        if (typeof enabled !== "boolean")
          throw new ControllerError("Choose whether to use TV mode.");
        if (tvAppliance)
          throw new ControllerError(
            `TV mode is set by ${store.installationName()}'s launcher.`,
            409
          );
        if (!options.nativeTvMode)
          throw new ControllerError("TV mode needs the Couch app.", 409);
        stillAdministrator();
        await options.nativeTvMode(enabled);
        return cors(request, json({ enabled }));
      } catch (error) {
        return cors(request, errorAnswer(error, "Couldn't change TV mode."));
      }
    }
    if (url.pathname === "/api/settings/origin-domain") {
      if (!options.managedLan || caller.authority === "controller")
        return cors(request, json({ error: ADMIN_ONLY }, 403));
      if (request.method === "GET") {
        await lan?.refresh().catch(() => {});
        return cors(request, json(originSettings()));
      }
      if (request.method !== "POST")
        return cors(
          request,
          new Response(null, { status: 405, headers: { Allow: "GET, POST" } })
        );
      try {
        const value = await settingField(request, "domain");
        if (typeof value !== "string")
          throw new ControllerError("Enter a network address.");
        const domain = value.trim();
        const alias = domain ? originDomainUrl(domain, port) : "";
        if (alias)
          try {
            await lan?.validateAlias(alias);
          } catch (error) {
            throw new ControllerError(
              error instanceof Error
                ? error.message
                : "That address isn't available."
            );
          }
        if (identity()?.authority === "controller" || !identity())
          throw new ControllerError(NO_LONGER_ADMIN, 403);
        const previous = store.originDomain() || suggestedDomain;
        const previousAlias = previous
          ? secureOrigin(
              originDomainUrl(previous, port, !previous.startsWith("http://")),
              port
            )
          : "";
        store.saveOriginDomain(alias);
        const usingPreviousAlias =
          previousAlias &&
          (request.headers.get("host")?.toLowerCase() ===
            new URL(previousAlias).host ||
            request.headers.get("origin") === previousAlias);
        if (
          usingPreviousAlias &&
          previousAlias !== (alias && secureOrigin(alias, port))
        )
          retainedOrigins.add(previousAlias);
        await lan?.refresh().catch(() => {});
        return cors(request, json(originSettings()));
      } catch (error) {
        return cors(
          request,
          failure(error, "Couldn't save the network address.")
        );
      }
    }
    const tvRequest = /^\/api\/pair\/tv\/(?<code>\d{6})$/u.exec(
      url.pathname
    )?.[1];
    if (tvRequest) {
      const refused = administrator();
      if (refused) return refused;
      if (request.method !== "GET" && request.method !== "POST")
        return cors(
          request,
          new Response(null, { status: 405, headers: { Allow: "GET, POST" } })
        );
      try {
        return cors(
          request,
          json(
            request.method === "GET"
              ? tvPairing.describe(tvRequest)
              : tvPairing.approve(tvRequest)
          )
        );
      } catch (error) {
        return cors(request, failure(error, STORAGE_ERROR("this device")));
      }
    }
    if (url.pathname === "/api/build" && request.method === "GET")
      return cors(request, json(buildInfo));
    if (url.pathname === "/api/devices/me" && request.method === "GET")
      return cors(request, await devices.handle(request, identity));
    {
      let on: PlayOutput[] = [];
      try {
        if (!websocket && /\/(?:load|play)$/u.test(url.pathname))
          on = parsePlayOn(url.searchParams.getAll("on"));
      } catch (error) {
        return cors(request, json({ error: (error as Error).message }, 400));
      }
      const playedBy = playingOn(
        playbackActor(
          trusted ? null : caller.device!.id,
          request.headers.get(tabHeader)
        ),
        on
      );
      const currentIdentity = identity;
      const authorize = () => {
        const current = identity();
        if (!current || (!trusted && current.device?.id !== caller.device!.id))
          throw new ControllerError(
            "This device was removed. Pair again.",
            401
          );
      };
      if (
        websocket &&
        buildInfo.packaged &&
        buildKey(buildInfo) !== url.searchParams.get("build")
      )
        return cors(request, json({ error: VERSION_MISMATCH }, 409));
      if (!trusted) store.touchDevice(caller.device!.id);
      if (!websocket) {
        try {
          if (url.pathname === "/api/settings/streamingcommunity")
            return cors(
              request,
              await streamingCommunitySettings.handle(request, currentIdentity)
            );
          if (url.pathname === "/api/settings/startup")
            return cors(
              request,
              await startup.handle(request, currentIdentity)
            );
          if (/^\/api\/bluetooth(?:\/|$)/u.test(url.pathname))
            return cors(
              request,
              await bluetoothSettings(
                request,
                currentIdentity,
                options.nativeBluetooth
              )
            );
          if (/^\/api\/sound(?:\/|$)/u.test(url.pathname))
            return cors(request, await sound!.handle(request, currentIdentity));
          if (/^\/api\/display(?:\/|$)/u.test(url.pathname))
            return cors(
              request,
              await displaySettings(
                request,
                currentIdentity,
                options.nativeDisplay
              )
            );
          if (/^\/api\/updates(?:\/|$)/u.test(url.pathname))
            return cors(
              request,
              await updateSettings(
                request,
                currentIdentity,
                invokeUpdate,
                updateTargets,
                {
                  releases: releaseHistory,
                  helpers: options.helperUpdates,
                  playing: (id) =>
                    id === "host"
                      ? ["loading", "playing", "paused"].includes(status())
                      : live
                          .sources()
                          .some((source) => source.deviceId === id) ||
                        all().some(
                          (playback) =>
                            ["loading", "playing", "paused"].includes(
                              stateOf(playback).player.status
                            ) &&
                            (playback.outputs.some(
                              (output) => output.deviceId === id
                            ) ||
                              playback.held?.deviceId === id)
                        ),
                }
              )
            );
          if (/^\/api\/appearance(?:\/|$)/u.test(url.pathname))
            return cors(
              request,
              await appearance.handle(request, currentIdentity)
            );
          if (/^\/api\/iptv(?:\/|$)/u.test(url.pathname))
            return cors(
              request,
              await guide.handle(request, currentIdentity, playedBy)
            );
          if (
            /^\/api\/devices(?:\/|$)/u.test(url.pathname) ||
            url.pathname === "/api/settings" ||
            url.pathname === "/api/settings/setup"
          )
            return cors(
              request,
              await devices.handle(request, currentIdentity)
            );
          if (
            /^\/api\/radio\/(?:avoid(?:\/programmes)?|programmes|sources|playlists(?:\/[\w-]{1,80}(?:\/refresh)?)?)$/u.test(
              url.pathname
            )
          )
            return cors(
              request,
              await radioSettings.handle(request, currentIdentity)
            );
          if (url.pathname === "/api/identified-songs")
            return cors(
              request,
              await songIdentification.handle(request, authorize, playedBy!)
            );
          if (/^\/api\/for-later(?:\/|$)/u.test(url.pathname))
            return cors(
              request,
              await forLater.handle(request, authorize, playedBy)
            );
          if (/^\/api\/hidden(?:\/|$)/u.test(url.pathname))
            return cors(request, await hidden.handle(request, authorize));
          if (url.pathname === "/api/new")
            return cors(request, await whatsNew.handle(request, authorize));
          if (/^\/api\/saved(?:\/|$)/u.test(url.pathname))
            return cors(request, await saved.handle(request, authorize));
          if (/^\/api\/home(?:\/|$)/u.test(url.pathname)) {
            const pairedAt =
              playedBy && store.device(playedBy.deviceId)?.createdAt;
            return cors(
              request,
              await home.handle(request, authorize, pairedAt)
            );
          }
          if (url.pathname === "/api/autoplay" && request.method === "GET")
            try {
              authorize();
              const playback = playbacks.get(
                url.searchParams.get("playback") ?? ""
              );
              const offset = Number(url.searchParams.get("offset") ?? 0);
              if (!playback)
                throw new ControllerError("Playback changed.", 404);
              requirePlayback(playback, playedBy?.deviceId ?? hostId());
              if (!Number.isSafeInteger(offset) || offset < 0)
                throw new ControllerError("Invalid offset.", 400);
              return cors(request, json(playback.session.autoplayPage(offset)));
            } catch (error) {
              return cors(
                request,
                failure(error, "Couldn't read what plays next. Try again.")
              );
            }
          if (url.pathname === "/api/playback-preview") {
            const playbackId = url.searchParams.get("playbackId") ?? "";
            const playback = playing(playbackId);
            const preview = playback?.preview;
            const reading = new Request(request, {
              signal: AbortSignal.any([
                request.signal,
                shutdown.signal,
                ...(preview ? [preview.controller.signal] : []),
              ]),
            });
            return cors(
              request,
              await playbackPreviewResponse(
                reading,
                async () => (await preview?.resolved.media)?.preview,
                () => {
                  authorize();
                  if (
                    !playback ||
                    !playback.outputs.length ||
                    playing(playbackId) !== playback ||
                    preview !== playback.preview ||
                    preview?.resolved.playbackId !== playbackId
                  )
                    throw new ControllerError("Playback changed.", 404);
                  requirePlayback(playback, playedBy?.deviceId ?? hostId());
                }
              )
            );
          }
          if (url.pathname === "/api/artwork")
            return cors(
              request,
              await artworkResponse(request, authorize, (address) =>
                currentPicture(address, healStreamingCommunity)
              )
            );
          if (url.pathname === "/api/subtitles")
            return cors(
              request,
              await subtitles.handle(request, () => {
                authorize();
                const playback = playing(
                  url.searchParams.get("playbackId") ?? ""
                );
                if (playback) {
                  requireProgramme(playback, playedBy?.deviceId ?? hostId());
                  if (mpvPlayback === playback)
                    throw new ControllerError(
                      "Subtitle files don't work here.",
                      409
                    );
                }
              })
            );
          return cors(
            request,
            await (/^\/api\/playlists(?:\/|$)/u.test(url.pathname)
              ? playlists.handle(request, authorize, playedBy)
              : url.pathname.startsWith("/api/providers/")
                ? providers.handle(request, authorize)
                : catalog.handle(request, trusted, authorize, playedBy))
          );
        } finally {
          for (const playback of all())
            if (playedBy && playback.createdFor === playedBy) {
              delete playback.createdFor;
              settle(playback);
            }
        }
      }
      const sharing = {
        audio: url.searchParams.get("audio") === "1",
        video: url.searchParams.get("video") === "1",
      };
      return upgrade({
        trusted,
        deviceId: trusted ? null : caller.device!.id,
        vp9: url.searchParams.get("vp9") === "1",
        edits: url.searchParams.get("edits") === "1",
        updates: url.searchParams.get("updates") === "1",
        sharing,
        tv: url.searchParams.get("tv") === "1",
        origin: request.headers.get("origin") ?? "",
        userAgent: request.headers.get("user-agent") ?? "",
        authorize,
        tab: url.searchParams.get("tab"),
        window: Date.now(),
        count: 0,
        moment: opened++ % moments,
      })
        ? undefined
        : json({ error: "WebSocket upgrade required." }, 400);
    }
  });
  const serveOptions = {
    hostname,
    port: options.port ?? 3800,
    maxRequestBodySize: subtitleSizeLimit,
    fetch: async (request: Request, upgrade: Upgrade<SocketData>) => {
      if (
        allowLanHttp &&
        !loopbackPeer(requestPeer(request)) &&
        !allowed(request, false)
      )
        return json(
          {
            error:
              "This address doesn't work. Open Couch at the address it shows.",
          },
          403
        );
      const { pathname } = new URL(request.url);
      const route = routes[pathname] ?? routes[`${request.method} ${pathname}`];
      if (route) return route(request);
      const audioToken =
        /^\/api\/audio\/(?<token>[^/]+)\/sendspin$/u.exec(pathname)?.[1] ??
        (pathname === "/sendspin"
          ? /(?:^|;\s*)couch_audio=(?<token>[^;]*)/u.exec(
              request.headers.get("cookie") ?? ""
            )?.[1]
          : undefined);
      if (audioToken || pathname === "/sendspin") {
        if (!allowed(request, false))
          return json(
            {
              error:
                "This address doesn't work. Open Couch at the address it shows.",
            },
            403
          );
        const host =
          audioToken === options.hostToken &&
          loopbackPeer(requestPeer(request));
        const device = host
          ? store.hostDevice()
          : store.remoteControlEnabled()
            ? store.deviceForToken(audioToken ?? "")
            : null;
        if (!device) return json({ error: "Pair this device first." }, 401);
        return upgrade({
          rawUpgrade: (req, socket, head) =>
            sendspin.upgrade(req, socket, head, device.id),
        })
          ? undefined
          : json({ error: "WebSocket upgrade required." }, 426);
      }
      if (
        request.method === "GET" &&
        /^\/api\/subtitles\/[\w-]+\.vtt$/u.test(pathname)
      )
        return subtitles.serve(new URL(request.url));
      if (request.method === "GET" && pathname.startsWith("/api/relay/"))
        return allowed(request, false)
          ? passThrough.serve(request)
          : new Response(null, { status: 403 });
      if (request.method === "GET" && pathname.startsWith("/api/live/media/")) {
        if (!allowed(request, false))
          return new Response(null, { status: 403 });
        const [
          sourceId = "",
          playbackId = "",
          principal = "",
          rendition = "",
          signature = "",
          file = "",
          ...extra
        ] = pathname.slice("/api/live/media/".length).split("/");
        const expected = Buffer.from(
            liveSignature(sourceId, playbackId, principal, rendition)
          ),
          supplied = Buffer.from(signature);
        const playback = playing(playbackId),
          peer = requestPeer(request).replace(/^::ffff:/u, "");
        const source = live.source(sourceId);
        const entitled =
          principal === "core"
            ? rendition === "av" && (loopbackPeer(peer) || peer === hostname)
            : !!playback?.outputs.some((output) => {
                if (output.deviceId !== principal) return false;
                const picture = output.picture && !!source?.video,
                  hasSound = output.sound && !!source?.audio;
                return playback.synced
                  ? picture && rendition === "video"
                  : live.relayed(sourceId, principal) &&
                      (picture || hasSound) &&
                      rendition === liveRendition(picture, hasSound);
              });
        if (
          extra.length ||
          !playback ||
          sourceOf(playback) !== sourceId ||
          expected.length !== supplied.length ||
          !timingSafeEqual(expected, supplied) ||
          !entitled
        )
          return new Response(null, { status: 404 });
        return cors(
          request,
          await liveStreams.response(sourceId, file, rendition as LiveRendition)
        );
      }
      const page =
        ["GET", "HEAD"].includes(request.method) &&
        !pathname.startsWith("/api/")
          ? await frontend(pathname)
          : null;
      return page ?? api(request, upgrade);
    },
    websocket: {
      maxPayload: 65_536,
      open(socket: Socket<SocketData>) {
        try {
          socket.data.authorize();
        } catch {
          socket.close(4001, "Pair this device again.");
          return;
        }
        sockets.add(socket);
        send(
          socket,
          JSON.stringify({
            type: "time",
            now: Date.now(),
          } satisfies ServerMessage)
        );
        send(
          socket,
          JSON.stringify({
            type: "liveIceServers",
            iceServers: iceServers(),
          } satisfies ServerMessage)
        );
        store.saveDeviceTv(deviceOf(socket), socket.data.tv);
        log(`device online ${nameOf(deviceOf(socket))}`);
        if (socket.data.updates && !socket.data.trusted)
          clientUpdates.set(
            socket,
            createNativeUpdates((requestId, action) => {
              send(
                socket,
                JSON.stringify({
                  type: "updates",
                  requestId,
                  action,
                } satisfies ServerMessage)
              );
            })
          );
        if (socket.data.deviceId) {
          const { audio, video } = sharingOf(socket.data.deviceId),
            { sharing } = socket.data;
          shared.set(socket.data.deviceId, sharing);
          if (sharing.audio !== audio || sharing.video !== video)
            applyConsent();
        }
        const playback = servedBy(deviceOf(socket));
        if (playback && mpvPlayback !== playback) handOver(playback, socket);
        devicesChanged([deviceOf(socket)]);
      },
      close(socket: Socket<SocketData>) {
        if (sockets.delete(socket) && !closed)
          log(`device offline ${nameOf(deviceOf(socket))}`);
        remote.close(socket);
        clientUpdates.get(socket)?.close();
        clientUpdates.delete(socket);
        if (closed) return;
        for (const [deviceId, { volume, by, before }] of moving)
          if (
            by === socket &&
            (deviceId === deviceOf(socket) || sharingOf(deviceId).audio)
          ) {
            const playback = servedBy(deviceId);
            if (playback && !volume && before !== undefined)
              (playback.silenced ??= new Map()).set(deviceId, before);
            store.saveDeviceSound(deviceId, { volume });
          }
        endMoving(socket);
        try {
          socket.data.speedHold?.release();
        } catch {}
        releaseRemote(socket);
        const next = newest(deviceOf(socket));
        if (next) store.saveDeviceTv(deviceOf(socket), next.data.tv);
        const receiving = new Set(
          all().filter((playback) =>
            live.receivers(playback.id).includes(socket)
          )
        );
        const { failedAt } = socket.data;
        const brokeOff =
          failedAt !== undefined && Date.now() - failedAt < LEAVING_MS
            ? all().find((playback) => playback.renderer === socket)
            : undefined;
        live.disconnect(socket);
        for (const playback of all())
          if (
            sourceOf(playback) &&
            (playback.renderer === socket || receiving.has(playback))
          )
            reconcile(playback);
          else if (playback.renderer === socket) {
            const tab = newest(deviceOf(socket));
            if (tab) handOver(playback, tab);
            else playback.renderer = null;
          } else if (playback.screens.delete(socket)) show(playback);
        for (const playback of all())
          if (
            playback.outputs.some(
              (output) => output.deviceId === deviceOf(socket)
            )
          )
            offline(playback, deviceOf(socket), playback === brokeOff);
        devicesChanged([deviceOf(socket)]);
        if (socket.data.deviceId)
          void options
            .nativeBluetooth?.({ op: "cancel", owner: socket.data.deviceId })
            .catch(() => {});
      },
      async message(socket: Socket<SocketData>, message: string | null) {
        if (socket.readyState !== 1) return;
        try {
          socket.data.authorize();
        } catch {
          socket.close(4001, "Pair this device again.");
          return;
        }
        if (socket.data.deviceId) store.touchDevice(socket.data.deviceId);
        if (message === null) {
          socket.close(1003, "JSON text messages required.");
          return;
        }
        const signal = parseLiveSignal(message);
        if (signal) {
          if (
            !socket.data.signaling ||
            Date.now() - socket.data.signaling.window >= 1000
          )
            socket.data.signaling = {
              window: Date.now(),
              count: 0,
              bytes: 0,
              peers: new Map(),
            };
          const budget = socket.data.signaling;
          let peer = budget.peers.get(signal.peerId);
          if (!peer) {
            peer = { descriptions: 0, candidates: 0 };
            budget.peers.set(signal.peerId, peer);
          }
          const excess = signal.signal.description
            ? ++peer.descriptions > 4
            : ++peer.candidates > 64;
          if (
            ++budget.count > 8192 ||
            (budget.bytes += Buffer.byteLength(message)) > 8 * 1024 * 1024 ||
            budget.peers.size > 256 ||
            excess
          ) {
            socket.close(1008, "Too much live signaling.");
            return;
          }
          try {
            live.receive(socket, signal);
          } catch {
            socket.close(1008, "No permission for that live peer.");
          }
          return;
        }
        if (Date.now() - socket.data.window >= 1000) {
          socket.data.window = Date.now();
          socket.data.count = 0;
        }
        if (++socket.data.count > 60) {
          socket.close(1008, "Too many commands.");
          return;
        }
        if (message === aliveMessage) {
          send(socket, aliveMessage);
          return;
        }
        if (clientUpdates.has(socket)) {
          try {
            const reply = JSON.parse(message);
            if (reply?.type === "updates") {
              clientUpdates.get(socket)!.receive(reply);
              return;
            }
          } catch {}
        }
        if (remote.receive(socket, message)) return;
        const uploadFailure = parseLiveUploadFailed(message);
        if (uploadFailure) {
          let accepted;
          try {
            accepted = live.acceptsUploadFailure(
              socket,
              uploadFailure.sourceId,
              uploadFailure.uploadId
            );
          } catch {
            socket.close(1008, "No permission for that live upload.");
            return;
          }
          if (accepted) {
            const { sourceId, error } = uploadFailure;
            if (live.source(sourceId)?.audioDelivery !== "pcm")
              liveStreams.fail(sourceId, error);
            else {
              sendspin.endSource(sourceId);
              for (const playback of all())
                if (sourceOf(playback) === sourceId)
                  unavailable(playback, error);
              live.upload(sourceId, false);
              live.end(socket, sourceId);
            }
          }
          return;
        }
        const unreachable = parseLiveFailed(message);
        if (unreachable) {
          let peer;
          try {
            peer = live.unreachable(socket, unreachable.peerId);
          } catch {
            socket.close(1008, "No permission for that live peer.");
            return;
          }
          liveFailed(peer, unreachable.error);
          return;
        }
        const behind = parseBehind(message);
        if (behind) {
          const before = behindOf.get(socket);
          behindOf.set(socket, behind);
          if (
            before?.picture !== behind.picture ||
            before?.sound !== behind.sound
          )
            devicesChanged([deviceOf(socket)]);
          return;
        }
        const player = parsePlayer(message);
        if (player) {
          socket.data.failedAt =
            player.status === "error"
              ? (socket.data.failedAt ?? Date.now())
              : undefined;
          const loaded = browserLoads.get(socket);
          if (player.playbackId && relaying.get(socket) === player.playbackId)
            return;
          if (
            player.status === "error" &&
            player.playbackId &&
            loaded?.playbackId === player.playbackId &&
            relayFallback(socket, loaded, player)
          )
            return;
          const refused =
            player.status === "error" &&
            player.playbackId &&
            loaded?.playbackId === player.playbackId
              ? (passThrough.refused(player.playbackId, loaded.source) ??
                (loaded.audioSource
                  ? passThrough.refused(player.playbackId, loaded.audioSource)
                  : undefined))
              : undefined;
          if (player.status === "playing" && player.playbackId && loaded)
            passThrough.plays(player.playbackId, loaded.source);
          const limit =
            player.playbackId &&
            loaded &&
            passThrough.limit(player.playbackId, loaded.source);
          const playback = all().find(
            (item) =>
              item.renderer === socket ||
              item.carrying === socket ||
              item.screens.has(socket)
          );
          if (player.status === "error" && limit) player.error = limit;
          else if (refused && refused >= 500 && playback)
            player.error = sourceFailure(playback);
          else if (refused)
            player.error = "The website refused to send this. Try again.";
          const echoed =
            playback?.synced &&
            playback.heard?.status === "error" &&
            player.playbackId === playback.heard.playbackId &&
            player.error === playback.heard.error?.slice(0, 300);
          const problem =
            player.status === "error"
              ? `${player.playbackId} ${player.error}`
              : "";
          if (
            playback &&
            problem &&
            !echoed &&
            !failures.get(socket)?.has(problem)
          ) {
            logPlaybackError(
              playback.id,
              `on ${nameOf(deviceOf(socket))}`,
              playback.media?.source,
              `${player.error ?? ""}${refused ? ` HTTP ${refused}` : ""}`
            );
            if (!failures.has(socket)) failures.set(socket, new Set());
            failures.get(socket)!.add(problem);
          }
          const screen = playback?.screens.get(socket);
          if (screen?.playbackId === player.playbackId) {
            screen.playing = player.status === "playing" && !player.buffering;
            const started = screen.started || player.status === "playing";
            const error =
              player.status === "error"
                ? (player.error ?? undefined)
                : undefined;
            if (started !== screen.started || error !== screen.error) {
              Object.assign(screen, { started, error });
              broadcast();
            }
          }
          if (
            playback &&
            player.playbackId === playback.loaded?.playbackId &&
            (playback.renderer === socket || playback.carrying === socket)
          ) {
            if (player.status === "paused") playback.asked = undefined;
            else if (
              player.status === "loading" &&
              !player.buffering &&
              player.tracks
            )
              playback.asked ??= Date.now();
            playback.place =
              player.status === "playing" && !player.buffering
                ? { position: player.position, at: Date.now() }
                : undefined;
          }
          if (playback?.carrying === socket && player.status === "playing")
            playback.session.observe(player);
          if (playback?.synced) {
            if (player.tracks?.some((track) => track.kind === "video")) {
              playback.seen = player;
              observeSynced(playback);
            }
            if (
              player.playbackId &&
              player.duration !== null &&
              playback.heard?.duration == null
            )
              playback.synced.duration(player.playbackId, player.duration);
          } else if (playback && mpvPlayback !== playback) {
            const { cantMix } = stateOf(playback).player;
            playback.session.observe(player);
            if (player.cantMix !== cantMix) level(playback);
          }
          return;
        }
        let command;
        try {
          command = parseCommand(message);
        } catch {
          socket.close(1008, "Couch can't play this.");
          return;
        }
        let result: ServerMessage = {
          type: "result",
          requestId: command.requestId,
          ok: true,
        };
        let playedBy: PlaybackActor | undefined;
        try {
          const action = byItem(command.action);
          const explicitPlayOn =
            "playNow" in action && action.playNow
              ? ("outputs" in action && action.outputs) ||
                (action.deviceId ? [{ deviceId: action.deviceId }] : undefined)
              : undefined;
          playedBy = playingOn(
            playbackActor(socket.data.deviceId, socket.data.tab),
            explicitPlayOn
          );
          const deviceId = deviceOf(socket);
          const authorize = socket.data.authorize;
          const guardedTarget = command.targetDeviceId;
          const remoteTarget =
            guardedTarget ??
            (remoteControllers.has(deviceId) && !explicitPlayOn
              ? selected(deviceId)
              : undefined);
          const releasing = action.type === "holdSpeed" && !action.held;
          if (guardedTarget && !releasing) {
            if (selected(deviceId) !== guardedTarget)
              throw new Error(
                "Remote moved to another TV. Choose this one again."
              );
            requireControl(guardedTarget, deviceId);
            if (!tvSocket(guardedTarget))
              throw new Error(
                "The TV isn't connected. Try again when it's back."
              );
            if (
              (action.type === "volume" ||
                action.type === "mute" ||
                action.type === "navigate" ||
                action.type === "text") &&
              action.deviceId &&
              action.deviceId !== guardedTarget
            )
              throw new Error(
                "Remote moved to another TV. Choose this one again."
              );
            if (
              action.type !== "selectPlayback" &&
              "playbackId" in action &&
              action.playbackId &&
              servedBy(guardedTarget) !== named(action.playbackId)
            )
              throw new Error("What plays on the TV changed. Try again.");
            if (
              "entryId" in action &&
              servedBy(guardedTarget) !==
                holding(action.entryId, action.type === "play")
            )
              throw new Error("Up next on the TV changed. Try again.");
          }
          let playback: Playback | undefined;
          let removed: string | undefined;
          const enqueued = enqueueMedia(
            action,
            authorize,
            playedBy,
            explicitPlayOn ? undefined : remoteTarget
          );
          if (releasing) {
            if (socket.data.speedHold?.playbackId === action.playbackId) {
              const { release: letGo } = socket.data.speedHold;
              delete socket.data.speedHold;
              letGo();
            }
          } else if (enqueued) {
            await enqueued;
            if (closed) return;
            playback = lookedAt(deviceId);
          } else if (
            action.type === "saveGroup" ||
            action.type === "removeGroup"
          ) {
            authorize();
            if (action.type === "saveGroup") store.saveGroup(action.group);
            else store.removeGroup(action.id);
            broadcast();
          } else if (action.type === "askEveryDevice") {
            authorize();
            if (
              socket.data.deviceId &&
              store.device(socket.data.deviceId)?.role !== "administrator"
            )
              throw new ControllerError(ADMIN_ONLY, 403);
            store.saveAskEveryDevice(action.enabled);
            common.askEveryDevice = action.enabled;
            broadcast();
          } else if (action.type === "publishLive") {
            if (action.intent === "live" && !socket.data.trusted)
              throw new ControllerError(
                "Live starts only in the Couch app, on the computer that runs Couch.",
                403
              );
            const source = live.publish(socket, action);
            if (source.audioDelivery === "pcm") {
              sendspin.registerSource(source.id, source);
              live.upload(source.id, true);
            }
          } else if (action.type === "updateLiveMetadata") {
            const source = live.updateMetadata(
              socket,
              action.sourceId,
              action.metadata
            );
            sendspin.updateSource(source);
          } else if (action.type === "removeLiveListener") {
            authorize();
            if (
              socket.data.deviceId &&
              store.device(socket.data.deviceId)?.role !== "administrator"
            )
              throw new ControllerError(ADMIN_ONLY, 403);
            playback = playbacks.get(action.playbackId);
            const sourceId =
              playback && intentOf(playback) === "live"
                ? sourceOf(playback)
                : undefined;
            if (
              !playback ||
              !sourceId ||
              !playback.outputs.some(
                (output) => output.deviceId === action.deviceId
              )
            )
              throw new ControllerError("That device stopped listening.", 409);
            const remover = socket.data.deviceId ?? hostId();
            const source = live.source(sourceId);
            playback.session.notice(
              { deviceId: remover, name: nameOf(remover) },
              `${nameOf(remover)} removed this device from ${source ? liveTitle(source) : "the Live"}.`,
              "listener-removed",
              action.deviceId
            );
            flush();
            leave(playback, action.deviceId);
            reconcile(playback);
            broadcast();
          } else if (action.type === "leave") {
            playback = named(action.playbackId);
            if (
              !playback ||
              !playback.outputs.some((output) => output.deviceId === deviceId)
            )
              throw new ControllerError(
                "This device doesn't play that anymore.",
                409
              );
            leave(playback, deviceId);
            reconcile(playback);
            broadcast();
          } else if (action.type === "endLive") {
            live.end(socket, action.sourceId);
          } else if (action.type === "playLive") {
            const source = live.source(action.sourceId);
            if (!source) throw new Error("That isn't shared anymore.");
            const playNow = action.playNow !== false;
            const target = action.deviceId ?? playsOn(deviceId).deviceId,
              mayPlay = outputFor(target, deviceId),
              output = {
                ...mayPlay,
                picture: action.picture ?? mayPlay.picture,
                sound: action.sound ?? mayPlay.sound,
              };
            const publisher = heldOutOf(source);
            const usable = (one: Output) =>
              one.deviceId !== publisher &&
              ((one.picture && source.video) || (one.sound && source.audio));
            const sharedBy = all().filter(
              (item) =>
                sourceOf(item) === source.id &&
                active(stateOf(item).player.status)
            );
            const receiving = sharedBy.filter((item) => item.outputs.length),
              waiting = sharedBy.findLast((item) => !item.outputs.length);
            const viewable =
              playNow && target === publisher && receiving.length === 1
                ? receiving[0]!.outputs.find((one) =>
                    shares(one.deviceId, deviceId)
                  )
                : undefined;
            const there = playNow
              ? receiving.find((item) =>
                  mixOf(item).some(
                    (one) => one.deviceId === (viewable?.deviceId ?? target)
                  )
                )
              : undefined;
            const joining =
              playNow && !there && target !== publisher
                ? receiving.length
                  ? receiving
                  : waiting
                    ? [waiting]
                    : []
                : [];
            if (playNow) {
              requireControl(target, deviceId);
              requireOutput(output, deviceId);
            }
            if (joining.length > 1)
              throw new ControllerError(
                `${liveTitle(source)} plays in several places. Open one in Playing now and switch on ${nameOf(target)} in Devices.`,
                409
              );
            let fresh = false,
              resumes = false;
            if (there) playback = there;
            else if (joining[0]) {
              playback = joining[0];
              if (!usable(output))
                throw new ControllerError(
                  `${nameOf(target)} doesn't let others play this there.`,
                  403
                );
              if (source.intent !== "live" && !controls(playback, deviceId))
                throw new ControllerError(
                  `${liveTitle(source)} is private on ${playback.outputs.map((one) => nameOf(one.deviceId)).join(", ")}. ${nameOf(target)} can join once others may play there.`,
                  403
                );
              await setOutput(
                playback,
                target,
                { picture: output.picture, sound: output.sound },
                authorizePlayback(
                  playback,
                  authorize,
                  deviceId,
                  source.intent === "live"
                ),
                deviceId
              );
            } else if (playNow && target === publisher && waiting) {
              playback = waiting;
              authorizePlayback(playback, authorize, deviceId)();
              choose(playback, source.deviceId);
            } else if (playNow) {
              fresh = true;
              requireReplacement(target, deviceId);
              const mix = memberOf(target),
                outputs = (
                  action.deviceId ? [output] : mix ? mixOf(mix) : [output]
                ).filter((one) => one.deviceId !== publisher);
              if (outputs.length && !outputs.some(usable))
                throw new Error(
                  `${nameOf(target)} doesn't let others play this there.`
                );
              if (
                outputs.length &&
                !outputs.some((one) => usable(one) && newest(one.deviceId))
              )
                throw new Error(`${nameOf(target)} is offline.`);
              resumes =
                !!action.deviceId &&
                source.intent === "live" &&
                !!mix &&
                intentOf(mix) === "live";
              playback = resumes
                ? createPlayback()
                : own(
                    playingOn(
                      playedBy,
                      action.deviceId ? [{ deviceId: action.deviceId }] : []
                    ),
                    source
                  );
              if (resumes) playback.createdFor = playedBy;
            } else {
              fresh = true;
              playback = mediaPlayback(playedBy, false);
            }
            const select = (shown: Playback) => {
              remoteControllers.delete(deviceId);
              look(deviceId, shown);
            };
            if (
              there &&
              live.relayed(source.id, target) &&
              bufferFailed(there)
            ) {
              there.bufferFailure = undefined;
              there.session.reload();
            }
            if (!fresh && playNow) {
              select(playback);
              broadcast([deviceId]);
            }
            if (fresh) {
              const entering = playback;
              if (playNow)
                entering.entered = () => {
                  if (resumes) entering.state = entering.session.state;
                  if (action.deviceId) assign(entering, [output], source);
                  else transition(entering, source);
                  select(entering);
                  if (resumes) reconcile(entering);
                };
              try {
                await entering.session.command(
                  {
                    type: "enqueue",
                    entry: {
                      id: SecureRandom.uuidV4Unsafe(),
                      title: source.name,
                      source: `live:${source.id}`,
                      endless: true,
                      liveSourceId: source.id,
                    },
                    playNow,
                    ...(action.placement
                      ? { placement: action.placement }
                      : {}),
                  },
                  () => {
                    authorize();
                    if (live.source(source.id) !== source)
                      throw new Error("That isn't shared anymore.");
                    if (source.intent !== "live")
                      requirePlayback(entering, deviceId);
                  },
                  playedBy
                );
              } finally {
                entering.entered = undefined;
              }
            }
            if (fresh && playNow) reconcile(playback);
          } else if (action.type === "sharing") {
            if (socket.data.deviceId) {
              shared.set(socket.data.deviceId, {
                audio: action.sharing.audio,
                video: action.sharing.video,
              });
              applyConsent();
            }
          } else if (action.type === "screenQuality") {
            socket.data.quality = action.quality;
            broadcast();
          } else if (action.type === "selectPlayback") {
            const picked = playbacks.get(action.playbackId);
            if (picked) requirePlayback(picked, deviceId);
            if (!picked || !isRunning(picked))
              throw new Error("That isn't playing anymore.");
            remoteControllers.delete(deviceId);
            look(deviceId, picked);
            broadcast();
          } else if (action.type === "playsOn") {
            authorize();
            if (action.deviceId) {
              requireControl(action.deviceId, deviceId);
              if (!newest(action.deviceId))
                throw new Error(`${nameOf(action.deviceId)} is offline.`);
            }
            savePlaysOn(deviceId, action.deviceId);
            broadcast();
          } else if (action.type === "control") {
            if (action.deviceId === null) releaseRemote(socket);
            else {
              requireControl(action.deviceId, deviceId);
              if (!tvSocket(action.deviceId))
                throw new Error(
                  "The TV isn't connected. Try again when it's back."
                );
              const windows =
                remoteControllers.get(deviceId) ??
                new Map<Socket<SocketData>, string>();
              windows.delete(socket);
              windows.set(socket, action.deviceId);
              remoteControllers.set(deviceId, windows);
            }
            broadcast();
          } else if (action.type === "navigate" || action.type === "text") {
            const target = action.deviceId ?? selected(deviceId);
            requireControl(target, deviceId);
            if (action.deviceId && selected(deviceId) !== target)
              throw new Error(
                "Remote moved to another TV. Choose this one again."
              );
            const tv = tvSocket(target);
            if (!tv)
              throw new Error(
                "The TV isn't connected. Try again when it's back."
              );
            if (action.type === "navigate")
              send(
                tv,
                JSON.stringify({
                  type: "navigation",
                  key: action.key,
                } satisfies ServerMessage)
              );
            else
              await remote.text(
                tv,
                action.token,
                action.text,
                action.submit === true
              );
          } else if (action.type === "compressor") {
            const target = lookedAt(deviceId);
            if (
              !target ||
              stateOf(target).player.playbackId !== action.playbackId
            )
              throw new Error("This isn't playing anymore.");
            const permitted = authorizePlayback(target, authorize, deviceId);
            permitted();
            if (sourceOf(target))
              throw new Error(
                "Compressor doesn't work with what a device shares."
              );
            const previous = target.compressor,
              settings = { ...previous, ...action.settings },
              renderer = target.renderer;
            const direct = !target.synced && mpvPlayback !== target;
            const media =
              settings.enabled &&
              direct &&
              renderer &&
              needsReadable(renderer, action.playbackId)
                ? await compressionMedia(target, renderer, action.playbackId)
                : undefined;
            permitted();
            if (
              lookedAt(deviceId) !== target ||
              stateOf(target).player.playbackId !== action.playbackId ||
              target.compressor !== previous ||
              renderer !== target.renderer ||
              direct !== (!target.synced && mpvPlayback !== target)
            )
              throw new Error("What plays changed meanwhile. Try again.");
            store.playback(target.id).saveCompressor(settings);
            target.compressor = settings;
            if (target.loaded) target.loaded.compressor = settings;
            if (
              media ||
              (!settings.enabled && stateOf(target).player.status === "error")
            )
              target.session.reload(media, !settings.enabled);
            else if (target.media?.live && target.synced && !grouped(target))
              reconcile(target, false);
            else
              sendPlayer(target, {
                type: "compressor",
                playbackId: action.playbackId,
                settings,
              });
            broadcast();
          } else if (action.type === "fx") {
            const target = lookedAt(deviceId);
            if (
              !target ||
              stateOf(target).player.playbackId !== action.playbackId
            )
              throw new Error("This isn't playing anymore.");
            const permitted = authorizePlayback(target, authorize, deviceId);
            permitted();
            if (sourceOf(target))
              throw new Error("FX doesn't work with what a device shares.");
            if (grouped(target) || mpvPlayback === target)
              throw new Error("FX works only while one device plays alone.");
            const edit = (target.fxEdits = (target.fxEdits ?? 0) + 1),
              { settings } = action,
              renderer = target.renderer;
            const media =
              fxActive(settings) &&
              renderer &&
              needsReadable(renderer, action.playbackId)
                ? await compressionMedia(target, renderer, action.playbackId)
                : undefined;
            permitted();
            if (
              lookedAt(deviceId) !== target ||
              stateOf(target).player.playbackId !== action.playbackId ||
              renderer !== target.renderer ||
              grouped(target) ||
              mpvPlayback === target
            )
              throw new Error("What plays changed meanwhile. Try again.");
            if (target.fxEdits === edit) {
              store.playback(target.id).saveFx(settings);
              target.fx = settings;
              if (target.loaded) target.loaded.fx = settings;
              if (media) target.session.reload(media);
              else if (target.synced) reconcile(target);
              else
                sendPlayer(target, {
                  type: "fx",
                  playbackId: action.playbackId,
                  settings,
                });
              broadcast();
            }
          } else if (action.type === "tone") {
            if (lockedByLive(deviceId, action.deviceId))
              throw new ControllerError(LIVE_AUDIENCE_ONLY, 403);
            const { bass, treble } = action;
            await setTone(
              action.deviceId,
              { bass, treble },
              authorize,
              deviceId
            );
          } else if (action.type === "inSync") {
            const target = addressed(action.playbackId, deviceId);
            authorizePlayback(target, authorize, deviceId)();
            requireAction(target, action, deviceId);
            store.playback(target.id).saveInSync(action.inSync);
            target.inSync = action.inSync;
            reconcile(target);
            broadcast();
          } else if (action.type === "arrange") {
            const target = addressed(action.playbackId, deviceId);
            const permitted = authorizePlayback(target, authorize, deviceId);
            permitted();
            requireAction(target, action, deviceId);
            await arrange(target, action.outputs, permitted, deviceId);
          } else if (
            action.type === "solo" ||
            action.type === "allSpeakers" ||
            action.type === "output"
          ) {
            const target = addressed(
              action.type === "allSpeakers" ? undefined : action.playbackId,
              deviceId
            );
            const permitted = authorizePlayback(
              target,
              authorize,
              deviceId,
              action.type === "output"
            );
            permitted();
            requireAction(target, action, deviceId);
            if (
              action.type === "output" &&
              lockedByLive(deviceId, action.deviceId, target)
            )
              throw new ControllerError(LIVE_AUDIENCE_ONLY, 403);
            if (action.type === "solo") {
              requireControl(action.deviceId, deviceId);
              const mayPlay = outputFor(action.deviceId, deviceId);
              const output = {
                ...mayPlay,
                picture:
                  mayPlay.picture &&
                  (!target.outputs.length ||
                    target.outputs.some((one) => one.picture)),
              };
              if (!output.picture && !output.sound)
                throw new ControllerError(
                  `${nameOf(action.deviceId)} doesn't let others use its speakers.`,
                  403
                );
              const exclusive = () => {
                permitted();
                const kept = target.outputs.filter(
                  (item) =>
                    item.deviceId !== action.deviceId && !allows(item, deviceId)
                );
                if (kept.length)
                  throw new ControllerError(
                    `Can't move it here while ${kept.map((item) => nameOf(item.deviceId)).join(", ")} plays it privately.`,
                    403
                  );
                if (
                  target.held &&
                  target.held.deviceId !== action.deviceId &&
                  !allows(target.held, deviceId)
                )
                  throw new ControllerError(
                    `Can't move it here while ${nameOf(target.held.deviceId)} keeps it privately.`,
                    403
                  );
              };
              exclusive();
              const left = target.outputs
                .map((item) => item.deviceId)
                .filter((id) => id !== action.deviceId);
              if (target.outputs.length && !left.length) {
                if (output.sound && !target.outputs[0]!.sound)
                  await setOutput(
                    target,
                    action.deviceId,
                    { sound: true },
                    exclusive,
                    deviceId
                  );
              } else await sendTo(target, output, exclusive, deviceId);
              target.held = undefined;
              if (!sourceOf(target)) savePlaysOn(deviceId, action.deviceId);
              broadcast();
            } else if (action.type === "allSpeakers") {
              setTrim(target, action.level, deviceId);
            } else {
              if (
                (action.picture || action.level) &&
                !target.outputs.some(
                  (output) => output.deviceId === action.deviceId
                )
              )
                requireReplacement(action.deviceId, deviceId);
              if (action.picture !== undefined)
                requireOutput(
                  { deviceId: action.deviceId, picture: true, sound: false },
                  deviceId
                );
              if (action.picture || action.level)
                requireReceiver(target, action.deviceId);
              if (action.delay !== undefined)
                requireOutputDelay(target, action.deviceId);
              if (action.level)
                await setSound(
                  action.deviceId,
                  { volume: action.level },
                  permitted,
                  deviceId
                );
              await setOutput(
                target,
                action.deviceId,
                {
                  picture: action.picture,
                  sound:
                    action.level === undefined ? undefined : action.level > 0,
                  delay: action.delay,
                },
                permitted,
                deviceId
              );
              if (action.level) unsilence(target, deviceId);
            }
          } else if (action.type === "volume" || action.type === "mute") {
            const remoteVolume =
              action.deviceId &&
              remoteControllers.has(deviceId) &&
              selected(deviceId) === action.deviceId
                ? action.deviceId
                : undefined;
            const permitted = () => {
              authorize();
              if (remoteVolume) {
                if (
                  !remoteControllers.has(deviceId) ||
                  selected(deviceId) !== remoteVolume ||
                  action.deviceId !== remoteVolume
                )
                  throw new Error(
                    "Remote moved to another TV. Choose this one again."
                  );
                requireControl(remoteVolume, deviceId);
                if (!tvSocket(remoteVolume))
                  throw new Error(
                    "The TV isn't connected. Try again when it's back."
                  );
              }
              if (
                action.deviceId &&
                lockedByLive(deviceId, action.deviceId) &&
                remoteVolume !== action.deviceId
              )
                throw new ControllerError(LIVE_AUDIENCE_ONLY, 403);
            };
            permitted();
            const target = lookedAt(deviceId),
              targets = action.deviceId
                ? [action.deviceId]
                : controlled(target, deviceId).filter(
                    (id) => !lockedByLive(deviceId, id)
                  );
            if (target) requireAction(target, action, deviceId);
            const inSound = (id: string) =>
              !!target?.outputs.some(
                (output) => output.deviceId === id && output.sound
              );
            if (action.type === "volume" && !action.deviceId) {
              const trimmed =
                !!target &&
                targets.some((id) => inSound(id) && trimOf(target, id) !== 100);
              if (trimmed) authorizePlayback(target!, authorize, deviceId)();
              const movedBy = action.moving && !trimmed ? socket : undefined;
              await setVolume(
                targets,
                action.volume,
                permitted,
                deviceId,
                movedBy,
                target
              );
              if (trimmed) setTrim(target!, 100, deviceId);
            } else if (action.type === "volume") {
              const movedBy = action.moving && socket;
              await setVolume(
                targets,
                action.volume,
                permitted,
                deviceId,
                movedBy
              );
              if (action.volume > 0 && targets.some(inSound))
                unsilence(target, deviceId);
            } else {
              const unmuted = action.muted
                ? []
                : targets.filter((id) => soundOf(id).muted);
              for (const id of targets)
                // oxlint-disable-next-line no-await-in-loop -- sets one device after another, and none after one that was refused
                await setSound(
                  id,
                  { muted: action.muted },
                  permitted,
                  deviceId
                );
              if (unmuted.some(inSound)) unsilence(target, deviceId);
            }
          } else {
            if (
              remoteTarget &&
              action.type !== "enqueue" &&
              !servedBy(remoteTarget)
            )
              throw new Error("Nothing plays on the TV now.");
            playback =
              "playbackId" in action && action.playbackId
                ? playing(action.playbackId)
                : "entryId" in action
                  ? holding(action.entryId, action.type === "play")
                  : undefined;
            if (!playback && "playbackId" in action && action.playbackId)
              throw new Error("This isn't playing anymore.");
            if (action.type === "undoStop") {
              playback = all().find(
                (item) => item.session.stoppedId === action.stoppedId
              );
              if (
                !playback ||
                (!mixOf(playback).length && lookedAt(deviceId) !== playback)
              )
                throw new Error(TOO_LATE);
            }
            if (action.type === "restoreRemoved")
              playback = all().find((item) =>
                item.session.canRestore(action.token)
              );
            if (action.type === "unqueue") {
              const taken = new Set(action.entryIds);
              playback = all().find((item) =>
                stateOf(item).queue.some((entry) => taken.has(entry.id))
              );
            }
            playback ??=
              action.type === "enqueue"
                ? mediaPlayback(playedBy, !!action.playNow)
                : action.type === "preferences"
                  ? (lookedAt(deviceId) ?? createPlayback())
                  : viewed(playedBy);
            const permitted = authorizePlayback(
              playback,
              () => {
                authorize();
                if (!remoteTarget) return;
                if (selected(deviceId) !== remoteTarget)
                  throw new Error(
                    "Remote moved to another TV. Choose this one again."
                  );
                requireControl(remoteTarget, deviceId);
                if (!tvSocket(remoteTarget))
                  throw new Error(
                    "The TV isn't connected. Try again when it's back."
                  );
                if (servedBy(remoteTarget) !== playback)
                  throw new Error("What plays on the TV changed. Try again.");
              },
              deviceId
            );
            permitted();
            requireAction(playback, action, deviceId);
            if (
              action.type === "play" ||
              (action.type === "undoStop" && !mixOf(playback).length)
            )
              present(playback, playedBy);
            if (action.type === "clearUpNext") {
              const state = stateOf(playback);
              for (const entry of state.queue.slice(
                queueCursorIndex(state) + 1
              ))
                inspections.get(entry.id)?.abort();
            }
            if (action.type === "unqueue")
              for (const id of action.entryIds) inspections.get(id)?.abort();
            if (action.type === "remove") {
              inspections.get(action.entryId)?.abort();
              removed = stateOf(playback).queue.find(
                (entry) => entry.id === action.entryId
              )?.title;
            }
            const wasEmpty =
              action.type === "restoreRemoved" &&
              !stateOf(playback).queue.length;
            const inView = lookedAt(deviceId) === playback;
            if (action.type === "holdSpeed") {
              if (socket.data.speedHold?.playbackId !== action.playbackId) {
                const previous = socket.data.speedHold;
                delete socket.data.speedHold;
                previous?.release();
                socket.data.speedHold = playback.session.holdSpeed(
                  action.playbackId
                );
              }
            } else if (
              action.type === "pause" &&
              !action.paused &&
              !playback.outputs.length &&
              !playback.moving &&
              !sourceOf(playback)
            )
              await resume(playback, permitted, deviceId);
            else {
              await playback.session.command(action, permitted, playedBy);
              if (action.type === "pause" && !action.paused)
                await playback.resuming;
            }
            if (
              action.type === "stop" ||
              ((action.type === "remove" || action.type === "clearUpNext") &&
                !stateOf(playback).queue.length)
            ) {
              if (action.type !== "stop")
                result = { ...result, removal: stateOf(playback).queueRemoval };
              if (
                inView &&
                !views.has(deviceId) &&
                !remoteControllers.has(deviceId)
              ) {
                views.set(deviceId, { had: playback.id });
                broadcast();
              }
            }
            if (wasEmpty || action.type === "undoStop") {
              if (!remoteControllers.has(deviceId)) look(deviceId, playback);
              broadcast();
            }
            if (
              action.type === "preferences" ||
              action.type === "savePlaybackDefault" ||
              action.type === "audioDelay"
            )
              setViewing(common.activeProfile);
          }
          if (playedBy && playback && playbacks.has(playback.id)) {
            const titleOf = (entryId: string) =>
              stateOf(playback!).queue.find((entry) => entry.id === entryId)
                ?.title;
            const added =
              "playNow" in action && action.playNow ? "played" : "queued";
            const label =
              action.type === "pause"
                ? action.paused
                  ? "paused"
                  : "resumed"
                : action.type === "stop"
                  ? "stopped playback"
                  : action.type === "remove"
                    ? `removed ${removed || "an item"}`
                    : action.type === "clearUpNext"
                      ? "cleared Up next"
                      : action.type === "enqueue"
                        ? `${added} ${action.entry.title}`
                        : action.type === "enqueueProvider" ||
                            action.type === "enqueueWeb"
                          ? `${added} ${action.title || "media"}`
                          : action.type === "enqueueRadio"
                            ? `${added} ${titleOf(action.entryId) || "media"}`
                            : action.type === "play"
                              ? `played ${titleOf(action.entryId) || "media"}`
                              : null;
            if (label)
              playback.session.notice(playedBy, `${playedBy.name} ${label}`);
          }
        } catch (error) {
          result = {
            ...result,
            ok: false,
            error:
              error instanceof Error
                ? error.message
                : "Couch couldn't do that. Try again.",
          };
        } finally {
          const { action } = command;
          if (
            action.type === "output" ||
            (action.type === "volume" && !action.moving)
          )
            endMoving(socket, action.deviceId);
          for (const playback of all())
            if (playedBy && playback.createdFor === playedBy) {
              delete playback.createdFor;
              settle(playback);
            }
        }
        send(socket, JSON.stringify(result));
      },
    },
  };
  const server = await serve({ ...serveOptions, tls: await tls() });

  const port = server.port;
  const origin = urlFor(
    hostname === "0.0.0.0" || hostname === "::" ? "127.0.0.1" : hostname,
    port
  );
  const local = [origin, urlFor("localhost", port)];
  const secureAdvertised = advertised.map((url) => secureOrigin(url, port));
  const allowedHosts = new Set(
    options.managedLan
      ? local.map((url) => new URL(url).host)
      : [...addresses]
          .map((address) => new URL(urlFor(address, port)).host)
          .concat(secureAdvertised.map((url) => new URL(url).host))
  );
  const allowedOrigins = new Set(
    options.managedLan
      ? local
      : [...addresses]
          .map((address) => new URL(urlFor(address, port)).origin)
          .concat(secureAdvertised)
  );
  const urls: string[] = secureAdvertised.length
    ? [...new Set(secureAdvertised)]
    : hostname === "0.0.0.0" || hostname === "::"
      ? [...lanAddresses]
          .filter((address) => hostname === "::" || !address.includes(":"))
          .map((address) => urlFor(address, port))
      : [origin];
  if (urls.length === 0) urls.push(origin);
  const connectionUrls: string[] = [
    ...new Set([
      ...urls,
      ...(hostname === "0.0.0.0" || hostname === "::"
        ? [...lanAddresses]
            .filter((address) => hostname === "::" || !address.includes(":"))
            .map((address) => urlFor(address, port))
        : [origin]),
    ]),
  ];
  const retainedOrigins = new Set<string>();
  const withHttp = (origins: string[]) =>
    allowLanHttp
      ? [...origins, ...origins.map((url) => httpOrigin(url, port))]
      : origins;

  let lanUrls: string[] = [];
  const publishLanUrls = (next = lanUrls) => {
    lanUrls = next;
    const current = store.originDomain() || suggestedDomain;
    const currentAlias = current
      ? secureOrigin(
          originDomainUrl(current, port, !current.startsWith("http://")),
          port
        )
      : "";
    const published = withHttp(
      next.filter(
        (url) =>
          !retainedOrigins.has(url) ||
          url === currentAlias ||
          options.advertisedUrls?.some((value) => {
            try {
              return secureOrigin(value, port) === url;
            } catch {
              return false;
            }
          })
      )
    );
    urls.splice(0, urls.length, ...published);
    connectionUrls.splice(0, connectionUrls.length, ...published);
    allowedHosts.clear();
    allowedOrigins.clear();
    for (const url of [...local, ...withHttp(next)]) {
      allowedHosts.add(new URL(url).host);
      allowedOrigins.add(new URL(url).origin);
    }
    options.onAddresses?.(published);
  };

  if (options.managedLan) {
    lan = createLanListener({
      port,
      enabled: store.remoteControlEnabled(),
      selected: process.env.COUCH_LAN_INTERFACE,
      address: process.env.COUCH_LAN_ADDRESS,
      priorities: lanInterfacePriorities,
      advertised: () => [
        ...(store.originDomain()
          ? [
              originDomainUrl(
                store.originDomain(),
                port,
                !store.originDomain().startsWith("http://")
              ),
            ]
          : []),
        ...retainedOrigins,
        ...(options.advertisedUrls ?? []),
      ],
      suggested: () =>
        store.originDomain() || options.advertisedUrls !== undefined
          ? []
          : suggestedNames.map((name) => `http://${name}:${port}`),
      start: async (network, listenPort) => {
        const listener = await serve({
          ...serveOptions,
          hostname: network.address,
          port: listenPort,
          tls: { ...(await tls()), securePort: port },
        });
        if (listenPort !== port) return listener;
        const stun = await serveLiveStun(network, port).catch(
          (error: unknown) => {
            console.error(
              "Couch: live address discovery is unavailable.",
              error
            );
            return null;
          }
        );
        await localRelay.setNetwork(network);
        listener.setAllowHttp(allowLanHttp);
        return {
          ...listener,
          stun: !!stun,
          stop: async () => {
            await Promise.all([
              listener.stop(),
              stun?.stop(),
              localRelay.setNetwork(null),
            ]);
          },
        };
      },
      changed: (next, error, suggested) => {
        if (next.length && !lanUrls.length) radio.retryNow();
        lanError = error;
        suggestedDomain = suggested
          ? `http://${new URL(suggested).hostname}:${port}`
          : "";
        publishLanUrls(next);
      },
    });
  }

  let closing: Promise<void> | undefined;
  const close = () =>
    (closing ??= (async () => {
      closed = true;
      clearInterval(turns);
      remote.close();
      live.close();
      forwarder.stop();
      const bufferedCleanup = liveStreams.close();
      shutdown.abort();
      for (const controller of inspections.values()) controller.abort();
      let progressError: unknown;
      for (const playback of all())
        try {
          playback.session.close();
        } catch (error) {
          progressError ??= error;
        }
      sound?.close();
      soundRouting?.close();
      mpv.close();
      for (const playback of all()) playback.synced?.close();
      const audioCleanup = sendspin.close();
      appearance.close();
      guide.close();
      metadata.close();
      providers.close();
      subtitles.close();
      playlists.close();
      forLater.close();
      saved.close();
      hidden.close();
      home.close();
      whatsNew.close();
      radioProgramme?.close();
      songIdentification.close();
      radio.close();
      const results = await Promise.allSettled([
        bufferedCleanup,
        audioCleanup,
        lan?.close(),
        localRelay.close(),
        airplay.close(),
        passThrough.close(),
        repacks.close(),
        server.stop(),
      ]);
      store.close();
      // oxlint-disable-next-line typescript/only-throw-error -- passes on what was caught, as it was
      if (progressError) throw progressError;
      const failed = results.find((result) => result.status === "rejected");
      if (failed?.status === "rejected") throw failed.reason;
    })());

  const renamed = () => {
    store.installationRenamed();
    invalidate("devices");
  };
  return { server, pairingCode, urls, origin, close, renamed };
}
