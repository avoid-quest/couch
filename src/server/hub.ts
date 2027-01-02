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
import { isUpdateState } from "../shared/updates";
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
import { logFailure, logLine } from "./log";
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
  const host = match?.[1]?.toLowerCase();
  const matchPort = match?.[2];
  if (
    !host ||
    !validOriginDomain(host) ||
    (matchPort && ![80, port].includes(Number(matchPort)))
  )
    throw new ControllerError(
      "Enter an HTTP hostname, optionally with Couch's port, without a path."
    );
  const url = new URL(
    `http://${host}${matchPort ? `:${matchPort}` : legacy ? `:${port}` : ""}`
  );
  if (url.hostname !== host)
    throw new ControllerError("Enter a DNS hostname for this computer.");
  return url.origin;
};
const urlFor = (address: string, port: number) =>
  `${address === "localhost" || loopbackPeer(address) ? "http" : "https"}://${address.includes(":") ? `[${address}]` : address}:${port}`;
const coversOutput = (
  available: { picture: boolean; sound: boolean } | undefined,
  wanted: { picture: boolean; sound: boolean }
) =>
  (!wanted.picture || available?.picture !== false) &&
  (!wanted.sound || available?.sound !== false);
const liveRendition = (picture: boolean, hasSound: boolean): LiveRendition =>
  picture ? (hasSound ? "av" : "video") : "audio";
const parseLiveRendition = (value: string): LiveRendition | undefined =>
  value === "av" || value === "audio" || value === "video" ? value : undefined;
const playerCommand = (command: PlaybackCommand) =>
  JSON.stringify({ type: "player", command } satisfies ServerMessage);
const active = (status: string) =>
  ["loading", "playing", "paused"].includes(status);
const webAudioLoad = (
  load: Extract<PlaybackCommand, { type: "load" }> | undefined
) => !!load?.compressor?.enabled || fxActive(load?.fx) || !!load?.tone;
const splitOf = (on: PlayOutput[]) =>
  new Set(
    on
      .filter(
        ({ picture, sound: hasSound }) =>
          picture === false || hasSound === false
      )
      .map((output) => output.deviceId)
  );
const isMusic = (entry: QueueEntry, { audioOnly }: MediaSource) => {
  const url = entry.source.replace(/^web:/u, "");
  return (
    audioOnly ||
    ["youtube", "spotify"].includes(providerForUrl(url) ?? "") ||
    audioExtensions.has(
      new URL(url).pathname.split(".").at(-1)?.toLowerCase() ?? ""
    )
  );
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
const apiPreflight = (request: Request, pathname: string) =>
  cors(
    request,
    new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Methods": "GET, POST, DELETE",
        "Access-Control-Allow-Headers": "Authorization, Content-Type",
        "Access-Control-Max-Age": "600",
        ...(pathname === "/api/audio/session"
          ? { "Access-Control-Allow-Credentials": "true" }
          : {}),
      },
    })
  );
const audioSendspinToken = (request: Request, pathname: string) =>
  /^\/api\/audio\/(?<token>[^/]+)\/sendspin$/u.exec(pathname)?.[1] ??
  (pathname === "/sendspin"
    ? /(?:^|;\s*)couch_audio=(?<token>[^;]*)/u.exec(
        request.headers.get("cookie") ?? ""
      )?.[1]
    : undefined);
const buildNextOutput = (
  current: Output | undefined,
  deviceId: string,
  change: { picture?: boolean; sound?: boolean },
  actor: string
): Output => ({
  deviceId,
  picture: change.picture ?? current?.picture ?? false,
  sound: change.sound ?? current?.sound ?? false,
  local: current?.local || deviceId === actor,
});
const playbackPlaysKind = (
  source: LiveSource | undefined
): PlaybackSummary["plays"] => {
  if (!source) return "media";
  if (source.kind === "airplay") return "airplay";
  return source.video ? "screen" : "sound";
};
const playbackMediaFlags = (
  sourceId: string | undefined,
  source: LiveSource | undefined,
  loaded: Extract<PlaybackCommand, { type: "load" }> | undefined,
  audioOnly: boolean | undefined
) => {
  if (sourceId) return { liveSourceId: sourceId, audioOnly: !source?.video };
  if (loaded && (loaded.radio || audioOnly)) return { audioOnly: true };
  return {};
};
const playbackSummaryTitle = (
  source: LiveSource | undefined,
  current: QueueEntry | undefined,
  shown: QueueEntry | undefined
) =>
  source && (current || source.intent === "live")
    ? liveTitle(source)
    : (shown?.title ?? null);
const getSocketCouchMessage = (
  forEveryone: {
    playbacks: PlaybackSummary[];
  } & Record<string, unknown>,
  privateIds: Set<string>,
  ownShares: Set<string>,
  couchView: string,
  couchViews: Map<string, string>
) => {
  let couchMessage = couchViews.get(couchView);
  if (!couchMessage) {
    const summaries = forEveryone.playbacks.map((summary): PlaybackSummary =>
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
    couchMessage = JSON.stringify({
      type: "couch",
      couch: { ...forEveryone, playbacks: summaries },
    });
    couchViews.set(couchView, couchMessage);
  }
  return couchMessage;
};
const buildPendingMedia = (
  playbackId: string,
  media: MediaSource,
  core: { source: string; audioSource?: string },
  coreHeaders: Record<string, string> | undefined,
  isLiveMedia: boolean,
  entry: QueueEntry | undefined
) => ({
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
});
const initHubConfig = async (options: HubOptions) => {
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
  const advertised = parseAdvertisedOrigins(options);
  const hostname = options.managedLan
    ? "127.0.0.1"
    : (options.hostname ?? "0.0.0.0");
  const systemAudio = !!options.native && process.platform === "linux";
  const tvAppliance =
    (process.env.COUCH_TV_APPLIANCE ?? process.env.COUCH_TV_PRESENTATION) ===
    "1";
  return { suggestedNames, advertised, hostname, systemAudio, tvAppliance };
};
const isJsonObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;
const parseUpdateReply = (
  message: string
): { requestId: string; state?: UpdateState; error?: string } | undefined => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(message);
  } catch {
    return undefined;
  }
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    !("type" in parsed) ||
    parsed.type !== "updates" ||
    !("requestId" in parsed) ||
    typeof parsed.requestId !== "string"
  )
    return undefined;
  const state =
    "state" in parsed && isUpdateState(parsed.state) ? parsed.state : undefined;
  const error =
    "error" in parsed && typeof parsed.error === "string"
      ? parsed.error
      : undefined;
  return { requestId: parsed.requestId, state, error };
};
const parseAdvertisedOrigins = (options: HubOptions) =>
  options.managedLan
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
const collectNetworkAddresses = () => {
  const addresses = new Set(["localhost", "127.0.0.1", "::1"]);
  const lanAddresses = new Set<string>();
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.address.includes("%")) continue;
      addresses.add(entry.address);
      if (!entry.internal) lanAddresses.add(entry.address);
    }
  }
  return { addresses, lanAddresses };
};
const buildInitialOrigins = (
  hostname: string,
  port: number,
  origin: string,
  managedLan: boolean,
  addresses: Set<string>,
  lanAddresses: Set<string>,
  advertised: string[]
) => {
  const local = [origin, urlFor("localhost", port)];
  const secureAdvertised = advertised.map((url) => secureOrigin(url, port));
  const allowedHosts = new Set(
    managedLan
      ? local.map((url) => new URL(url).host)
      : [...addresses]
          .map((address) => new URL(urlFor(address, port)).host)
          .concat(secureAdvertised.map((url) => new URL(url).host))
  );
  const allowedOrigins = new Set(
    managedLan
      ? local
      : [...addresses]
          .map((address) => new URL(urlFor(address, port)).origin)
          .concat(secureAdvertised)
  );
  const directLanUrls =
    hostname === "0.0.0.0" || hostname === "::"
      ? [...lanAddresses]
          .filter((address) => hostname === "::" || !address.includes(":"))
          .map((address) => urlFor(address, port))
      : [origin];
  const urls = secureAdvertised.length
    ? [...new Set(secureAdvertised)]
    : [...directLanUrls];
  if (urls.length === 0) urls.push(origin);
  const connectionUrls = [...new Set([...urls, ...directLanUrls])];
  return { local, allowedHosts, allowedOrigins, urls, connectionUrls };
};
type ResolvedEntry = Promise<
  MediaSource & { headers?: Record<string, string> }
>;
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
  const { suggestedNames, advertised, hostname, systemAudio, tvAppliance } =
    await initHubConfig(options);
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
  const iceServers = () => {
    const relay = liveRelay();
    return [
      ...(lan?.server?.stun && lan.network
        ? [{ urls: `stun:${lan.network.address}:${port}` }]
        : []),
      ...(relay ? [relay] : []),
    ];
  };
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
  let lan:
    | ReturnType<typeof createLanListener<Listener & { stun?: boolean }>>
    | undefined;
  let lanError: string | null = null;
  let suggestedDomain = "";
  const originSettings = () => ({
    domain: store.originDomain(),
    suggested: suggestedDomain,
  });
  const { addresses, lanAddresses } = collectNetworkAddresses();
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
    const updater = socket ? clientUpdates.get(socket) : undefined;
    if (!updater)
      return Promise.reject(
        new Error("That device is offline. Try again when it's back.")
      );
    return updater.request(action);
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
      logFailure("Couch: StreamingCommunity address check failed.", reason);
  });
  const streamingCommunityOrigin = async (url: string) =>
    providerForUrl(url) === "streamingcommunity"
      ? healStreamingCommunity()
      : undefined;
  const startup = createStartup(() => Promise.resolve(null));
  let soundRouting: ReturnType<typeof createSoundRouting> | undefined;
  const late: {
    sound?: ReturnType<typeof createSound>;
    radioProgramme?: ReturnType<typeof createRadioProgramme>;
  } = {};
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
      media: ResolvedEntry;
    };
    ahead?: {
      key: string;
      until: number;
      media: ResolvedEntry;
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
  const entryResolver: {
    resolve: (
      entry: QueueEntry,
      playbackId: string,
      signal: AbortSignal,
      tab: Socket<SocketData> | null | undefined,
      playback: Playback,
      output?: { picture: boolean; sound: boolean }
    ) => ResolvedEntry;
  } = {
    resolve: () => Promise.reject(new Error("Hub is starting.")),
  };
  const resolveEntry = (
    entry: QueueEntry,
    playbackId: string,
    signal: AbortSignal,
    tab: Socket<SocketData> | null | undefined,
    playback: Playback,
    output?: { picture: boolean; sound: boolean }
  ) => entryResolver.resolve(entry, playbackId, signal, tab, playback, output);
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
      logLine(`live ${sourceId.slice(0, 8)} buffered stream stopped: ${error}`);
      for (const playback of all()) {
        const { player } = stateOf(playback);
        const { playbackId } = player;
        const relayed =
          sourceOf(playback) === sourceId &&
          !playback.synced &&
          playbackId &&
          active(player.status)
            ? playback.outputs.filter((output) =>
                live.relayed(sourceId, output.deviceId)
              )
            : [];
        if (!relayed.length || !playbackId) continue;
        playback.bufferFailure = { playbackId, error };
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
    iceServers: () => {
      const relay = externalRelay();
      return localRelay.state().enabled || !relay ? [] : [relay];
    },
    signal: (peerId, signal) => live.forwarded(peerId, signal),
    failed: (peerId, error) =>
      liveFailed(live.unreachable(undefined, peerId), error),
  });
  const live = createLiveInputs<Socket<SocketData>>({
    deviceOf,
    nameOf,
    forwarder,
    reroute: (sourceId) => {
      logLine(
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
    log: (line) => logLine(line),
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
          logLine(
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
      ? (soundRouting?.prepare() ?? "")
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
          () => undefined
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
      if (command.type === "load")
        void loadReadable(playback).catch(() => undefined);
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
    ...(intent.speed !== undefined && command.preferences
      ? { preferences: { ...command.preferences, speed: intent.speed } }
      : {}),
  });
  const sendNextCommand = (
    playback: Playback,
    command: Extract<PlaybackCommand, { type: "next" }>
  ) => {
    const { compressor, fx } = playback,
      load = { ...command.load, compressor, fx, tone: toneIn(playback) };
    if (playback.synced) {
      const nextMedia = playback.ahead?.next?.pending.media;
      playback.synced.send({
        type: "next",
        load: {
          ...load,
          ...nextMedia,
          captureIntent: "relaxed",
        },
      });
      showNext(playback, load);
    } else if (playback.renderer && mpvPlayback !== playback) {
      const firstOutput = playback.outputs[0];
      if (!firstOutput) return;
      const { picture, sound: hasSound } = firstOutput;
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
  };
  const updateGroupPreparation = (
    playback: Playback,
    command: Exclude<PlaybackCommand, { type: "next" }>
  ) => {
    const preparing = playback.groupPreparation;
    if (command.type === "load" || command.type === "stop") {
      const updated =
        command.type === "load" &&
        preparing?.loaded.playbackId === command.playbackId
          ? transportLoad(command, preparing.transport)
          : command;
      playback.groupPreparation = undefined;
      return updated;
    }
    if (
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
    return command;
  };
  const applyLoadLifecycle = (
    playback: Playback,
    command: Exclude<PlaybackCommand, { type: "next" }>,
    sourceId: string | undefined
  ) => {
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
      playback.loaded = undefined;
    }
    if (
      command.type === "stop" ||
      (command.type === "load" && (!sourceId || grouped(playback)))
    )
      live.closePlayback(playback.id);
  };
  const validateLiveSourceLoad = (
    playback: Playback,
    command: Extract<PlaybackCommand, { type: "load" }>,
    sourceId: string | undefined
  ) => {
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
      return false;
    }
    transition(playback, source);
    if (!source) playback.choosing = undefined;
    if (source && !playback.outputs.length) {
      playback.loaded = command;
      choose(playback, source.deviceId);
      return false;
    }
    return true;
  };
  const applyHostMpvAndValidateOutputs = (
    playback: Playback,
    initial: Extract<PlaybackCommand, { type: "load" }>
  ) => {
    let command = initial;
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
    return command;
  };
  const validateAndPrepareLoad = (
    playback: Playback,
    initialLoad: Extract<PlaybackCommand, { type: "load" }>,
    sourceId: string | undefined
  ): Extract<PlaybackCommand, { type: "load" }> | null => {
    const initial: Extract<PlaybackCommand, { type: "load" }> = {
      ...initialLoad,
      compressor: sourceId ? undefined : playback.compressor,
      fx: sourceId ? undefined : playback.fx,
      tone: toneIn(playback),
    };
    if (!validateLiveSourceLoad(playback, initial, sourceId)) return null;
    const command = applyHostMpvAndValidateOutputs(playback, initial);
    playback.loaded = command;
    for (const [tab, screen] of playback.screens)
      if (screen.error) playback.screens.delete(tab);
    return command;
  };
  const syncLoadDeliveryMode = (
    playback: Playback,
    command: Extract<PlaybackCommand, { type: "load" }>
  ) => {
    if (!!command.mpv !== (mpvPlayback === playback)) {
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
    if (grouped(playback) !== !!playback.synced) {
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
  };
  const sendToSyncedGroup = (
    playback: Playback,
    synced: NonNullable<Playback["synced"]>,
    command: Exclude<PlaybackCommand, { type: "next" }>
  ) => {
    relieve(playback);
    synced.send(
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
  };
  const sendPlayer = (playback: Playback, initialCommand: PlaybackCommand) => {
    if (initialCommand.type === "next") {
      sendNextCommand(playback, initialCommand);
      return;
    }
    forgetNext(playback);
    playback.place = undefined;
    if (initialCommand.type === "load") playback.asked = undefined;
    playback.leaving?.end();
    let command = updateGroupPreparation(playback, initialCommand);
    const sourceId = sourceOf(playback);
    applyLoadLifecycle(playback, command, sourceId);
    if (command.type === "load") {
      const prepared = validateAndPrepareLoad(playback, command, sourceId);
      if (!prepared) return;
      command = prepared;
      syncLoadDeliveryMode(playback, command);
    }
    if (playback.synced) {
      sendToSyncedGroup(playback, playback.synced, command);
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
    initialOutputs: Output[],
    source = live.source(sourceOf(playback) ?? "")
  ) => {
    playback.generation = (playback.generation ?? 0) + 1;
    let outputs = initialOutputs;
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
    const held = playback.held;
    if (!held) return;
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
  const loadScreenTab = (
    playback: Playback,
    entry: QueueEntry,
    loaded: NonNullable<Playback["loaded"]>,
    tab: Socket<SocketData>
  ) => {
    const previous = playback.screens.get(tab),
      generation = playback.generation,
      group = playback.synced;
    if (previous?.playbackId === loaded.playbackId && !previous.error) {
      previous.generation = generation;
      return;
    }
    if (
      previous?.playbackId === loaded.playbackId &&
      previous.generation === generation
    )
      return;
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
      (reason: unknown) => {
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
          !(reason instanceof UnavailableError) &&
            !(reason instanceof Error && reported.has(reason))
        );
        broadcast();
      }
    );
  };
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
    for (const tab of wanted) loadScreenTab(playback, entry, loaded, tab);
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
    const next = playback.ahead?.next,
      entry = playback.session.upNext;
    if (!next || !entry || next.pending.media?.audioOnly) return;
    for (const tab of playback.screens.keys())
      screenLoad(playback, entry, loaded, tab).then(
        (load) => {
          if (playback.ahead?.next !== next || load.mpv) return;
          nextLoads.set(tab, load);
          send(tab, playerCommand({ type: "next", load }));
        },
        () => undefined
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
  ) => {
    const { prepared } = await directMedia(playback, tab, playbackId, true);
    return prepared;
  };
  const loadReadable = async (playback: Playback) => {
    const tab = playback.renderer,
      { playbackId } = stateOf(playback).player,
      load = tab && browserLoads.get(tab);
    if (!tab?.data.origin || !playbackId || load?.playbackId !== playbackId)
      return false;
    const isLoaded = () => {
      const now = browserLoads.get(tab);
      return (
        now?.source === load.source && now.audioSource === load.audioSource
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
      needsReadable(tab, playbackId);
    if (!isNeeded()) return false;
    const media = await compressionMedia(playback, tab, playbackId);
    if (media.source === load.source && media.audioSource === load.audioSource)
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
    logLine(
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
        .catch(() => undefined);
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
    logLine(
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
  const loadCanContinue = (
    playback: Playback,
    tab: Socket<SocketData>,
    load: Extract<PlaybackCommand, { type: "load" }>,
    player: PlayerState
  ) =>
    sendspin.started(deviceOf(tab)) &&
    webAudioLoad(load) === webAudio(playback) &&
    (!webAudio(playback) || !needsReadable(tab, load.playbackId)) &&
    (load.preferences?.speed ?? 1) === (player.speed ?? 1);
  const canGoOn = (playback: Playback, tab: Socket<SocketData>) => {
    const { player } = stateOf(playback),
      load = browserLoads.get(tab),
      screen = playback.screens.get(tab);
    if (
      playback.carrying ||
      playback.session.pendingTransport ||
      player.status !== "playing" ||
      player.buffering
    )
      return false;
    if (
      !screen?.playing ||
      screen.error ||
      screen.playbackId !== player.playbackId ||
      load?.playbackId !== player.playbackId ||
      load.follow ||
      !load.output?.sound
    )
      return false;
    return loadCanContinue(playback, tab, load, player);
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
  const selectCoreGroupSound = async (
    playback: Playback,
    playbackId: string,
    entry: QueueEntry | undefined,
    media: MediaSource,
    headers: Record<string, string>,
    hasSound: boolean,
    resolved: NonNullable<Playback["resolved"]>,
    signal: AbortSignal,
    isNext = false,
    preparation?: ReturnType<typeof createSourcePreparation>
  ) => {
    const picked =
      hasSound && !entry?.liveSourceId
        ? await (
            preparation ??
            createSourcePreparation(signal, passThrough.reader(playbackId))
          ).select(
            { ...media, headers },
            { picture: false, sound: true },
            sourceSelection(playback, isNext)
          )
        : media;
    if (hasSound && resolved.output)
      resolved.output = { ...resolved.output, sound: true };
    const relay =
      hasSound &&
      (media.publicNetwork ||
        !!picked.audioManifest ||
        (!entry?.liveSourceId && picked.hls));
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
    return { core, coreHeaders: relay ? {} : headers };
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
    const { core, coreHeaders } = await selectCoreGroupSound(
      playback,
      playbackId,
      entry,
      media,
      headers,
      hasSound,
      resolved,
      signal
    );
    return {
      resolved,
      media: {
        playbackId,
        source: core.source,
        audioSource: core.audioSource,
        headers: coreHeaders,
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
  const startGroupedSourceBuffer = (
    playback: Playback,
    group: NonNullable<Playback["synced"]>,
    source: LiveSource,
    playbackId: string
  ) => {
    playback.loaded = undefined;
    void buffer(source, shutdown.signal).then(
      () => {
        if (
          playback.synced === group &&
          live.source(source.id) === source &&
          stateOf(playback).player.playbackId === playbackId &&
          active(stateOf(playback).player.status)
        )
          playback.session.reload();
      },
      (reason: unknown) => {
        if (
          playback.synced === group &&
          stateOf(playback).player.playbackId === playbackId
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
  };
  const startGroupedMediaLoad = (
    playback: Playback,
    group: NonNullable<Playback["synced"]>,
    loaded: NonNullable<Playback["loaded"]>,
    playbackId: string
  ) => {
    const generation = playback.generation;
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
      stateOf(playback).player.playbackId === playbackId &&
      grouped(playback) &&
      playback.loaded === loaded &&
      playback.generation === generation &&
      playback.groupPreparation === preparation;
    void groupMedia(playback, playbackId)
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
        const radioSince =
          loaded.radio && carrying && behindMs !== undefined && behindMs > -1000
            ? { since: Date.now() + behindMs }
            : {};
        const startOverride =
          loaded.radio || media.live
            ? {}
            : carrying && place
              ? { startPosition: place.position, since: place.at }
              : { startPosition: current.position };
        const preferences = loaded.preferences
          ? {
              ...loaded.preferences,
              ...(current.speed ? { speed: current.speed } : {}),
            }
          : loaded.preferences;
        group.send(
          transportLoad(
            {
              ...loaded,
              ...media,
              ...groupSelection(playback),
              ...radioSince,
              ...startOverride,
              paused: playback.session.isPaused,
              preferences,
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
  };
  const carryRendererIntoGroup = (
    playback: Playback,
    source: LiveSource | undefined,
    loaded: Extract<PlaybackCommand, { type: "load" }>,
    playbackId: string,
    playerStatus: string
  ) => {
    const renderer = playback.renderer;
    if (source || loaded.mpegts || !renderer) return;
    if (
      playback.outputs.some(
        (output) => output.picture && output.deviceId === deviceOf(renderer)
      )
    )
      playback.screens.set(renderer, {
        playbackId,
        generation: playback.generation,
      });
    playback.carrying = renderer;
    playback.renderer = null;
    if (playerStatus !== "playing" || !soundOutput(playback, renderer))
      relieve(playback);
  };
  const needsGroupStart = (
    playback: Playback,
    group: NonNullable<Playback["synced"]>,
    source: LiveSource | undefined,
    playbackId: string | null,
    fresh: boolean
  ) => {
    const missingSound =
      !source &&
      playback.outputs.some((output) => output.sound) &&
      !!playbackId &&
      !cachedResolution(playback, playbackId, {
        picture: false,
        sound: true,
      });
    const missingRepack =
      pictureGroup(playback) &&
      !!playback.media?.mpegts &&
      playback.media.playbackId === playbackId;
    const pending = playback.groupPreparation;
    const preparing =
      !!pending &&
      pending.group === group &&
      pending.loaded === playback.loaded &&
      pending.generation === playback.generation;
    return {
      missingSound,
      start:
        !preparing && (fresh || missingSound || missingRepack || !!pending),
    };
  };
  const reconcileGrouped = (
    playback: Playback,
    source: LiveSource | undefined
  ) => {
    const fresh = !playback.synced;
    if (playback.carrying && !soundOutput(playback, playback.carrying))
      relieve(playback);
    live.closePlayback(playback.id);
    const group = (playback.synced ??= newGroup(playback));
    const { player } = stateOf(playback);
    const { playbackId } = player;
    const { missingSound, start } = needsGroupStart(
      playback,
      group,
      source,
      playbackId,
      fresh
    );
    if (!missingSound) syncMembers(playback);
    const loaded = playback.loaded;
    if (
      start &&
      playbackId &&
      loaded?.playbackId === playbackId &&
      active(player.status)
    ) {
      carryRendererIntoGroup(
        playback,
        source,
        loaded,
        playbackId,
        player.status
      );
      if (source) startGroupedSourceBuffer(playback, group, source, playbackId);
      else startGroupedMediaLoad(playback, group, loaded, playbackId);
    }
    if (playback.renderer) {
      send(playback.renderer, playerCommand({ type: "stop" }));
      playback.renderer = null;
    }
    show(playback);
  };
  const reloadDirectAfterGroup = (
    playback: Playback,
    tab: Socket<SocketData>,
    playbackId: string,
    tabGoesOn: boolean,
    held: { paused: boolean; pauses: number; position: number }
  ) => {
    const generation = playback.generation;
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
  };
  const restoreDirectRendererAfterGroup = (
    playback: Playback,
    tab: Socket<SocketData>,
    playbackId: string | null,
    tabGoesOn: boolean,
    held: { paused: boolean; pauses: number; position: number }
  ) => {
    playback.renderer = tab;
    if (tabGoesOn && playbackId) {
      deliver(playback, {
        type: "follow",
        playbackId,
        follow: null,
        compressor: playback.compressor,
        fx: playback.fx,
        tone: toneIn(playback),
      });
      level(playback);
    }
    if (
      playbackId &&
      playback.loaded?.playbackId === playbackId &&
      active(stateOf(playback).player.status)
    )
      reloadDirectAfterGroup(playback, tab, playbackId, tabGoesOn, held);
  };
  const reconcileLeavingGroup = (
    playback: Playback,
    synced: NonNullable<Playback["synced"]>,
    source: LiveSource | undefined,
    keepsGroup: boolean
  ) => {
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
      return true;
    }
    relieve(playback);
    if (tabGoesOn) retire(playback, synced, tab);
    else synced.close();
    playback.synced = undefined;
    const { playbackId } = stateOf(playback).player;
    if (tab && !source && playback.screens.get(tab)?.playbackId === playbackId)
      playback.screens.delete(tab);
    show(playback);
    if (tab && !source)
      restoreDirectRendererAfterGroup(
        playback,
        tab,
        playbackId,
        tabGoesOn,
        held
      );
    return false;
  };
  const reconcile = (playback: Playback, keepsGroup = true) => {
    refreshTrims(playback);
    const sourceId = sourceOf(playback),
      source = sourceId ? live.source(sourceId) : undefined;
    const own =
      source &&
      playback.outputs.find((output) => output.deviceId === heldOutOf(source));
    if (own) {
      playback.held = own;
      release(playback, own.deviceId, false);
      if (!playback.outputs.length) choose(playback, own.deviceId);
    }
    if (grouped(playback)) reconcileGrouped(playback, source);
    else if (
      playback.synced &&
      reconcileLeavingGroup(playback, playback.synced, source, keepsGroup)
    )
      return;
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
  const prepareBrowserTarget = async (
    playback: Playback,
    playbackId: string,
    picked: MediaSource,
    headers: Record<string, string>,
    tab: Socket<SocketData> | null | undefined,
    entry: QueueEntry | undefined,
    signal: AbortSignal
  ) => {
    if (entry?.liveSourceId) return picked;
    const target = tab?.data.origin
      ? deviceTarget(tab, playbackId)
      : picked.publicNetwork
        ? {
            origin: await passThrough.coreOrigin(),
            userAgent: "Couch",
            relay: true,
          }
        : null;
    return passThrough.prepare(
      playbackId,
      picked,
      headers,
      target,
      signal,
      webAudio(playback, tab ? deviceOf(tab) : undefined)
    );
  };
  const selectPreparedSource = async (
    playback: Playback,
    playbackId: string,
    resolved: MediaSource & { headers?: Record<string, string> },
    media: MediaSource,
    headers: Record<string, string>,
    pending: NonNullable<Playback["pending"]>,
    entry: QueueEntry | undefined,
    signal: AbortSignal,
    isNext: boolean
  ) => {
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
          sourceSelection(playback, isNext)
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
    return { picked, isLiveMedia, preparation };
  };
  const validatePrepareStillCurrent = (
    playback: Playback,
    pending: NonNullable<Playback["pending"]>,
    playbackId: string,
    next: QueueEntry | undefined
  ) => {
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
        return false;
      throw new Error("The devices changed meanwhile. Try again.");
    }
    for (const wanted of playback.joining
      ? [playback.joining]
      : playback.outputs)
      requireOutput(wanted, wanted.local ? wanted.deviceId : "");
    return true;
  };
  const prepareMedia = async (
    playback: Playback,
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
    const hasHost = playback.joining
      ? playback.joining.deviceId === hostId()
      : playback.outputs.some((output) => output.deviceId === hostId());
    if (media.mpv && !hasHost)
      throw new Error(`This channel plays only on ${nameOf(hostId())}.`);
    const entry =
      next ??
      stateOf(playback).queue.find(
        (item) => item.id === stateOf(playback).currentEntryId
      );
    const { picked, isLiveMedia, preparation } = await selectPreparedSource(
      playback,
      playbackId,
      resolved,
      media,
      headers,
      pending,
      entry,
      signal,
      !!next
    );
    const prepared = await prepareBrowserTarget(
      playback,
      playbackId,
      picked,
      headers,
      pending.tab,
      entry,
      signal
    );
    const groupSound =
      grouped(playback) &&
      (playback.outputs.some((one) => one.sound) ||
        (isLiveMedia && !media.radio && !media.mpegts)) &&
      media.hasAudio !== false;
    const { core, coreHeaders } = await selectCoreGroupSound(
      playback,
      playbackId,
      entry,
      media,
      headers,
      groupSound,
      pending.resolved,
      signal,
      !!next,
      preparation
    );
    signal.throwIfAborted();
    if (!validatePrepareStillCurrent(playback, pending, playbackId, next))
      return null;
    pending.media = buildPendingMedia(
      playbackId,
      media,
      core,
      coreHeaders,
      isLiveMedia,
      entry
    );
    return isLiveMedia
      ? { ...prepared, metadata: { ...prepared.metadata, endless: true } }
      : prepared;
  };
  const prepareResolution = async (
    playback: Playback,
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
          stateOf(playback).player.playbackId === pending.resolved.playbackId &&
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
        const prepared = await prepareMedia(playback, media, pending, signal);
        if (prepared !== null) return prepared;
      }
    } catch (error) {
      if (playback.pending === pending) playback.pending = undefined;
      throw error;
    }
  };
  const prepareNext = async (
    playback: Playback,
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
    const media = await prepareMedia(
      playback,
      found,
      pending,
      shutdown.signal,
      entry
    );
    if (!media || media.metadata?.endless || playback.ahead?.next !== next)
      return;
    next.media = media;
    playback.session.prepared(playbackId, media);
  };
  const createPlayback = (id: string = SecureRandom.uuidV4Unsafe()) => {
    const saved = store.playback(id);
    const playback: Playback = {
      id,
      outputs: [],
      mixTrim: saved.mixTrim(),
      compressor: saved.compressor(),
      fx: saved.fx(),
      inSync: saved.inSync(),
      privateTrims: new Map(),
      renderer: null,
      screens: new Map(),
      session: createSession(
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
              playback,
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
              playback,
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
              media.catch(() => undefined);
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
              void prepareNext(playback, entry, ahead, tab, output).catch(
                () => undefined
              );
          },
          takeNext: (entry) => {
            const ahead = playback.ahead;
            const next = nextOf(playback, entry);
            if (
              !next?.media ||
              (!playback.synced && (!ahead || Date.now() >= ahead.until))
            )
              return;
            playback.ahead = undefined;
            playback.pending = next.pending;
            hide(
              playback,
              stateOf(playback).player.status === "ended"
                ? next.playbackId
                : undefined
            );
            return { playbackId: next.playbackId, media: next.media };
          },
          observe: (player) => subtitles.observe(player),
          stopped: (playbackId) => subtitles.stopped(playbackId),
          moved: (from, to) => subtitles.moved(from, to),
          entered: () => playback.entered?.(),
        }
      ),
    };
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
  const clearStoppedViews = (playback: Playback, actorId: string) => {
    if (!isStopped(playback)) return;
    for (const [id, { had, picked }] of views)
      if (id !== actorId)
        views.set(id, {
          had: had === playback.id ? undefined : had,
          picked: picked === playback.id ? undefined : picked,
        });
  };
  const staysOnOutputs = (
    playback: Playback,
    on: PlayOutput[] | undefined,
    deviceId: string,
    actorId: string
  ) => {
    const mix = mixOf(playback).map((output) => output.deviceId);
    if (intentOf(playback) === "live") return !on && deviceId !== actorId;
    return (
      !on ||
      (mix.length === on.length &&
        on.every((output) => mix.includes(output.deviceId)))
    );
  };
  const selectOrCreateOwnedPlayback = (
    actor: PlaybackActor | undefined,
    actorId: string,
    on: PlayOutput[] | undefined,
    outputs: Output[] | undefined,
    deviceId: string,
    source: LiveSource | undefined
  ) => {
    const existing = on ? servedBy(deviceId) : memberOf(deviceId);
    if (existing && staysOnOutputs(existing, on, deviceId, actorId)) {
      requireProgramme(existing, actorId);
      clearStoppedViews(existing, actorId);
      const next = source
        ? existing.outputs
        : (outputs ?? completed(existing, deviceId, actorId));
      if (next !== existing.outputs) assign(existing, next);
      return existing;
    }
    if (existing && intentOf(existing) !== "live")
      requireProgramme(existing, actorId);
    const playback = createPlayback();
    playback.createdFor = actor;
    assign(playback, outputs ?? [outputFor(deviceId, actorId)]);
    return playback;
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
    const playback = selectOrCreateOwnedPlayback(
      actor,
      actorId,
      on,
      outputs,
      deviceId,
      source
    );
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
  const isHeardPlayback = (playback: Playback) =>
    !!playback.outputs.length || !sourceOf(playback);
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
    const takesQueue = (playback: Playback) =>
      isShared(playback) &&
      isHeardPlayback(playback) &&
      intentOf(playback) !== "live";
    const playback =
      (inView?.outputs.length && goesOn(inView) ? inView : undefined) ??
      houseHears(actorId, (one) => goesOn(one) && takesQueue(one)) ??
      (inView && isHeardPlayback(inView) ? inView : undefined) ??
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
  const canStaySyncedSingle = (
    playback: Playback,
    output: Output,
    tab: Socket<SocketData>
  ) => {
    const here = playback.outputs.find(
        ({ deviceId }) => deviceId === output.deviceId
      ),
      { subtitleDelay, tracks } = stateOf(playback).player;
    return (
      !!playback.synced &&
      !!here?.sound &&
      (playback.loaded?.radio || here.picture === output.picture) &&
      output.sound &&
      !(here.picture && playback.screens.get(tab)?.error) &&
      !subtitleDelay &&
      !tracks?.some((track) => track.kind === "subtitle" && track.selected) &&
      playsInGroup(playback, here)
    );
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
      playback.outputs[0]?.deviceId === output.deviceId
    )
      return;
    if (canStaySyncedSingle(playback, output, tab)) {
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
    const thisMove = (playback.moving = Symbol("move"));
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
  const reloadDirectOutputChange = async (
    playback: Playback,
    deviceId: string,
    current: Output,
    next: Output,
    playbackId: string,
    tab: Socket<SocketData>,
    authorize: () => void,
    actor: string
  ) => {
    const generation = (playback.generation = (playback.generation ?? 0) + 1);
    const direct = await directMedia(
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
    return direct;
  };
  const applyOutputChange = (
    playback: Playback,
    deviceId: string,
    current: Output | undefined,
    next: Output,
    actor: string
  ) => {
    if (!current) {
      if (!next.picture && !next.sound) return false;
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
    return true;
  };
  const resumeChosenSource = async (
    playback: Playback,
    source: LiveSource | undefined,
    playbackId: string | null,
    next: Output,
    authorize: () => void
  ) => {
    if (
      !playback.choosing ||
      !source ||
      !playbackId ||
      !((next.picture && source.video) || (next.sound && source.audio))
    )
      return;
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
  };
  const validateOutputChange = (
    playback: Playback,
    deviceId: string,
    change: { picture?: boolean; sound?: boolean; delay?: number },
    actor: string
  ) => {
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
    const next = buildNextOutput(current, deviceId, change, actor);
    requireOutput(next, next.local ? deviceId : actor);
    if (next.sound && !current?.sound)
      prepareOutput(next, live.source(sourceOf(playback) ?? ""));
    if (next.picture !== current?.picture || next.sound !== current?.sound)
      playback.split?.delete(deviceId);
    return { joining, current, next };
  };
  const maybeReloadDirectOutput = async (
    playback: Playback,
    deviceId: string,
    current: Output | undefined,
    next: Output,
    playbackId: string | null,
    source: LiveSource | undefined,
    tab: Socket<SocketData> | null,
    authorize: () => void,
    actor: string
  ) => {
    if (
      playback.synced ||
      source ||
      !current ||
      !(next.picture || next.sound) ||
      (next.picture === current.picture && next.sound === current.sound) ||
      !tab ||
      !playbackId ||
      playback.resolved?.playbackId !== playbackId
    )
      return undefined;
    return await reloadDirectOutputChange(
      playback,
      deviceId,
      current,
      next,
      playbackId,
      tab,
      authorize,
      actor
    );
  };
  const finalizeOutputChange = (
    playback: Playback,
    deviceId: string,
    current: Output | undefined,
    next: Output,
    playbackId: string | null,
    direct: Awaited<ReturnType<typeof maybeReloadDirectOutput>>,
    joinsLive: boolean,
    actor: string
  ) => {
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
    const { joining, current, next } = validateOutputChange(
      playback,
      deviceId,
      change,
      actor
    );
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
      joinsLive = source?.intent === "live" && !memberOf(deviceId);
    const direct = await maybeReloadDirectOutput(
      playback,
      deviceId,
      current,
      next,
      playbackId,
      source,
      playback.renderer,
      authorize,
      actor
    );
    if (!applyOutputChange(playback, deviceId, current, next, actor)) return;
    await resumeChosenSource(playback, source, playbackId, next, authorize);
    finalizeOutputChange(
      playback,
      deviceId,
      current,
      next,
      playbackId,
      direct,
      joinsLive,
      actor
    );
  };
  const validateArrange = (
    playback: Playback,
    on: PlayOutput[],
    authorize: () => void,
    actor: string
  ) => {
    const currentOf = (deviceId: string) =>
      playback.outputs.find((output) => output.deviceId === deviceId);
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
        const current = currentOf(deviceId);
        if (!current) return [];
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
      if (!newest(deviceId)) throw new Error(`${nameOf(deviceId)} is offline.`);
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
  const applyMultiOutputArrange = (
    playback: Playback,
    next: Output[],
    currentOf: (deviceId: string) => Output | undefined
  ) => {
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
  };
  const arrange = async (
    playback: Playback,
    on: PlayOutput[],
    authorize: () => void,
    actor: string
  ) => {
    const currentOf = (deviceId: string) =>
      playback.outputs.find((output) => output.deviceId === deviceId);
    const allowed = () => validateArrange(playback, on, authorize, actor);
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
    } else applyMultiOutputArrange(playback, next, currentOf);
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
        await soundRouting?.volume(change.volume, permitted);
      if (change.muted !== undefined)
        await soundRouting?.mute(change.muted, permitted);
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
          volume: volumes[index] ?? 0,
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
        deviceIds.map((id, index) => [id, levels[index] ?? 0])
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
  const applyPlaybackOutputConsent = (playback: Playback) => {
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
    return changed;
  };
  const evictDisallowedLiveOutputs = (playback: Playback, changed: string) => {
    const source = live.source(sourceOf(playback) ?? "");
    if (
      !source ||
      playback.outputs.some(
        (output) =>
          (output.picture && source.video) || (output.sound && source.audio)
      )
    )
      return;
    const left = playback.outputs
      .filter((output) => !output.local)
      .map((output) => output.deviceId);
    for (const deviceId of left) leave(playback, deviceId);
    if (source.intent !== "live")
      choose(
        playback,
        changed,
        `${nameOf(changed)} doesn't let others play this there. Choose another device.`
      );
  };
  const applyConsent = () => {
    if (closed) return;
    for (const playback of all()) {
      const changed = applyPlaybackOutputConsent(playback);
      if (changed) evictDisallowedLiveOutputs(playback, changed);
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
  const outputErrorOf = (
    playback: Playback,
    output: Output,
    sourceId: string | undefined,
    player: PlayerState,
    screenError: string | undefined,
    liveRelayed: boolean
  ) => {
    if (systemAudio && output.deviceId === hostId() && output.sound) {
      const hostError = common.systemAudio?.error;
      if (hostError) return hostError;
    }
    if (playback.synced)
      return (
        (sourceId ? sendspin.sourceError(sourceId) : undefined) ||
        player.error ||
        screenError ||
        sendspin.receiverError(output.deviceId)
      );
    if (liveRelayed) return bufferFailed(playback);
    return player.status === "error" ? (player.error ?? undefined) : undefined;
  };
  const isReceiverJoining = (
    playback: Playback,
    output: Output,
    player: PlayerState,
    screen: { started?: boolean } | undefined,
    current: boolean
  ) =>
    playback.synced
      ? (output.sound && !sendspin.started(output.deviceId)) ||
        (output.picture && !!screen && !(current && screen.started))
      : player.status === "loading";
  const receiverStateOf = (
    playback: Playback,
    output: Output,
    player: PlayerState,
    error: string | undefined,
    tab: Socket<SocketData> | undefined,
    screen:
      | {
          playbackId: string;
          generation?: number;
          error?: string;
          started?: boolean;
          playing?: boolean;
        }
      | undefined,
    current: boolean,
    liveRelayed: boolean
  ): ReceiverState | undefined => {
    if (!active(player.status)) return undefined;
    if (error) return "cant-play";
    if (output.sound && playback.synced && sendspin.stalled(output.deviceId))
      return "stalled";
    if (
      player.status !== "paused" &&
      isReceiverJoining(playback, output, player, screen, current)
    )
      return "joining";
    const behind = tab && behindOf.get(tab);
    if ((output.picture && behind?.picture) || (output.sound && behind?.sound))
      return "behind";
    if (liveRelayed || (!!tab && relayedLoads.get(tab) === player.playbackId))
      return "relayed";
    return "playing";
  };
  const outputsOf = (playback: Playback) => {
    const sourceId = sourceOf(playback);
    const { player } = stateOf(playback);
    return playback.outputs.map((output): Output => {
      const delay = sendspin.delay(output.deviceId);
      const tab = newest(output.deviceId),
        screen = tab && playback.screens.get(tab),
        current =
          screen?.playbackId === player.playbackId &&
          screen.generation === playback.generation;
      const screenError = output.picture && current ? screen.error : undefined;
      const liveRelayed =
        !!sourceId &&
        !playback.synced &&
        live.relayed(sourceId, output.deviceId) &&
        !live.hosted(sourceId);
      const error = outputErrorOf(
        playback,
        output,
        sourceId,
        player,
        screenError,
        liveRelayed
      );
      const state = receiverStateOf(
        playback,
        output,
        player,
        error,
        tab,
        screen,
        current,
        liveRelayed
      );
      return {
        ...output,
        ...(error ? { error } : {}),
        ...(state ? { state } : {}),
        ...(delay === undefined ? {} : { delay }),
        ...(syncing(playback, output.deviceId) ? { delayActive: true } : {}),
      };
    });
  };
  const summarizePlaybackExtras = (
    playback: Playback,
    state: SessionState,
    current: QueueEntry | undefined,
    shown: QueueEntry | undefined
  ) => {
    const mediaId = current && playbackMediaId(current);
    const series = shown && episodeSeries(shown);
    return {
      ...(series ? { series } : {}),
      thumbnail:
        pickImage(current?.images, { width: 200 })?.url ?? current?.thumbnail,
      ...(mediaId ? { mediaId } : {}),
      ...(state.player.playbackId ? { playing: state.player.playbackId } : {}),
      ...(mpvPlayback === playback ? { hostOnly: true } : {}),
      ...(common.askEveryDevice && playback.choosing
        ? { choosing: playback.choosing }
        : {}),
      ...(playback.held ? { held: playback.held } : {}),
      ...(playback.inSync ? { inSync: true } : {}),
    };
  };
  const summarizePlayback = (
    playback: Playback,
    outputs: Output[]
  ): PlaybackSummary => {
    const state = stateOf(playback);
    const cursor = state.queue.findIndex(
      (entry) => entry.id === (state.currentEntryId ?? state.queueCursorEntryId)
    );
    const loaded =
      playback.loaded?.playbackId === state.player.playbackId
        ? playback.loaded
        : undefined;
    const sourceId = sourceOf(playback);
    const source = sourceId ? live.source(sourceId) : undefined;
    const current = state.currentEntryId ? state.queue[cursor] : undefined;
    const shown = current ?? state.queue[cursor + 1];
    const delivery = playback.synced ? "scheduled" : deliveryOf(playback);
    const mode =
      intentOf(playback) === "live"
        ? "live"
        : deliveryOf(playback) === "scheduled"
          ? "relaxed"
          : "direct";
    return {
      id: playback.id,
      title: playbackSummaryTitle(source, current, shown),
      running: isRunning(playback) || undefined,
      status: state.player.status,
      outputs,
      delivery,
      mode,
      plays: playbackPlaysKind(source),
      ...summarizePlaybackExtras(playback, state, current, shown),
      ...playbackMediaFlags(
        sourceId,
        source,
        loaded,
        playback.media?.audioOnly
      ),
    };
  };
  const logDeliveryChanges = () => {
    for (const playback of all()) {
      const sourceId = sourceOf(playback),
        relayed = (deviceId: string) =>
          !!sourceId && !playback.synced && live.relayed(sourceId, deviceId);
      const delivery = `${intentOf(playback) === "live" ? "Live" : playback.synced ? "Synced" : "Direct"} on ${playback.outputs.map((output) => `${nameOf(output.deviceId)}${relayed(output.deviceId) ? (bufferFailed(playback) ? " (unavailable)" : " (buffered)") : ""}`).join(", ")}`;
      if (playback.outputs.length && playback.delivery !== delivery)
        logLine(`playback ${playback.id.slice(0, 8)} ${delivery}`);
      playback.delivery = delivery;
    }
  };
  const collectSocketPrivacy = (actor: string) => {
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
    return { privateIds, ownShares, couchView };
  };
  const buildSocketPlaybackMessage = (
    playback: Playback | undefined,
    target: Playback | undefined,
    actor: string,
    device: string,
    caches: {
      playbackViews: Map<string, string>;
      levelAt: (playback: Playback | undefined, deviceId: string) => number;
    }
  ) => {
    const moves = controlled(playback, actor);
    const volume = Math.round(
      Math.max(
        0,
        ...(moves.length ? moves : sounding(playback, device)).map((id) =>
          caches.levelAt(playback, id)
        )
      )
    );
    const actions = capabilities(target, actor);
    const playsOnView = playsOn(actor);
    const view = `${playback?.id}:${device}:${volume}:${JSON.stringify([actions, playsOnView])}`;
    const state = playback ? stateOf(playback) : idle();
    let playbackMessage = caches.playbackViews.get(view);
    if (!playbackMessage) {
      const { queue: _queue, outputs: _outputs, ...session } = state;
      const clock = playback?.session.clock;
      const anchored =
        clock?.playbackId === state.player.playbackId ? clock : undefined;
      playbackMessage = JSON.stringify({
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
      } satisfies ServerMessage);
      caches.playbackViews.set(view, playbackMessage);
    }
    return { state, playbackMessage };
  };
  const sendSocketSendspinInstruction = (
    socket: Socket<SocketData>,
    actor: string,
    hearing: Set<string>
  ) => {
    const listen = hearing.has(actor) && newest(actor) === socket,
      watch = all().some((one) => one.screens.has(socket));
    const serving = servedBy(actor);
    const servingSourceId = serving ? sourceOf(serving) : undefined;
    const liveSettings =
      serving && intentOf(serving) === "live" && servingSourceId
        ? { ...store.liveAudioSettings(), sourceId: servingSourceId }
        : undefined;
    const instruction = JSON.stringify({
      type: "sendspin",
      listen,
      watch,
      ...(liveSettings ? { live: liveSettings } : {}),
      tone: listen && serving ? toneIn(serving, actor) : undefined,
    } satisfies ServerMessage);
    if (socket.data.sendspin !== instruction) {
      socket.data.sendspin = instruction;
      send(socket, instruction);
    }
  };
  const flushSocket = (
    socket: Socket<SocketData>,
    forEveryone: {
      playbacks: PlaybackSummary[];
      devices: ReturnType<typeof store.devices> extends (infer _D)[]
        ? unknown[]
        : never;
    } & Record<string, unknown>,
    outputViews: Map<Playback, Output[]>,
    hearing: Set<string>,
    caches: {
      playbackViews: Map<string, string>;
      couchViews: Map<string, string>;
      outputMessages: Map<Playback | undefined, string>;
      edited: (part: SessionPart, before: string, message: string) => string;
      levelAt: (playback: Playback | undefined, deviceId: string) => number;
    }
  ) => {
    const actor = deviceOf(socket);
    const { privateIds, ownShares, couchView } = collectSocketPrivacy(actor);
    const couchMessage = getSocketCouchMessage(
      forEveryone,
      privateIds,
      ownShares,
      couchView,
      caches.couchViews
    );
    const target = lookedAt(actor);
    const playback = target && !privateIds.has(target.id) ? target : undefined;
    const { state, playbackMessage } = buildSocketPlaybackMessage(
      playback,
      target,
      actor,
      selected(actor),
      caches
    );
    let outputsMessage = caches.outputMessages.get(playback);
    if (!outputsMessage) {
      outputsMessage = JSON.stringify({
        type: "outputs",
        outputs: playback ? (outputViews.get(playback) ?? []) : [],
      } satisfies ServerMessage);
      caches.outputMessages.set(playback, outputsMessage);
    }
    const sent = sentStates.get(socket) ?? {};
    sentStates.set(socket, sent);
    const queue = queueMessage(state.queue, actor);
    if (sent.queue !== queue) sent.playback = undefined;
    for (const [part, message] of [
      ["couch", couchMessage],
      ["queue", queue],
      ["playback", playbackMessage],
      ["outputs", outputsMessage],
    ] as const)
      if (sent[part] !== message) {
        const before = socket.data.edits ? sent[part] : undefined;
        sent[part] = message;
        send(socket, before ? caches.edited(part, before, message) : message);
      }
    sendSocketSendspinInstruction(socket, actor, hearing);
  };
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
      }
    }
    for (const source of live.sources())
      if (liveStreams.has(source.id) && !buffered(source.id)) {
        liveStreams.end(source.id);
        queueMicrotask(() => live.upload(source.id, false));
      }
    logDeliveryChanges();
    const outputViews = new Map(
      all().map((playback) => [playback, outputsOf(playback)])
    );
    const forEveryone = {
      ...common,
      playbacks: all().map((playback) =>
        summarizePlayback(playback, outputViews.get(playback) ?? [])
      ),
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
      const existing = projected.get(deviceId);
      if (existing !== undefined) return existing;
      const computed = playsAt(playback, deviceId);
      projected.set(deviceId, computed);
      return computed;
    };
    const hearing = new Set(
      all().flatMap((playback) => [
        ...(playback.synced
          ? members(playback).map((member) => member.deviceId)
          : []),
        ...(playback.leaving ? [playback.leaving.deviceId] : []),
      ])
    );
    const caches = {
      playbackViews,
      couchViews,
      outputMessages,
      edited,
      levelAt,
    };
    for (const socket of sockets)
      if (hears(socket))
        flushSocket(socket, forEveryone, outputViews, hearing, caches);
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
    late.radioProgramme?.observe(state, playback.id);
    late.sound?.interrupt();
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
    late.radioProgramme?.remove(playback.id);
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
  const placeOf = (entry: QueueEntry) => {
    const mediaId = playbackMediaId(entry);
    return mediaId ? store.sharedProgress(mediaId)?.position : undefined;
  };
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
  const resolveLiveEntry = async (
    liveSourceId: string,
    playbackId: string,
    signal: AbortSignal,
    playback: Playback
  ): Promise<MediaSource & { headers?: Record<string, string> }> => {
    const source = live.source(liveSourceId);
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
  };
  const resolveWebEntry = async (
    entry: QueueEntry,
    playbackId: string,
    signal: AbortSignal,
    tab: Socket<SocketData> | null | undefined,
    playback: Playback,
    output: { picture: boolean; sound: boolean }
  ): Promise<MediaSource & { headers?: Record<string, string> }> => {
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
  };
  const resolveIptvEntry = async (
    entry: QueueEntry,
    playbackId: string,
    signal: AbortSignal,
    playback: Playback
  ): Promise<MediaSource & { headers?: Record<string, string> }> => {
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
    late.radioProgramme?.load(
      playbackId,
      entry.source,
      entry.source,
      playback.id
    );
    return media;
  };
  const resolveEntryOnce = async (
    entry: QueueEntry,
    playbackId: string,
    signal: AbortSignal,
    tab: Socket<SocketData> | null | undefined,
    playback: Playback,
    output = sourceOutput(playback)
  ): Promise<MediaSource & { headers?: Record<string, string> }> => {
    if (entry.liveSourceId)
      return resolveLiveEntry(entry.liveSourceId, playbackId, signal, playback);
    if (entry.source.startsWith("web:"))
      return resolveWebEntry(entry, playbackId, signal, tab, playback, output);
    if (entry.source.startsWith("iptv:"))
      return resolveIptvEntry(entry, playbackId, signal, playback);
    if (entry.source.startsWith("radio:")) {
      const station = radio.getPlayable(entry.source.slice(6));
      late.radioProgramme?.load(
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
  };
  entryResolver.resolve = (...args) => {
    const media = resolveEntryOnce(...args);
    void media.then(
      ({ renewal }) => renewal && renewals.set(media, renewal),
      () => undefined
    );
    return media;
  };
  const subtitles = createSubtitles(
    (playbackId) => {
      const playback = playing(playbackId);
      return playback ? stateOf(playback).player : undefined;
    },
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
          authorize ?? (() => undefined),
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
      const playback = playing(playbackId);
      if (!playback)
        throw new SongRecognitionError("This isn't playing anymore.", 404);
      const state = stateOf(playback);
      const entry = state.queue.find(
        (item) => item.id === state.currentEntryId
      );
      if (!entry)
        throw new SongRecognitionError("This isn't playing anymore.", 404);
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
  const radioProgramme = createRadioProgramme({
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
  late.radioProgramme = radioProgramme;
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
      const playback = mediaPlayback(playedBy, playNow);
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
        const firstWaiting = waiting[0];
        if (placement && firstWaiting && existing !== firstWaiting)
          void playback.session.command(
            {
              type: "move",
              entryId: existing.id,
              beforeEntryId: firstWaiting.id,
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
    lookup: (reference) => {
      const holder = holding(reference.id);
      const entry =
        holder &&
        stateOf(holder).queue.find((item) => item.id === reference.id);
      if (!entry)
        return Promise.reject(
          new ControllerError("It's no longer in Up next.", 404)
        );
      if (entry.liveSourceId)
        return Promise.reject(
          new ControllerError("What a device shares can't be saved.", 400)
        );
      return Promise.resolve(entry);
    },
    isLiked: (mediaId) =>
      busy(mediaId) || !!store.sharedProgress(mediaId)?.watched,
    prepare: (entry) => {
      try {
        if (entry.source.startsWith("radio:"))
          radio.getPlayable(entry.source.slice(6));
        return Promise.resolve();
      } catch (error) {
        return Promise.reject(
          error instanceof Error ? error : new Error(String(error))
        );
      }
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
    void options
      .nativeBluetooth?.({ op: "cancel", owner: id })
      .catch(() => undefined);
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
          .catch(() => undefined);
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
      .catch(() => undefined);
  const sound = createSound({
    routing: soundRouting,
    delay: {
      get: () => common.preferences?.device.audioDelay ?? 0,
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
  late.sound = sound;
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

  type MediaIntake =
    | { entry: QueueEntry; fromStart?: boolean; inspectUrl?: string }
    | {
        entries: QueueEntry[];
        title: string;
        more?: Promise<{ entries: QueueEntry[]; short: boolean }>;
      };
  const intakeWeb = (
    link: Omit<Extract<Action, { type: "enqueueWeb" }>, "type">
  ): MediaIntake => {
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
  const intakeProviderList = async (
    provider: ProviderId,
    url: string,
    quality?: VideoQuality,
    playNow?: boolean
  ): Promise<MediaIntake> => {
    const { more, ...page }: Awaited<ReturnType<typeof startProviderList>> =
      playNow
        ? await startProviderList(provider, url, shutdown.signal)
        : await loadProviderList(provider, url, shutdown.signal);
    const rest = more?.then(({ items, short }) => ({
      entries: providerListEntries({ items }, quality),
      short,
    }));
    rest?.catch(() => undefined);
    return {
      entries: providerListEntries(page, quality),
      title: page.title || "Playlist",
      ...(rest ? { more: rest } : {}),
    };
  };
  const enrichQueuedHistory = (entries: QueueEntry[]) => {
    for (const entry of entries) {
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
  };
  const inspectQueuedEntry = (
    playback: Playback,
    entry: QueueEntry,
    inspectUrl: string,
    authorize: () => void
  ) => {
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
      .catch(() => undefined)
      .finally(() => {
        if (inspections.get(entry.id) === controller)
          inspections.delete(entry.id);
      });
  };
  const applyQueuedSingle = (
    playback: Playback,
    action: Extract<
      Action,
      { type: "enqueueWeb" | "enqueueProvider" | "enqueueRadio" }
    >,
    prepared: Extract<MediaIntake, { entry: QueueEntry }>,
    intent: number | undefined,
    authorize: () => void,
    playedBy: PlaybackActor | undefined
  ) => {
    const { entry, inspectUrl } = prepared;
    if (action.type === "enqueueProvider" && action.collection)
      entry.collection =
        providers.cachedItem(action.url, action.collection)?.collection ??
        action.collection;
    if (intent !== undefined)
      playback.session.playNewEntries([entry], {
        intent,
        startAt: prepared.fromStart ? 0 : undefined,
        authorize,
        playedBy,
      });
    else
      void playback.session.command(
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
        .catch(() => undefined);
    }
    if (inspectUrl) inspectQueuedEntry(playback, entry, inspectUrl, authorize);
  };
  const applyQueuedList = (
    playback: Playback,
    action: Extract<
      Action,
      { type: "enqueueWeb" | "enqueueProvider" | "enqueueRadio" }
    >,
    prepared: Extract<MediaIntake, { entries: QueueEntry[] }>,
    intent: number | undefined,
    authorize: () => void,
    playedBy: PlaybackActor | undefined,
    actor: string
  ) => {
    if (intent !== undefined) {
      const entries = prepared.entries.map((entry) => ({
        ...entry,
        id: SecureRandom.uuidV4Unsafe(),
      }));
      playback.session.playNewEntries(entries.slice(0, 1), {
        intent,
        startAt: 0,
        authorize,
        playedBy,
        continuation: { title: prepared.title, entries: entries.slice(1) },
      });
      const more = prepared.more;
      const lastEntry = entries.at(-1);
      if (more && lastEntry)
        void playback.session
          .extendContinuation(
            lastEntry.id,
            more.then((part) => part.entries)
          )
          .then(async (extended) => {
            if (!extended) return;
            const { entries: later, short } = await more;
            if (!short) return;
            const total = entries.length + later.length;
            const noticeActor = playedBy ?? playbackActor(null);
            if (noticeActor)
              playback.session.notice(
                noticeActor,
                `Playing ${total} tracks, the rest stay on the list's page`,
                "list-short",
                actor
              );
          })
          .catch(() => undefined);
    } else {
      const room = 500 - stateOf(playback).queue.length;
      playback.session.loadQueue(
        room > 0 ? prepared.entries.slice(0, room) : prepared.entries,
        "append",
        authorize,
        playedBy,
        action.placement
      );
    }
  };
  const enqueueMedia = (
    action: Action,
    initialAuthorize: () => void,
    playedBy?: PlaybackActor,
    remoteTarget?: string
  ): Promise<void> | undefined => {
    const actor = playedBy?.deviceId ?? hostId();
    let authorize = () => {
      initialAuthorize();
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
    if (
      action.type !== "enqueueWeb" &&
      action.type !== "enqueueProvider" &&
      action.type !== "enqueueRadio"
    )
      return;
    const prepare: () => MediaIntake | null | Promise<MediaIntake | null> =
      action.type === "enqueueWeb"
        ? () => intakeWeb(action)
        : action.type === "enqueueProvider"
          ? action.shape === "atom"
            ? () =>
                intakeWeb({ ...action, entryId: SecureRandom.uuidV4Unsafe() })
            : () =>
                intakeProviderList(
                  action.provider,
                  action.url,
                  action.quality,
                  action.playNow
                )
          : () => {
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
    return (async () => {
      if (!authorized()) return;
      let coming = prepare();
      if (coming instanceof Promise && playedBy && playOn.has(playedBy)) {
        coming = await coming;
        if (!authorized()) return;
      }
      if (coming instanceof Promise) coming.catch(() => undefined);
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
      enrichQueuedHistory(
        "entry" in prepared ? [prepared.entry] : prepared.entries
      );
      if ("entry" in prepared)
        applyQueuedSingle(
          playback,
          action,
          prepared,
          intent,
          authorize,
          playedBy
        );
      else
        applyQueuedList(
          playback,
          action,
          prepared,
          intent,
          authorize,
          playedBy,
          actor
        );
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
      ) => Response | Promise<Response>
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
      if (!isJsonObject(body))
        return respond({ error: "Invalid pairing request." }, 400);
      try {
        return await handle(body, respond);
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
    "POST /api/pair": publicPairing((body, respond) => {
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
    "POST /api/pair/tv": publicPairing((body, respond) =>
      respond(tvPairing.request(body.id, body.name))
    ),
    "POST /api/pair/tv/poll": publicPairing((body, respond) =>
      respond(tvPairing.collect(body.code, body.secret))
    ),
  };
  const handleLocalRelaySetting = async (
    request: Request,
    administrator: () => Response | null,
    stillAdministrator: () => void
  ) => {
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
        throw new ControllerError("Choose whether to run the built-in relay.");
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
  };
  const handleAirPlaySetting = async (
    request: Request,
    url: URL,
    administrator: () => Response | null,
    stillAdministrator: () => void
  ) => {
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
          throw new ControllerError("Choose whether AirPlay asks for a code.");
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
          throw new ControllerError(error ?? "AirPlay isn't available.", 409);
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
  };
  const handleLiveRelaySetting = async (
    request: Request,
    administrator: () => Response | null,
    stillAdministrator: () => void
  ) => {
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
  };
  const handleLiveUpload = async (
    request: Request,
    url: URL,
    upgrade: Upgrade<SocketData>,
    trusted: boolean,
    uploadDeviceId: string,
    identity: () => DeviceIdentity | null
  ) => {
    const sourceId = url.searchParams.get("sourceId") ?? "",
      key = url.searchParams.get("key") ?? "",
      uploadId = url.searchParams.get("uploadId") ?? undefined;
    if (!live.acceptsUpload(sourceId, uploadDeviceId, key, uploadId))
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
      const source = live.source(sourceId);
      const admitted = () => {
        const current = identity();
        return (
          !!current &&
          (trusted || current.device?.id === uploadDeviceId) &&
          live.source(sourceId) === source &&
          live.acceptsUpload(sourceId, uploadDeviceId, key, uploadId)
        );
      };
      if (!admitted()) {
        socket.close(1008, "The capture upload is no longer authorized.");
        return;
      }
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
  };
  const handleLiveAudioSetting = async (
    request: Request,
    administrator: () => Response | null,
    stillAdministrator: () => void
  ) => {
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
      return cors(request, failure(error, "Couldn't save the audio settings."));
    }
  };
  const disableNetworkSharing = () => {
    for (const device of store.devices())
      if (device.role !== "host") sendspin.drop(device.id);
    for (const socket of sockets)
      if (!socket.data.trusted) {
        sockets.delete(socket);
        socket.close(4003, "Sharing is off. Your pairing is remembered.");
      }
    for (const playback of all()) {
      playback.outputs = playback.outputs.map((output) =>
        output.deviceId === hostId() ? { ...output, local: true } : output
      );
      if (playback.held?.deviceId === hostId())
        playback.held = { ...playback.held, local: true };
    }
  };
  const handleSharingSetting = async (
    request: Request,
    administrator: () => Response | null,
    stillAdministrator: () => void
  ) => {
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
            logFailure("Couch: couldn't stop the LAN listener.", reason)
          );
      if (!enabled) disableNetworkSharing();
      applyConsent();
      invalidate("devices");
      return cors(request, json({ enabled }));
    } catch (error) {
      return cors(
        request,
        errorAnswer(error, "Couldn't save Share on network.")
      );
    }
  };
  const handleHttpSetting = async (
    request: Request,
    administrator: () => Response | null,
    stillAdministrator: () => void
  ) => {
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
        throw new ControllerError("Choose whether to allow HTTP connections.");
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
  };
  const handleTvModeSetting = async (
    request: Request,
    administrator: () => Response | null,
    stillAdministrator: () => void
  ) => {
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
  };
  const retainPreviousOrigin = (
    request: Request,
    previous: string,
    alias: string
  ) => {
    const previousAlias = previous
      ? secureOrigin(
          originDomainUrl(previous, port, !previous.startsWith("http://")),
          port
        )
      : "";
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
  };
  const handleOriginDomainSetting = async (
    request: Request,
    caller: DeviceIdentity,
    identity: () => DeviceIdentity | null
  ) => {
    if (!options.managedLan || caller.authority === "controller")
      return cors(request, json({ error: ADMIN_ONLY }, 403));
    if (request.method === "GET") {
      await lan?.refresh().catch(() => undefined);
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
      store.saveOriginDomain(alias);
      retainPreviousOrigin(request, previous, alias);
      await lan?.refresh().catch(() => undefined);
      return cors(request, json(originSettings()));
    } catch (error) {
      return cors(
        request,
        failure(error, "Couldn't save the network address.")
      );
    }
  };
  const handleTvPairRoute = (
    request: Request,
    tvRequest: string,
    administrator: () => Response | null
  ) => {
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
  };
  const handleEarlySettingRoute = async (
    request: Request,
    url: URL,
    caller: DeviceIdentity,
    identity: () => DeviceIdentity | null,
    administrator: () => Response | null,
    stillAdministrator: () => void
  ): Promise<Response | undefined> => {
    switch (url.pathname) {
      case "/api/settings/live-relay/local":
        return await handleLocalRelaySetting(
          request,
          administrator,
          stillAdministrator
        );
      case "/api/settings/airplay":
      case "/api/settings/airplay/code":
      case "/api/settings/airplay/ask-code":
        return await handleAirPlaySetting(
          request,
          url,
          administrator,
          stillAdministrator
        );
      case "/api/settings/live-relay":
        return await handleLiveRelaySetting(
          request,
          administrator,
          stillAdministrator
        );
      case "/api/settings/live-audio":
        return await handleLiveAudioSetting(
          request,
          administrator,
          stillAdministrator
        );
      case "/api/settings/sharing":
        return await handleSharingSetting(
          request,
          administrator,
          stillAdministrator
        );
      case "/api/settings/http":
        return await handleHttpSetting(
          request,
          administrator,
          stillAdministrator
        );
      case "/api/settings/tv-mode":
        return await handleTvModeSetting(
          request,
          administrator,
          stillAdministrator
        );
      case "/api/settings/origin-domain":
        return await handleOriginDomainSetting(request, caller, identity);
      default:
        return undefined;
    }
  };
  const handleEarlyApiRoute = async (
    request: Request,
    url: URL,
    token: string,
    caller: DeviceIdentity,
    identity: () => DeviceIdentity | null
  ): Promise<Response | undefined> => {
    if (url.pathname === "/api/live/ice-servers")
      return cors(
        request,
        request.method === "GET"
          ? json(iceServers())
          : new Response(null, { status: 405, headers: { Allow: "GET" } })
      );
    if (url.pathname === "/api/audio/session" && request.method === "POST") {
      const response = cors(request, new Response(null, { status: 204 }));
      response.headers.set(
        "Set-Cookie",
        `couch_audio=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/sendspin${url.protocol === "https:" ? "; Secure" : ""}`
      );
      response.headers.set("Access-Control-Allow-Credentials", "true");
      return response;
    }
    const administrator = () =>
      caller.authority === "controller"
        ? cors(request, json({ error: ADMIN_ONLY }, 403))
        : null;
    const stillAdministrator = () => {
      const current = identity();
      if (!current || current.authority === "controller")
        throw new ControllerError(NO_LONGER_ADMIN, 403);
    };
    const setting = await handleEarlySettingRoute(
      request,
      url,
      caller,
      identity,
      administrator,
      stillAdministrator
    );
    if (setting) return setting;
    const tvRequest = /^\/api\/pair\/tv\/(?<code>\d{6})$/u.exec(
      url.pathname
    )?.[1];
    if (tvRequest) return handleTvPairRoute(request, tvRequest, administrator);
    if (url.pathname === "/api/build" && request.method === "GET")
      return cors(request, json(buildInfo));
    if (url.pathname === "/api/devices/me" && request.method === "GET")
      return cors(request, await devices.handle(request, identity));
    return undefined;
  };
  const isDevicePlaying = (id: string) =>
    id === "host"
      ? ["loading", "playing", "paused"].includes(status())
      : live.sources().some((source) => source.deviceId === id) ||
        all().some(
          (playback) =>
            ["loading", "playing", "paused"].includes(
              stateOf(playback).player.status
            ) &&
            (playback.outputs.some((output) => output.deviceId === id) ||
              playback.held?.deviceId === id)
        );
  const handleDeviceSettingsRoute = async (
    request: Request,
    url: URL,
    currentIdentity: () => DeviceIdentity | null,
    playedBy: PlaybackActor | undefined
  ): Promise<Response | undefined> => {
    if (url.pathname === "/api/settings/streamingcommunity")
      return cors(
        request,
        await streamingCommunitySettings.handle(request, currentIdentity)
      );
    if (url.pathname === "/api/settings/startup")
      return cors(request, await startup.handle(request, currentIdentity));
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
      return cors(request, await sound.handle(request, currentIdentity));
    if (/^\/api\/display(?:\/|$)/u.test(url.pathname))
      return cors(
        request,
        await displaySettings(request, currentIdentity, options.nativeDisplay)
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
            playing: isDevicePlaying,
          }
        )
      );
    if (/^\/api\/appearance(?:\/|$)/u.test(url.pathname))
      return cors(request, await appearance.handle(request, currentIdentity));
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
      return cors(request, await devices.handle(request, currentIdentity));
    if (
      /^\/api\/radio\/(?:avoid(?:\/programmes)?|programmes|sources|playlists(?:\/[\w-]{1,80}(?:\/refresh)?)?)$/u.test(
        url.pathname
      )
    )
      return cors(
        request,
        await radioSettings.handle(request, currentIdentity)
      );
    return undefined;
  };
  const handleAutoplayRoute = (
    request: Request,
    url: URL,
    authorize: () => void,
    playedBy: PlaybackActor | undefined
  ) => {
    try {
      authorize();
      const playback = playbacks.get(url.searchParams.get("playback") ?? "");
      const offset = Number(url.searchParams.get("offset") ?? 0);
      if (!playback) throw new ControllerError("Playback changed.", 404);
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
  };
  const handlePlaybackPreviewRoute = async (
    request: Request,
    url: URL,
    authorize: () => void,
    playedBy: PlaybackActor | undefined
  ) => {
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
        async () => {
          const resolvedMedia = await preview?.resolved.media;
          return resolvedMedia?.preview;
        },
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
  };
  const handleDeviceMediaRoute = async (
    request: Request,
    url: URL,
    trusted: boolean,
    authorize: () => void,
    playedBy: PlaybackActor | undefined
  ) => {
    if (url.pathname === "/api/identified-songs") {
      if (!playedBy)
        return cors(request, json({ error: "Pair this device first." }, 401));
      return cors(
        request,
        await songIdentification.handle(request, authorize, playedBy)
      );
    }
    if (/^\/api\/for-later(?:\/|$)/u.test(url.pathname))
      return cors(request, await forLater.handle(request, authorize, playedBy));
    if (/^\/api\/hidden(?:\/|$)/u.test(url.pathname))
      return cors(request, await hidden.handle(request, authorize));
    if (url.pathname === "/api/new")
      return cors(request, await whatsNew.handle(request, authorize));
    if (/^\/api\/saved(?:\/|$)/u.test(url.pathname))
      return cors(request, await saved.handle(request, authorize));
    if (/^\/api\/home(?:\/|$)/u.test(url.pathname)) {
      const pairedAt = playedBy && store.device(playedBy.deviceId)?.createdAt;
      return cors(request, await home.handle(request, authorize, pairedAt));
    }
    if (url.pathname === "/api/autoplay" && request.method === "GET")
      return handleAutoplayRoute(request, url, authorize, playedBy);
    if (url.pathname === "/api/playback-preview")
      return await handlePlaybackPreviewRoute(
        request,
        url,
        authorize,
        playedBy
      );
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
          const playback = playing(url.searchParams.get("playbackId") ?? "");
          if (playback) {
            requireProgramme(playback, playedBy?.deviceId ?? hostId());
            if (mpvPlayback === playback)
              throw new ControllerError("Subtitle files don't work here.", 409);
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
  };
  const identifyWebsocketDevice = (
    token: string,
    trusted: boolean,
    deviceParam: string | null
  ) => {
    const previous = trusted ? null : store.deviceForToken(token);
    if (store.identify(trusted ? null : token, deviceParam)) {
      if (previous) retireDevice(previous.id, previous.name);
      invalidate("devices");
    }
  };
  const resolveApiCaller = (
    request: Request,
    url: URL,
    websocket: boolean,
    upload: boolean
  ) => {
    const token = websocket
      ? (url.searchParams.get("token") ?? "")
      : (request.headers.get("authorization")?.replace(/^Bearer /u, "") ?? "");
    const trusted =
      token === options.hostToken &&
      (!options.managedLan || loopbackPeer(requestPeer(request)));
    if (!trusted && !store.remoteControlEnabled())
      return {
        response: cors(
          request,
          json({ error: REMOTES_OFF(store.installationName()) }, 503)
        ),
      };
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
    if (websocket && !upload)
      identifyWebsocketDevice(token, trusted, url.searchParams.get("device"));
    const caller = identity();
    const callerDeviceId = trusted ? null : (caller?.device?.id ?? null);
    if (!caller || (!trusted && !callerDeviceId))
      return {
        response: cors(
          request,
          json({ error: "Pair this device first." }, 401)
        ),
      };
    return { token, trusted, identity, caller, callerDeviceId };
  };
  const handleDeviceApiRequest = async (
    request: Request,
    url: URL,
    upgrade: Upgrade<SocketData>,
    websocket: boolean,
    trusted: boolean,
    callerDeviceId: string | null,
    identity: () => DeviceIdentity | null
  ) => {
    let on: PlayOutput[] = [];
    try {
      if (!websocket && /\/(?:load|play)$/u.test(url.pathname))
        on = parsePlayOn(url.searchParams.getAll("on"));
    } catch (error) {
      return cors(
        request,
        json(
          { error: error instanceof Error ? error.message : String(error) },
          400
        )
      );
    }
    const playedBy = playingOn(
      playbackActor(callerDeviceId, request.headers.get(tabHeader)),
      on
    );
    const authorize = () => {
      const current = identity();
      if (!current || (!trusted && current.device?.id !== callerDeviceId))
        throw new ControllerError("This device was removed. Pair again.", 401);
    };
    if (
      websocket &&
      buildInfo.packaged &&
      buildKey(buildInfo) !== url.searchParams.get("build")
    )
      return cors(request, json({ error: VERSION_MISMATCH }, 409));
    if (callerDeviceId) store.touchDevice(callerDeviceId);
    if (!websocket) {
      try {
        const settingsResponse = await handleDeviceSettingsRoute(
          request,
          url,
          identity,
          playedBy
        );
        return (
          settingsResponse ??
          (await handleDeviceMediaRoute(
            request,
            url,
            trusted,
            authorize,
            playedBy
          ))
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
      deviceId: callerDeviceId,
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
      return apiPreflight(request, url.pathname);
    const resolved = resolveApiCaller(request, url, websocket, upload);
    if ("response" in resolved) return resolved.response;
    const { token, trusted, identity, caller, callerDeviceId } = resolved;
    if (upload)
      return await handleLiveUpload(
        request,
        url,
        upgrade,
        trusted,
        callerDeviceId ?? hostId(),
        identity
      );
    const early = await handleEarlyApiRoute(
      request,
      url,
      token,
      caller,
      identity
    );
    return (
      early ??
      (await handleDeviceApiRequest(
        request,
        url,
        upgrade,
        websocket,
        trusted,
        callerDeviceId,
        identity
      ))
    );
  });
  const handleSendspinRoute = (
    request: Request,
    audioToken: string | undefined,
    upgrade: Upgrade<SocketData>
  ) => {
    if (!allowed(request, false))
      return json(
        {
          error:
            "This address doesn't work. Open Couch at the address it shows.",
        },
        403
      );
    const host =
      audioToken === options.hostToken && loopbackPeer(requestPeer(request));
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
  };
  const liveMediaEntitled = (
    request: Request,
    sourceId: string,
    playback: Playback | undefined,
    principal: string,
    rendition: LiveRendition
  ) => {
    const peer = requestPeer(request).replace(/^::ffff:/u, "");
    const source = live.source(sourceId);
    if (principal === "core")
      return rendition === "av" && (loopbackPeer(peer) || peer === hostname);
    return !!playback?.outputs.some((output) => {
      if (output.deviceId !== principal) return false;
      const picture = output.picture && !!source?.video,
        hasSound = output.sound && !!source?.audio;
      return playback.synced
        ? picture && rendition === "video"
        : live.relayed(sourceId, principal) &&
            (picture || hasSound) &&
            rendition === liveRendition(picture, hasSound);
    });
  };
  const handleLiveMediaRoute = async (request: Request, pathname: string) => {
    if (!allowed(request, false)) return new Response(null, { status: 403 });
    const [
      sourceId = "",
      playbackId = "",
      principal = "",
      rawRendition = "",
      signature = "",
      file = "",
      ...extra
    ] = pathname.slice("/api/live/media/".length).split("/");
    const rendition = parseLiveRendition(rawRendition);
    const expected = Buffer.from(
        liveSignature(sourceId, playbackId, principal, rawRendition)
      ),
      supplied = Buffer.from(signature);
    const playback = playing(playbackId);
    if (
      extra.length ||
      !rendition ||
      !playback ||
      sourceOf(playback) !== sourceId ||
      expected.length !== supplied.length ||
      !timingSafeEqual(expected, supplied) ||
      !liveMediaEntitled(request, sourceId, playback, principal, rendition)
    )
      return new Response(null, { status: 404 });
    return cors(request, await liveStreams.response(sourceId, file, rendition));
  };
  const saveSocketMovingSound = (socket: Socket<SocketData>) => {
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
  };
  const disconnectSocketPlaybacks = (socket: Socket<SocketData>) => {
    const receiving = new Set(
      all().filter((playback) => live.receivers(playback.id).includes(socket))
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
        playback.outputs.some((output) => output.deviceId === deviceOf(socket))
      )
        offline(playback, deviceOf(socket), playback === brokeOff);
  };
  const handleLiveSignalingMessage = (
    socket: Socket<SocketData>,
    message: string,
    signal: NonNullable<ReturnType<typeof parseLiveSignal>>
  ) => {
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
  };
  const handleUploadFailureMessage = (
    socket: Socket<SocketData>,
    uploadFailure: NonNullable<ReturnType<typeof parseLiveUploadFailed>>
  ) => {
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
    if (!accepted) return;
    const { sourceId, error } = uploadFailure;
    if (live.source(sourceId)?.audioDelivery !== "pcm")
      liveStreams.fail(sourceId, error);
    else {
      sendspin.endSource(sourceId);
      for (const playback of all())
        if (sourceOf(playback) === sourceId) unavailable(playback, error);
      live.upload(sourceId, false);
      live.end(socket, sourceId);
    }
  };
  const resolveObservedPlayerError = (
    player: PlayerState,
    loaded: Extract<PlaybackCommand, { type: "load" }> | undefined,
    playback: Playback | undefined
  ) => {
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
    if (player.status === "error" && limit) player.error = limit;
    else if (refused && refused >= 500 && playback)
      player.error = sourceFailure(playback);
    else if (refused)
      player.error = "The website refused to send this. Try again.";
    return refused;
  };
  const logObservedPlayerError = (
    socket: Socket<SocketData>,
    playback: Playback | undefined,
    player: PlayerState,
    refused: number | undefined
  ) => {
    const echoed =
      playback?.synced &&
      playback.heard?.status === "error" &&
      player.playbackId === playback.heard.playbackId &&
      player.error === playback.heard.error?.slice(0, 300);
    const problem =
      player.status === "error" ? `${player.playbackId} ${player.error}` : "";
    if (!playback || !problem || echoed || failures.get(socket)?.has(problem))
      return;
    logPlaybackError(
      playback.id,
      `on ${nameOf(deviceOf(socket))}`,
      playback.media?.source,
      `${player.error ?? ""}${refused ? ` HTTP ${refused}` : ""}`
    );
    let recorded = failures.get(socket);
    if (!recorded) {
      recorded = new Set();
      failures.set(socket, recorded);
    }
    recorded.add(problem);
  };
  const updateObservedScreen = (
    playback: Playback | undefined,
    socket: Socket<SocketData>,
    player: PlayerState
  ) => {
    const screen = playback?.screens.get(socket);
    if (screen?.playbackId !== player.playbackId) return;
    screen.playing = player.status === "playing" && !player.buffering;
    const started = screen.started || player.status === "playing";
    const error =
      player.status === "error" ? (player.error ?? undefined) : undefined;
    if (started !== screen.started || error !== screen.error) {
      Object.assign(screen, { started, error });
      broadcast();
    }
  };
  const observePlaybackPlayerState = (
    playback: Playback,
    player: PlayerState
  ) => {
    if (playback.synced) {
      if (player.tracks?.some((track) => track.kind === "video")) {
        playback.seen = player;
        observeSynced(playback);
      }
      const heardDuration = playback.heard?.duration;
      if (
        player.playbackId &&
        player.duration !== null &&
        (heardDuration === null || heardDuration === undefined)
      )
        playback.synced.duration(player.playbackId, player.duration);
    } else if (mpvPlayback !== playback) {
      const { cantMix } = stateOf(playback).player;
      playback.session.observe(player);
      if (player.cantMix !== cantMix) level(playback);
    }
  };
  const updateObservedPlayback = (
    playback: Playback | undefined,
    socket: Socket<SocketData>,
    player: PlayerState
  ) => {
    if (!playback) return;
    if (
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
    if (playback.carrying === socket && player.status === "playing")
      playback.session.observe(player);
    observePlaybackPlayerState(playback, player);
  };
  const handlePlayerObservation = (
    socket: Socket<SocketData>,
    player: PlayerState
  ) => {
    socket.data.failedAt =
      player.status === "error"
        ? (socket.data.failedAt ?? Date.now())
        : undefined;
    const loaded = browserLoads.get(socket);
    if (player.playbackId && relaying.get(socket) === player.playbackId) return;
    if (
      player.status === "error" &&
      player.playbackId &&
      loaded?.playbackId === player.playbackId &&
      relayFallback(socket, loaded, player)
    )
      return;
    const playback = all().find(
      (item) =>
        item.renderer === socket ||
        item.carrying === socket ||
        item.screens.has(socket)
    );
    const refused = resolveObservedPlayerError(player, loaded, playback);
    logObservedPlayerError(socket, playback, player, refused);
    updateObservedScreen(playback, socket, player);
    updateObservedPlayback(playback, socket, player);
  };
  const handleAuxiliarySocketMessage = (
    socket: Socket<SocketData>,
    message: string
  ) => {
    if (message === aliveMessage) {
      send(socket, aliveMessage);
      return true;
    }
    const updater = clientUpdates.get(socket);
    if (updater) {
      const reply = parseUpdateReply(message);
      if (reply) {
        updater.receive(reply);
        return true;
      }
    }
    if (remote.receive(socket, message)) return true;
    const uploadFailure = parseLiveUploadFailed(message);
    if (uploadFailure) {
      handleUploadFailureMessage(socket, uploadFailure);
      return true;
    }
    const unreachable = parseLiveFailed(message);
    if (unreachable) {
      let peer;
      try {
        peer = live.unreachable(socket, unreachable.peerId);
      } catch {
        socket.close(1008, "No permission for that live peer.");
        return true;
      }
      liveFailed(peer, unreachable.error);
      return true;
    }
    const behind = parseBehind(message);
    if (behind) {
      const before = behindOf.get(socket);
      behindOf.set(socket, behind);
      if (before?.picture !== behind.picture || before?.sound !== behind.sound)
        devicesChanged([deviceOf(socket)]);
      return true;
    }
    const player = parsePlayer(message);
    if (player) {
      handlePlayerObservation(socket, player);
      return true;
    }
    return false;
  };
  const validateGuardedRemoteCommand = (
    deviceId: string,
    guardedTarget: string,
    action: Action
  ) => {
    if (selected(deviceId) !== guardedTarget)
      throw new Error("Remote moved to another TV. Choose this one again.");
    requireControl(guardedTarget, deviceId);
    if (!tvSocket(guardedTarget))
      throw new Error("The TV isn't connected. Try again when it's back.");
    if (
      (action.type === "volume" ||
        action.type === "mute" ||
        action.type === "navigate" ||
        action.type === "text") &&
      action.deviceId &&
      action.deviceId !== guardedTarget
    )
      throw new Error("Remote moved to another TV. Choose this one again.");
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
  };
  const resolvePlayLiveCandidates = (
    source: LiveSource,
    playNow: boolean,
    target: string,
    publisher: string | undefined,
    deviceId: string
  ) => {
    const sharedBy = all().filter(
      (item) =>
        sourceOf(item) === source.id && active(stateOf(item).player.status)
    );
    const receiving = sharedBy.filter((item) => item.outputs.length),
      waiting = sharedBy.findLast((item) => !item.outputs.length);
    const soleReceiver = receiving.length === 1 ? receiving[0] : undefined;
    const viewable =
      playNow && target === publisher
        ? soleReceiver?.outputs.find((one) => shares(one.deviceId, deviceId))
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
    return { waiting, there, joining };
  };
  const createFreshLivePlayback = (
    source: LiveSource,
    action: Extract<Action, { type: "playLive" }>,
    deviceId: string,
    playedBy: PlaybackActor | undefined,
    target: string,
    output: Output,
    publisher: string | undefined,
    usable: (one: Output) => boolean
  ) => {
    requireReplacement(target, deviceId);
    const mix = memberOf(target),
      outputs = (
        action.deviceId ? [output] : mix ? mixOf(mix) : [output]
      ).filter((one) => one.deviceId !== publisher);
    if (outputs.length && !outputs.some(usable))
      throw new Error(`${nameOf(target)} doesn't let others play this there.`);
    if (
      outputs.length &&
      !outputs.some((one) => usable(one) && newest(one.deviceId))
    )
      throw new Error(`${nameOf(target)} is offline.`);
    const resumes =
      !!action.deviceId &&
      source.intent === "live" &&
      !!mix &&
      intentOf(mix) === "live";
    const playback = resumes
      ? createPlayback()
      : own(
          playingOn(
            playedBy,
            action.deviceId ? [{ deviceId: action.deviceId }] : []
          ),
          source
        );
    if (resumes) playback.createdFor = playedBy;
    return { playback, resumes };
  };
  const enqueueFreshLivePlayback = async (
    entering: Playback,
    source: LiveSource,
    action: Extract<Action, { type: "playLive" }>,
    playNow: boolean,
    resumes: boolean,
    output: Output,
    deviceId: string,
    authorize: () => void,
    playedBy: PlaybackActor | undefined,
    select: (shown: Playback) => void
  ) => {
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
          ...(action.placement ? { placement: action.placement } : {}),
        },
        () => {
          authorize();
          if (live.source(source.id) !== source)
            throw new Error("That isn't shared anymore.");
          if (source.intent !== "live") requirePlayback(entering, deviceId);
        },
        playedBy
      );
    } finally {
      entering.entered = undefined;
    }
  };
  const joinExistingLivePlayback = async (
    playback: Playback,
    source: LiveSource,
    target: string,
    output: Output,
    usable: (one: Output) => boolean,
    deviceId: string,
    authorize: () => void
  ) => {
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
  };
  const handlePlayLiveAction = async (
    action: Extract<Action, { type: "playLive" }>,
    deviceId: string,
    authorize: () => void,
    playedBy: PlaybackActor | undefined
  ) => {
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
    const { waiting, there, joining } = resolvePlayLiveCandidates(
      source,
      playNow,
      target,
      publisher,
      deviceId
    );
    if (playNow) {
      requireControl(target, deviceId);
      requireOutput(output, deviceId);
    }
    if (joining.length > 1)
      throw new ControllerError(
        `${liveTitle(source)} plays in several places. Open one in Playing now and switch on ${nameOf(target)} in Devices.`,
        409
      );
    let playback: Playback;
    let fresh = false,
      resumes = false;
    if (there) playback = there;
    else if (joining[0]) {
      playback = joining[0];
      await joinExistingLivePlayback(
        playback,
        source,
        target,
        output,
        usable,
        deviceId,
        authorize
      );
    } else if (playNow && target === publisher && waiting) {
      playback = waiting;
      authorizePlayback(playback, authorize, deviceId)();
      choose(playback, source.deviceId);
    } else if (playNow) {
      fresh = true;
      ({ playback, resumes } = createFreshLivePlayback(
        source,
        action,
        deviceId,
        playedBy,
        target,
        output,
        publisher,
        usable
      ));
    } else {
      fresh = true;
      playback = mediaPlayback(playedBy, false);
    }
    const select = (shown: Playback) => {
      remoteControllers.delete(deviceId);
      look(deviceId, shown);
    };
    if (there && live.relayed(source.id, target) && bufferFailed(there)) {
      there.bufferFailure = undefined;
      there.session.reload();
    }
    if (!fresh && playNow) {
      select(playback);
      broadcast([deviceId]);
    }
    if (fresh) {
      await enqueueFreshLivePlayback(
        playback,
        source,
        action,
        playNow,
        resumes,
        output,
        deviceId,
        authorize,
        playedBy,
        select
      );
      if (playNow) reconcile(playback);
    }
    return playback;
  };
  const handleRemoveLiveListener = (
    socket: Socket<SocketData>,
    action: Extract<Action, { type: "removeLiveListener" }>,
    authorize: () => void
  ) => {
    authorize();
    if (
      socket.data.deviceId &&
      store.device(socket.data.deviceId)?.role !== "administrator"
    )
      throw new ControllerError(ADMIN_ONLY, 403);
    const playback = playbacks.get(action.playbackId);
    const sourceId =
      playback && intentOf(playback) === "live"
        ? sourceOf(playback)
        : undefined;
    if (
      !playback ||
      !sourceId ||
      !playback.outputs.some((output) => output.deviceId === action.deviceId)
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
    return playback;
  };
  const handleLiveCommand = async (
    socket: Socket<SocketData>,
    action: Action,
    deviceId: string,
    authorize: () => void,
    playedBy: PlaybackActor | undefined
  ): Promise<{ handled: boolean; playback?: Playback }> => {
    if (action.type === "publishLive") {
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
      return { handled: true };
    }
    if (action.type === "updateLiveMetadata") {
      const source = live.updateMetadata(
        socket,
        action.sourceId,
        action.metadata
      );
      sendspin.updateSource(source);
      return { handled: true };
    }
    if (action.type === "removeLiveListener")
      return {
        handled: true,
        playback: handleRemoveLiveListener(socket, action, authorize),
      };
    if (action.type === "leave") {
      const playback = named(action.playbackId);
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
      return { handled: true, playback };
    }
    if (action.type === "endLive") {
      live.end(socket, action.sourceId);
      return { handled: true };
    }
    if (action.type === "playLive")
      return {
        handled: true,
        playback: await handlePlayLiveAction(
          action,
          deviceId,
          authorize,
          playedBy
        ),
      };
    return { handled: false };
  };
  const applyCompressorUpdate = (
    target: Playback,
    playbackId: string,
    settings: CompressorSettings,
    media: MediaSource | undefined
  ) => {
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
        playbackId,
        settings,
      });
    broadcast();
  };
  const handleCompressorCommand = async (
    action: Extract<Action, { type: "compressor" }>,
    deviceId: string,
    authorize: () => void
  ) => {
    const target = lookedAt(deviceId);
    if (!target || stateOf(target).player.playbackId !== action.playbackId)
      throw new Error("This isn't playing anymore.");
    const permitted = authorizePlayback(target, authorize, deviceId);
    permitted();
    if (sourceOf(target))
      throw new Error("Compressor doesn't work with what a device shares.");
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
    applyCompressorUpdate(target, action.playbackId, settings, media);
  };
  const applyFxUpdate = (
    target: Playback,
    playbackId: string,
    settings: FxSettings,
    media: MediaSource | undefined
  ) => {
    store.playback(target.id).saveFx(settings);
    target.fx = settings;
    if (target.loaded) target.loaded.fx = settings;
    if (media) target.session.reload(media);
    else if (target.synced) reconcile(target);
    else
      sendPlayer(target, {
        type: "fx",
        playbackId,
        settings,
      });
    broadcast();
  };
  const handleFxCommand = async (
    action: Extract<Action, { type: "fx" }>,
    deviceId: string,
    authorize: () => void
  ) => {
    const target = lookedAt(deviceId);
    if (!target || stateOf(target).player.playbackId !== action.playbackId)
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
    if (target.fxEdits === edit)
      applyFxUpdate(target, action.playbackId, settings, media);
  };
  const handleSoloCommand = async (
    target: Playback,
    action: Extract<Action, { type: "solo" }>,
    deviceId: string,
    permitted: () => void
  ) => {
    requireControl(action.deviceId, deviceId);
    const mayPlay = outputFor(action.deviceId, deviceId);
    const output = {
      ...mayPlay,
      picture:
        mayPlay.picture &&
        (!target.outputs.length || target.outputs.some((one) => one.picture)),
    };
    if (!output.picture && !output.sound)
      throw new ControllerError(
        `${nameOf(action.deviceId)} doesn't let others use its speakers.`,
        403
      );
    const exclusive = () => {
      permitted();
      const kept = target.outputs.filter(
        (item) => item.deviceId !== action.deviceId && !allows(item, deviceId)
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
    const firstOutput = target.outputs[0];
    if (firstOutput && !left.length) {
      if (output.sound && !firstOutput.sound)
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
  };
  const handleOutputCommand = async (
    target: Playback,
    action: Extract<Action, { type: "output" }>,
    deviceId: string,
    permitted: () => void
  ) => {
    if (
      (action.picture || action.level) &&
      !target.outputs.some((output) => output.deviceId === action.deviceId)
    )
      requireReplacement(action.deviceId, deviceId);
    if (action.picture !== undefined)
      requireOutput(
        { deviceId: action.deviceId, picture: true, sound: false },
        deviceId
      );
    if (action.picture || action.level)
      requireReceiver(target, action.deviceId);
    if (action.delay !== undefined) requireOutputDelay(target, action.deviceId);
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
        sound: action.level === undefined ? undefined : action.level > 0,
        delay: action.delay,
      },
      permitted,
      deviceId
    );
    if (action.level) unsilence(target, deviceId);
  };
  const handleOutputArrangementCommand = async (
    action: Extract<Action, { type: "solo" | "allSpeakers" | "output" }>,
    deviceId: string,
    authorize: () => void
  ) => {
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
    if (action.type === "solo")
      await handleSoloCommand(target, action, deviceId, permitted);
    else if (action.type === "allSpeakers")
      setTrim(target, action.level, deviceId);
    else await handleOutputCommand(target, action, deviceId, permitted);
  };
  const authorizeVolumeMute = (
    action: Extract<Action, { type: "volume" | "mute" }>,
    deviceId: string,
    authorize: () => void
  ) => {
    const remoteVolume =
      action.deviceId &&
      remoteControllers.has(deviceId) &&
      selected(deviceId) === action.deviceId
        ? action.deviceId
        : undefined;
    return () => {
      authorize();
      if (remoteVolume) {
        if (
          !remoteControllers.has(deviceId) ||
          selected(deviceId) !== remoteVolume ||
          action.deviceId !== remoteVolume
        )
          throw new Error("Remote moved to another TV. Choose this one again.");
        requireControl(remoteVolume, deviceId);
        if (!tvSocket(remoteVolume))
          throw new Error("The TV isn't connected. Try again when it's back.");
      }
      if (
        action.deviceId &&
        lockedByLive(deviceId, action.deviceId) &&
        remoteVolume !== action.deviceId
      )
        throw new ControllerError(LIVE_AUDIENCE_ONLY, 403);
    };
  };
  const handleVolumeMuteCommand = async (
    socket: Socket<SocketData>,
    action: Extract<Action, { type: "volume" | "mute" }>,
    deviceId: string,
    authorize: () => void
  ) => {
    const permitted = authorizeVolumeMute(action, deviceId, authorize);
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
      const trimmedTarget =
        target &&
        targets.some((id) => inSound(id) && trimOf(target, id) !== 100)
          ? target
          : undefined;
      if (trimmedTarget)
        authorizePlayback(trimmedTarget, authorize, deviceId)();
      const movedBy = action.moving && !trimmedTarget ? socket : undefined;
      await setVolume(
        targets,
        action.volume,
        permitted,
        deviceId,
        movedBy,
        target
      );
      if (trimmedTarget) setTrim(trimmedTarget, 100, deviceId);
    } else if (action.type === "volume") {
      const movedBy = action.moving && socket;
      await setVolume(targets, action.volume, permitted, deviceId, movedBy);
      if (action.volume > 0 && targets.some(inSound))
        unsilence(target, deviceId);
    } else {
      const unmuted = action.muted
        ? []
        : targets.filter((id) => soundOf(id).muted);
      for (const id of targets)
        // oxlint-disable-next-line no-await-in-loop -- sets one device after another, and none after one that was refused
        await setSound(id, { muted: action.muted }, permitted, deviceId);
      if (unmuted.some(inSound)) unsilence(target, deviceId);
    }
  };
  const handleDevicePreferenceCommand = (
    socket: Socket<SocketData>,
    action: Action,
    deviceId: string,
    authorize: () => void
  ) => {
    if (action.type === "saveGroup" || action.type === "removeGroup") {
      authorize();
      if (action.type === "saveGroup") store.saveGroup(action.group);
      else store.removeGroup(action.id);
      broadcast();
      return true;
    }
    if (action.type === "askEveryDevice") {
      authorize();
      if (
        socket.data.deviceId &&
        store.device(socket.data.deviceId)?.role !== "administrator"
      )
        throw new ControllerError(ADMIN_ONLY, 403);
      store.saveAskEveryDevice(action.enabled);
      common.askEveryDevice = action.enabled;
      broadcast();
      return true;
    }
    if (action.type === "sharing") {
      if (socket.data.deviceId) {
        shared.set(socket.data.deviceId, {
          audio: action.sharing.audio,
          video: action.sharing.video,
        });
        applyConsent();
      }
      return true;
    }
    if (action.type === "screenQuality") {
      socket.data.quality = action.quality;
      broadcast();
      return true;
    }
    if (action.type === "selectPlayback") {
      const picked = playbacks.get(action.playbackId);
      if (picked) requirePlayback(picked, deviceId);
      if (!picked || !isRunning(picked))
        throw new Error("That isn't playing anymore.");
      remoteControllers.delete(deviceId);
      look(deviceId, picked);
      broadcast();
      return true;
    }
    if (action.type === "playsOn") {
      authorize();
      if (action.deviceId) {
        requireControl(action.deviceId, deviceId);
        if (!newest(action.deviceId))
          throw new Error(`${nameOf(action.deviceId)} is offline.`);
      }
      savePlaysOn(deviceId, action.deviceId);
      broadcast();
      return true;
    }
    return false;
  };
  const handleTvRemoteCommand = async (
    socket: Socket<SocketData>,
    action: Action,
    deviceId: string
  ) => {
    if (action.type === "control") {
      if (action.deviceId === null) releaseRemote(socket);
      else {
        requireControl(action.deviceId, deviceId);
        if (!tvSocket(action.deviceId))
          throw new Error("The TV isn't connected. Try again when it's back.");
        const windows =
          remoteControllers.get(deviceId) ??
          new Map<Socket<SocketData>, string>();
        windows.delete(socket);
        windows.set(socket, action.deviceId);
        remoteControllers.set(deviceId, windows);
      }
      broadcast();
      return true;
    }
    if (action.type === "navigate" || action.type === "text") {
      const target = action.deviceId ?? selected(deviceId);
      requireControl(target, deviceId);
      if (action.deviceId && selected(deviceId) !== target)
        throw new Error("Remote moved to another TV. Choose this one again.");
      const tv = tvSocket(target);
      if (!tv)
        throw new Error("The TV isn't connected. Try again when it's back.");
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
      return true;
    }
    return false;
  };
  const handleRemoteAndAudioCommand = async (
    socket: Socket<SocketData>,
    action: Action,
    deviceId: string,
    authorize: () => void
  ) => {
    if (await handleTvRemoteCommand(socket, action, deviceId)) return true;
    if (action.type === "compressor") {
      await handleCompressorCommand(action, deviceId, authorize);
      return true;
    }
    if (action.type === "fx") {
      await handleFxCommand(action, deviceId, authorize);
      return true;
    }
    if (action.type === "tone") {
      if (lockedByLive(deviceId, action.deviceId))
        throw new ControllerError(LIVE_AUDIENCE_ONLY, 403);
      await setTone(
        action.deviceId,
        { bass: action.bass, treble: action.treble },
        authorize,
        deviceId
      );
      return true;
    }
    if (action.type === "inSync") {
      const target = addressed(action.playbackId, deviceId);
      authorizePlayback(target, authorize, deviceId)();
      requireAction(target, action, deviceId);
      store.playback(target.id).saveInSync(action.inSync);
      target.inSync = action.inSync;
      reconcile(target);
      broadcast();
      return true;
    }
    if (action.type === "arrange") {
      const target = addressed(action.playbackId, deviceId);
      const permitted = authorizePlayback(target, authorize, deviceId);
      permitted();
      requireAction(target, action, deviceId);
      await arrange(target, action.outputs, permitted, deviceId);
      return true;
    }
    if (
      action.type === "solo" ||
      action.type === "allSpeakers" ||
      action.type === "output"
    ) {
      await handleOutputArrangementCommand(action, deviceId, authorize);
      return true;
    }
    if (action.type === "volume" || action.type === "mute") {
      await handleVolumeMuteCommand(socket, action, deviceId, authorize);
      return true;
    }
    return false;
  };
  const resolveSessionPlayback = (
    action: Action,
    deviceId: string,
    playedBy: PlaybackActor | undefined,
    remoteTarget: string | undefined
  ) => {
    if (remoteTarget && action.type !== "enqueue" && !servedBy(remoteTarget))
      throw new Error("Nothing plays on the TV now.");
    let playback =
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
      playback = all().find((item) => item.session.canRestore(action.token));
    if (action.type === "unqueue") {
      const taken = new Set(action.entryIds);
      playback = all().find((item) =>
        stateOf(item).queue.some((entry) => taken.has(entry.id))
      );
    }
    return (
      playback ??
      (action.type === "enqueue"
        ? mediaPlayback(playedBy, !!action.playNow)
        : action.type === "preferences"
          ? (lookedAt(deviceId) ?? createPlayback())
          : viewed(playedBy))
    );
  };
  const abortRemovedInspections = (playback: Playback, action: Action) => {
    if (action.type === "clearUpNext") {
      const state = stateOf(playback);
      for (const entry of state.queue.slice(queueCursorIndex(state) + 1))
        inspections.get(entry.id)?.abort();
    }
    if (action.type === "unqueue")
      for (const id of action.entryIds) inspections.get(id)?.abort();
    if (action.type === "remove") {
      inspections.get(action.entryId)?.abort();
      return stateOf(playback).queue.find(
        (entry) => entry.id === action.entryId
      )?.title;
    }
    return undefined;
  };
  const finishSessionPlaybackAction = (
    playback: Playback,
    action: Action,
    deviceId: string,
    wasEmpty: boolean,
    inView: boolean
  ) => {
    let removal: SessionState["queueRemoval"];
    if (
      action.type === "stop" ||
      ((action.type === "remove" || action.type === "clearUpNext") &&
        !stateOf(playback).queue.length)
    ) {
      if (action.type !== "stop") removal = stateOf(playback).queueRemoval;
      if (inView && !views.has(deviceId) && !remoteControllers.has(deviceId)) {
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
    return removal;
  };
  const handleSessionPlaybackCommand = async (
    socket: Socket<SocketData>,
    action: Action,
    deviceId: string,
    playedBy: PlaybackActor | undefined,
    remoteTarget: string | undefined,
    authorize: () => void
  ) => {
    const playback = resolveSessionPlayback(
      action,
      deviceId,
      playedBy,
      remoteTarget
    );
    const permitted = authorizePlayback(
      playback,
      () => {
        authorize();
        if (!remoteTarget) return;
        if (selected(deviceId) !== remoteTarget)
          throw new Error("Remote moved to another TV. Choose this one again.");
        requireControl(remoteTarget, deviceId);
        if (!tvSocket(remoteTarget))
          throw new Error("The TV isn't connected. Try again when it's back.");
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
    const removed = abortRemovedInspections(playback, action);
    const wasEmpty =
      action.type === "restoreRemoved" && !stateOf(playback).queue.length;
    const inView = lookedAt(deviceId) === playback;
    if (action.type === "holdSpeed") {
      if (socket.data.speedHold?.playbackId !== action.playbackId) {
        const previous = socket.data.speedHold;
        delete socket.data.speedHold;
        previous?.release();
        socket.data.speedHold = playback.session.holdSpeed(action.playbackId);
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
      if (action.type === "pause" && !action.paused) await playback.resuming;
    }
    const removal = finishSessionPlaybackAction(
      playback,
      action,
      deviceId,
      wasEmpty,
      inView
    );
    return { playback, removed, removal };
  };
  const emitCommandNotice = (
    playback: Playback,
    action: Action,
    playedBy: PlaybackActor,
    removed: string | undefined
  ) => {
    const titleOf = (entryId: string) =>
      stateOf(playback).queue.find((entry) => entry.id === entryId)?.title;
    const added = "playNow" in action && action.playNow ? "played" : "queued";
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
    if (label) playback.session.notice(playedBy, `${playedBy.name} ${label}`);
  };
  const dispatchSocketCommand = async (
    socket: Socket<SocketData>,
    action: Action,
    deviceId: string,
    playedBy: PlaybackActor | undefined,
    remoteTarget: string | undefined,
    explicitPlayOn: PlayOutput[] | undefined,
    authorize: () => void
  ): Promise<{
    closed?: boolean;
    playback?: Playback;
    removed?: string;
    removal?: SessionState["queueRemoval"];
  }> => {
    if (action.type === "holdSpeed" && !action.held) {
      if (socket.data.speedHold?.playbackId === action.playbackId) {
        const { release: letGo } = socket.data.speedHold;
        delete socket.data.speedHold;
        letGo();
      }
      return {};
    }
    const enqueued = enqueueMedia(
      action,
      authorize,
      playedBy,
      explicitPlayOn ? undefined : remoteTarget
    );
    if (enqueued) {
      await enqueued;
      return closed ? { closed: true } : { playback: lookedAt(deviceId) };
    }
    if (handleDevicePreferenceCommand(socket, action, deviceId, authorize))
      return {};
    const liveResult = await handleLiveCommand(
      socket,
      action,
      deviceId,
      authorize,
      playedBy
    );
    if (liveResult.handled) return { playback: liveResult.playback };
    if (await handleRemoteAndAudioCommand(socket, action, deviceId, authorize))
      return {};
    return await handleSessionPlaybackCommand(
      socket,
      action,
      deviceId,
      playedBy,
      remoteTarget,
      authorize
    );
  };
  const resolveSocketCommandContext = (
    socket: Socket<SocketData>,
    command: ReturnType<typeof parseCommand>
  ) => {
    const action = byItem(command.action);
    const explicitPlayOn =
      "playNow" in action && action.playNow
        ? ("outputs" in action && action.outputs) ||
          (action.deviceId ? [{ deviceId: action.deviceId }] : undefined)
        : undefined;
    const playedBy = playingOn(
      playbackActor(socket.data.deviceId, socket.data.tab),
      explicitPlayOn
    );
    const deviceId = deviceOf(socket);
    const guardedTarget = command.targetDeviceId;
    const remoteTarget =
      guardedTarget ??
      (remoteControllers.has(deviceId) && !explicitPlayOn
        ? selected(deviceId)
        : undefined);
    const releasing = action.type === "holdSpeed" && !action.held;
    return {
      action,
      explicitPlayOn,
      playedBy,
      deviceId,
      guardedTarget,
      remoteTarget,
      releasing,
    };
  };
  const handleSocketCommand = async (
    socket: Socket<SocketData>,
    command: ReturnType<typeof parseCommand>
  ) => {
    let result: ServerMessage = {
      type: "result",
      requestId: command.requestId,
      ok: true,
    };
    let playedBy: PlaybackActor | undefined;
    try {
      const ctx = resolveSocketCommandContext(socket, command);
      playedBy = ctx.playedBy;
      if (ctx.guardedTarget && !ctx.releasing)
        validateGuardedRemoteCommand(
          ctx.deviceId,
          ctx.guardedTarget,
          ctx.action
        );
      const outcome = await dispatchSocketCommand(
        socket,
        ctx.action,
        ctx.deviceId,
        playedBy,
        ctx.remoteTarget,
        ctx.explicitPlayOn,
        socket.data.authorize
      );
      if (outcome.closed) return;
      if (outcome.removal !== undefined)
        result = { ...result, removal: outcome.removal };
      if (playedBy && outcome.playback && playbacks.has(outcome.playback.id))
        emitCommandNotice(
          outcome.playback,
          ctx.action,
          playedBy,
          outcome.removed
        );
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
  };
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
      const audioToken = audioSendspinToken(request, pathname);
      if (audioToken || pathname === "/sendspin")
        return handleSendspinRoute(request, audioToken, upgrade);
      if (
        request.method === "GET" &&
        /^\/api\/subtitles\/[\w-]+\.vtt$/u.test(pathname)
      )
        return subtitles.serve(new URL(request.url));
      if (request.method === "GET" && pathname.startsWith("/api/relay/"))
        return allowed(request, false)
          ? passThrough.serve(request)
          : new Response(null, { status: 403 });
      if (request.method === "GET" && pathname.startsWith("/api/live/media/"))
        return await handleLiveMediaRoute(request, pathname);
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
        logLine(`device online ${nameOf(deviceOf(socket))}`);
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
          logLine(`device offline ${nameOf(deviceOf(socket))}`);
        remote.close(socket);
        clientUpdates.get(socket)?.close();
        clientUpdates.delete(socket);
        if (closed) return;
        saveSocketMovingSound(socket);
        try {
          socket.data.speedHold?.release();
        } catch {}
        releaseRemote(socket);
        const next = newest(deviceOf(socket));
        if (next) store.saveDeviceTv(deviceOf(socket), next.data.tv);
        disconnectSocketPlaybacks(socket);
        devicesChanged([deviceOf(socket)]);
        if (socket.data.deviceId)
          void options
            .nativeBluetooth?.({ op: "cancel", owner: socket.data.deviceId })
            .catch(() => undefined);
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
          handleLiveSignalingMessage(socket, message, signal);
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
        if (handleAuxiliarySocketMessage(socket, message)) return;
        let command;
        try {
          command = parseCommand(message);
        } catch {
          socket.close(1008, "Couch can't play this.");
          return;
        }
        await handleSocketCommand(socket, command);
      },
    },
  };
  const server = await serve({ ...serveOptions, tls: await tls() });

  const port = server.port;
  const origin = urlFor(
    hostname === "0.0.0.0" || hostname === "::" ? "127.0.0.1" : hostname,
    port
  );
  const { local, allowedHosts, allowedOrigins, urls, connectionUrls } =
    buildInitialOrigins(
      hostname,
      port,
      origin,
      !!options.managedLan,
      addresses,
      lanAddresses,
      advertised
    );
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
            logFailure("Couch: live address discovery is unavailable.", error);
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
