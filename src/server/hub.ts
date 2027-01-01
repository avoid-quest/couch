import { Predicate } from "effect";
import { createLocalRelay } from "./live-relay";
import { parseLiveRelay } from "./live-ice";
import {
  ADMIN_ONLY,
  LIVE_AUDIENCE_ONLY,
  NO_LONGER_ADMIN,
  REMOTES_OFF,
  STORAGE_ERROR,
  VERSION_MISMATCH,
} from "./messages";
import { createLanListener, httpOrigin, loopbackPeer, secureOrigin } from "./lan-listener";
import { certificate } from "./certificate";
import { systemLanNames } from "./lan-name";
import { lanInterfacePriorities } from "./lan-interfaces";
import { createStreamingCommunitySettings } from "./streamingcommunity-settings";
import { healStreamingCommunityOrigin } from "./streamingcommunity";
import { createStartup } from "./startup";
import {
  afterResponse,
  requestPeer,
  serve,
  type Listener,
  type Socket,
  type Upgrade,
} from "./http";
import { createFrontend } from "./frontend";
import { createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { SecureRandom } from "effect/crypto";
import { hostname as machineName, networkInterfaces } from "node:os";
import { dirname, join } from "node:path";
import { isIP } from "node:net";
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
import type { WatchingProfile } from "../shared/viewing";
import {
  providerForUrl,
  providerNames,
  spotifyLink,
  type ProviderId,
  type ProviderPage,
  type VideoQuality,
} from "../shared/providers";
import { audioExtensions, episodeSeries } from "../shared/media";
import { createSession, type MediaSource } from "./session";
import { createAppearance } from "./appearance";
import { openStore, type ProgressSnapshot } from "./store";
import {
  parseCommand,
  parseLiveFailed,
  parseBehind,
  parseLiveSignal,
  parseLiveUploadFailed,
  parsePlayer,
} from "./validation";
import { createLiveInputs } from "./live-input";
import { createForwarder } from "./live-forward";
import { createAirPlay } from "./airplay";
import { AIRPLAY_PUBLISHER, heldOutOf, liveTitle, type LiveSource } from "../shared/live-input";
import { serveLiveStun } from "./live-stun";
import { createLiveStreams, type LiveRendition } from "./live-stream";
import { createContinue } from "./continue";
import { createContinuationResolver, nextEpisode } from "./continuation";
import { seriesOfEntry } from "./series";
import { createRadio } from "./radio";
import { freshRadioProgramme } from "../shared/radio";
import { editOf, type SessionPart } from "../shared/session-parts";
import { createRadioProgramme } from "./radio-programme";
import { createSongIdentification } from "./identify-song";
import { createRadioSettings } from "./radio-settings";
import { createCatalog, type Viewing } from "./catalog";
import { createProviderMetadata, providerMetadata } from "./provider-metadata";
import { playbackMediaId, ViewingError } from "./progress";
import { inspectWebMedia, resolveWebMedia } from "./web-media";
import { playbackPreviewResponse } from "./playback-preview";
import { hlsPreview } from "./hls-preview";
import { logMediaDiagnostic, mediaAddress } from "./media-diagnostics";
import { createProviders, loadProviderList, startProviderList } from "./providers";
import { createSubtitles, subtitleSizeLimit } from "./subtitles";
import { artworkResponse, currentPicture } from "./artwork";
import { createPassThrough } from "./pass-through";
import { createRepacks } from "./ts-repack";
import { createForLater } from "./for-later";
import { createHidden } from "./hidden";
import { TOO_LATE } from "../shared/undo";
import { createSaved, type Take } from "./saved";
import { savedDomains } from "../shared/saved";
import { createHome } from "./home";
import { createNewest } from "./newest";
import { createOftenPlayed } from "./often-played";
import { createPlaylists } from "./playlists";
import { queueCursorIndex, upcomingQueue } from "../shared/queue";
import { parsePlayOn, tabHeader, type PlayOutput } from "../shared/play-on";
import {
  ControllerError,
  createDevices,
  json,
  settingField,
  failure,
  errorAnswer,
} from "./devices";
import { createTvPairing } from "./tv-pairing";
import type { DeviceIdentity } from "../shared/devices";
import { defaultDeviceSharing, type DeviceSharing } from "../shared/device-sharing";
import { buildInfo } from "./build-info";
import { buildKey } from "../shared/build";
import { createTvRemote } from "./remote";
import { createGuide } from "./iptv";

import { createSoundRouting, soundRaised } from "./sound-routing";
import { createMpv } from "./mpv";
import { bluetoothSettings } from "./bluetooth";
import type { BluetoothAction, BluetoothState } from "../shared/bluetooth";
import { createSound } from "./sound";
import { displaySettings } from "./display-settings";
import { updateSettings } from "./updates-settings";
import { createNativeUpdates } from "./updates-native";
import { createReleaseHistory } from "./release-notes";
import type { HelperUpdates } from "../shared/helper-updates";
import type { UpdateAction, UpdateState, UpdateTarget } from "../shared/app-bridge";
import { createSendspin, type SyncedLoad } from "./sendspin";
import { sendspinGroup } from "./sendspin-group";
import { audioInput, createSourcePreparation, prepareSource } from "./source-preparation";
import { SongRecognitionError } from "./song-recognition";
import { lookupPublic, PublicNetworkError } from "./public-network";
import { positionAt } from "@avoid.quest/media/sync";
import { pickImage } from "@avoid.quest/sources";
import {
  playbackActionAllowed,
  playbackControls,
  playbackDelivery,
} from "../shared/playback-policy";
import { logPlaybackError, safePlaybackError } from "./playback-log";
import { reportPlaybackFailure } from "./sentry";
import { UnavailableError } from "./media-errors";
import type { DisplayAction, DisplayState } from "../shared/display";
import type { CompressorSettings } from "@avoid.quest/media/effects";
import { fxActive, type FxSettings } from "../shared/fx";
import { heldBack, type Tone } from "../shared/tone";
import { directUploadHeader } from "../shared/capture";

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
  helperUpdates?: { read(): Promise<HelperUpdates>; check(): Promise<HelperUpdates> };
  /** Main saves TV mode and restarts the app after replying. */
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
  !/^\d+(?:\.\d+)*$/.test(domain) &&
  domain
    .split(".")
    .every((label) => label.length <= 63 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label));
const originDomainUrl = (value: string, port: number, legacy = false) => {
  const match = /^(?:http:\/\/)?([a-z0-9-]+(?:\.[a-z0-9-]+)*)(?::(\d{1,5}))?\/?$/i.exec(value);
  if (
    !match ||
    !validOriginDomain(match[1]!.toLowerCase()) ||
    (match[2] && ![80, port].includes(Number(match[2])))
  )
    throw new ControllerError(
      "Enter an HTTP hostname, optionally with Couch's port, without a path.",
    );
  const url = new URL(
    `http://${match[1]!.toLowerCase()}${match[2] ? `:${match[2]}` : legacy ? `:${port}` : ""}`,
  );
  if (url.hostname !== match[1]!.toLowerCase())
    throw new ControllerError("Enter a DNS hostname for this computer.");
  return url.origin;
};
// Safari breaks off what a page loads as soon as someone reloads it, and the page still tells of it: an error this soon
// before its end is not the item's. On a busy Mac a page took up to 2.6 s to go.
const LEAVING_MS = 5_000;
// vp9: the tab's engine is Chromium, which plays YouTube's VP9 (#644 ticket 1); others get H.264.
// origin and userAgent: what the tab sends when it fetches a source (Pass-through, #644 ticket 7).
// sendspin: this tab plays its Device's synced sound (#644 ticket 10), or follows its clock for a picture (ticket 11).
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
  /** Which of the second's moments is this page's to hear of others, and whether there is something to hear. */
  moment: number;
  waits?: boolean;
  sendspin?: string;
  /** Since when its player says that it failed. */
  failedAt?: number;
  speedHold?: { playbackId: string; release: () => void };
  signaling?: {
    window: number;
    count: number;
    bytes: number;
    peers: Map<string, { descriptions: number; candidates: number }>;
  };
};
const providerListEntries = (page: ProviderPage, quality?: VideoQuality): QueueEntry[] =>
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
    throw new Error("The private host token must contain at least 32 characters.");
  if (options.allowLanHttp && !options.managedLan)
    throw new Error("HTTP compatibility requires the managed LAN listener.");
  const suggestedNames =
    options.managedLan && options.advertisedUrls === undefined ? await systemLanNames() : [];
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
          /[\s\\]/.test(value)
        )
          throw new Error(
            "Advertised LAN addresses must be HTTP or HTTPS origins without credentials or paths.",
          );
        return url.origin;
      });
  const store = openStore(options.databasePath, options.remoteControlEnabled ?? true);
  let allowLanHttp = store.allowLanHttp() ?? options.allowLanHttp ?? false;
  let savedRelay = store.liveRelay();
  const localRelay = createLocalRelay({
    executable: options.relayExecutable,
    enabled: !!options.managedLan && store.localRelayEnabled(),
    changed: () => publishIce(),
  });
  const externalRelay = () => (savedRelay === undefined ? (options.liveTurn ?? null) : savedRelay);
  const liveRelay = () => (localRelay.state().enabled ? localRelay.state().relay : externalRelay());
  const relaySettings = () => ({
    relay: externalRelay(),
    source: savedRelay === undefined ? (options.liveTurn ? "environment" : "none") : "saved",
  });
  const iceServers = () => [
    ...(lan?.server?.stun && lan.network ? [{ urls: `stun:${lan.network.address}:${port}` }] : []),
    ...(liveRelay() ? [liveRelay()!] : []),
  ];
  const pairingCode = options.pairingCode ?? String(randomInt(100000, 1000000));
  // Synced sound (#644 ticket 10). Admits the app window's Device from this machine and, while remotes are allowed, paired ones.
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
            !servedBy(id)?.outputs.some((output) => output.deviceId === id && output.sound) ||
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
  const hostname = options.managedLan ? "127.0.0.1" : (options.hostname ?? "0.0.0.0");
  let lan: ReturnType<typeof createLanListener<Listener & { stun?: boolean }>> | undefined;
  let lanError: string | null = null;
  let suggestedDomain = "";
  const originSettings = () => ({ domain: store.originDomain(), suggested: suggestedDomain });
  const addresses = new Set(["localhost", "127.0.0.1", "::1"]);
  const lanAddresses = new Set<string>();
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.address.includes("%")) continue;
      addresses.add(entry.address);
      if (!entry.internal) lanAddresses.add(entry.address);
    }
  }
  // This machine keeps plain HTTP, because localhost is a secure context; the LAN gets HTTPS (#644 ticket 8).
  const urlFor = (address: string, port: number) =>
    `${address === "localhost" || loopbackPeer(address) ? "http" : "https"}://${address.includes(":") ? `[${address}]` : address}:${port}`;
  // The certificate names this machine, its addresses and its LAN names.
  const tls = () => {
    const name = machineName().toLowerCase();
    const aliases = [store.originDomain(), ...(options.advertisedUrls ?? [])].flatMap((value) => {
      try {
        return value ? [new URL(value.includes("://") ? value : `http://${value}`).hostname] : [];
      } catch {
        return [];
      }
    });
    const addresses = Object.values(networkInterfaces()).flatMap((entries) =>
      (entries ?? []).filter((entry) => !entry.address.includes("%")).map((entry) => entry.address),
    );
    return certificate(join(dirname(options.databasePath), "tls"), [
      ...new Set([
        "localhost",
        name,
        ...(name.includes(".") ? [] : [`${name}.local`]),
        ...addresses,
        ...aliases,
        ...suggestedNames,
      ]),
    ]);
  };
  let closed = false;
  const shutdown = new AbortController();
  const inspections = new Map<string, AbortController>();
  const sockets = new Set<Socket<SocketData>>();
  const clientUpdates = new Map<Socket<SocketData>, ReturnType<typeof createNativeUpdates>>();
  const releaseHistory = createReleaseHistory();
  const updateSocket = (id: string) =>
    [...sockets].findLast((socket) => socket.data.deviceId === id && clientUpdates.has(socket));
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
      return socket ? [{ id: device.id, name: device.name, tv: socket.data.tv }] : [];
    }),
  ];
  const invokeUpdate = (action: UpdateAction, id: string) => {
    if (id === "host" && options.nativeUpdates) return options.nativeUpdates(action);
    const socket = updateSocket(id);
    if (!socket)
      return Promise.reject(new Error("That device is offline. Try again when it's back."));
    return clientUpdates.get(socket)!.request(action);
  };
  // A client that stops reading is dropped rather than buffered without limit. A pending state goes
  // first, so every message still follows the state it was sent after.
  const send = (socket: Socket<SocketData>, message: string) => {
    if (pending) flush();
    return socket.bufferedAmount > 4 * 1024 * 1024 ? socket.terminate() : socket.send(message);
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
  // Checked at start so saved pages load from the current address; afterwards only
  // StreamingCommunity requests wait for the check.
  const healStreamingCommunity = () =>
    healStreamingCommunityOrigin(store, shutdown.signal, options.streamingCommunityFetch);
  const startupOrigin = healStreamingCommunity();
  void startupOrigin.catch((error) => {
    if (error !== shutdown.signal.reason)
      console.error("Couch: StreamingCommunity address check failed.", error);
  });
  const streamingCommunityOrigin = async (url: string) =>
    providerForUrl(url) === "streamingcommunity" ? healStreamingCommunity() : undefined;
  const startup = createStartup(async () => null);
  let soundRouting: ReturnType<typeof createSoundRouting> | undefined;
  const systemAudio = !!options.native && process.platform === "linux";
  const tvAppliance = (process.env.COUCH_TV_APPLIANCE ?? process.env.COUCH_TV_PRESENTATION) === "1";
  let sound: ReturnType<typeof createSound> | undefined;
  let radioProgramme: ReturnType<typeof createRadioProgramme> | undefined;
  // Playbacks (#644 ticket 9). Each Playback is one session with its own queue, current item,
  // position, pause state, speed and tracks, and its own outputs. A Device's screen and speakers
  // serve one Playback at a time, and every window controls one Device and the Playback it serves.
  // When a Playback's outputs are on one Device, its newest tab fetches the source itself and
  // reports back (Direct, ticket 6). Sources Chromium can't decode play in Core's own mpv, on the
  // Device that runs Core (ticket 1). When they span Devices, its Sendspin group plays the sound on
  // every speaker and reports back, and every picture Device's newest tab shows the picture, muted,
  // following the group's clock (Synced, ticket 11).
  // next and joining: the tab and output a Solo is moving to, while the source is resolved for it.
  // loaded and media: the last load, and its source as Core fetches it, for the Sendspin group.
  // resolved: the last resolution, which a screen with the same engine reuses.
  // screens: while Synced, the tabs showing the picture and the item each loaded; heard and seen:
  // the group's last report and a screen's, whose subtitles join it. delivery: as couch.log last said.
  // Private speakers keep their effective trim when another Device sets All. Output consent is live.
  type TransportIntent = { paused?: boolean; position?: number; speed?: number };
  type Playback = {
    id: string;
    session: ReturnType<typeof createSession>;
    outputs: Output[];
    mixTrim: number;
    compressor: CompressorSettings;
    fx: FxSettings;
    // Counts FX edits as they arrive, so the newest wins even when an older one finishes preparing later.
    fxEdits?: number;
    trimActor?: string;
    privateTrims: Map<string, number>;
    renderer: Socket<SocketData> | null;
    // The tab that played it alone, and plays on until its group is heard (relieve).
    carrying?: Socket<SocketData>;
    // Where the tab that plays it alone last said it was, and when; none while it stands.
    place?: { position: number; at: number };
    // When that tab began to load, which it says as it connects: a station's first sound is what it sends then.
    asked?: number;
    // The group it just left, still heard on the Device that plays on alone (retire).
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
    // What comes next, resolved while the current item plays its last seconds. key: what it was resolved for.
    // next: the whole load it will play with, which its player gets ready.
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
    // This item's other resolutions (another codec family, or one still running), which later screens share.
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
    // The item whose group clock has no source timestamps (scheduled-audio's timeline-only run).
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
    preview?: { resolved: NonNullable<Playback["resolved"]>; controller: AbortController };
    // Its shared source had no receiving output: the first output chosen in Where it plays starts it. Each
    // request to choose counts up, so Where it plays opens again. held: the publisher's own output while its capture plays;
    // it keeps the control that output gave, and it returns when another item becomes current.
    // entered: what a Play changes once the Session admits its item, before anything observes it.
    choosing?: number;
    held?: Output;
    // The Devices that Play on gave only picture or only sound here, until somebody changes theirs.
    split?: Set<string>;
    entered?: () => void;
    // inSync: its live inputs play buffered in its Sendspin group when they span Devices (docs/adr/0001).
    // bufferFailure: the buffered stream its relayed receivers waited for failed during this item.
    // silenced: the levels its Volume last brought to 0, so raising it again restores their proportion.
    // resuming: a Play that brings it to a Device again, whose outcome another Play meanwhile shares.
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
  // Whose engine decides which formats it's resolved for: the window that plays it, or a group's first picture or room.
  const decidingTab = (playback: Playback) =>
    playback.renderer ??
    newest(
      (playback.outputs.find((output) => output.picture) ?? playback.outputs[0])?.deviceId ?? "",
    );
  const coversOutput = (
    available: { picture: boolean; sound: boolean } | undefined,
    wanted: { picture: boolean; sound: boolean },
  ) =>
    (!wanted.picture || available?.picture !== false) &&
    (!wanted.sound || available?.sound !== false);
  // A resolution whose renewal is spent and still refused: the next load resolves the item afresh.
  const renewals = new WeakMap<Promise<unknown>, NonNullable<MediaSource["renewal"]>>();
  const reusable = (resolved: NonNullable<Playback["resolved"]>) =>
    !renewals.get(resolved.media)?.dead;
  const cachedResolution = (
    playback: Playback,
    playbackId: string,
    output: { picture: boolean; sound: boolean },
    tab?: Socket<SocketData> | null,
  ) => {
    const resolved = playback.resolved;
    return resolved?.playbackId === playbackId &&
      reusable(resolved) &&
      (!tab || resolved.vp9 === tab.data.vp9) &&
      coversOutput(resolved.output, output)
      ? resolved
      : undefined;
  };
  // One resolution per item and codec family: screens and the group's sound share it, also while
  // it runs, and Core's relay renews its link when it expires (pass-through.ts).
  // Web resolution failures the resolver already reported; a screen waiting on the same one only logs it.
  const reported = new WeakSet<Error>();
  const sharedResolution = (
    playback: Playback,
    entry: QueueEntry,
    playbackId: string,
    output: { picture: boolean; sound: boolean },
    tab: Socket<SocketData> | null | undefined,
    signal: AbortSignal,
  ) => {
    playback.resolutions = playback.resolutions?.filter((item) => item.playbackId === playbackId);
    const found = [
      playback.resolved,
      playback.ahead?.next?.pending.resolved,
      ...(playback.resolutions ?? []),
    ].find(
      (item) =>
        item?.playbackId === playbackId &&
        reusable(item) &&
        (!tab || item.vp9 === tab.data.vp9) &&
        coversOutput(item.output, output),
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
      () => (playback.resolutions = playback.resolutions?.filter((item) => item !== resolved)),
    );
    return resolved;
  };
  let mpvPlayback: Playback | null = null;
  const all = () => [...playbacks.values()];
  const hostId = () => store.hostDevice()?.id ?? "host";
  const deviceOf = (socket: Socket<SocketData>) => socket.data.deviceId ?? hostId();
  const newest = (deviceId: string) =>
    [...sockets].findLast((socket) => deviceOf(socket) === deviceId);
  const nameOf = (deviceId: string) =>
    deviceId === AIRPLAY_PUBLISHER
      ? "AirPlay"
      : (playbackActor(deviceId === hostId() ? null : deviceId)?.name ?? "A Device");
  // A failed buffered stream ends only buffered delivery: direct receivers and capture continue. Each
  // receiver relayed this source stops waiting and says why; Core waits for Play to retry it or the next item.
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
            ? playback.outputs.filter((output) => live.relayed(sourceId, output.deviceId))
            : [];
        if (!relayed.length) continue;
        playback.bufferFailure = { playbackId: player.playbackId!, error };
        for (const output of relayed) {
          logPlaybackError(
            playback.id,
            `on ${nameOf(output.deviceId)}`,
            undefined,
            `Couch's buffered stream of this live input stopped: ${error}`,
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
  // Screen shares reach viewers through the relay helper's forwarding job. It gathers its own relay candidates
  // only through an external TURN server: the bundled one runs on this computer's LAN address, which it already has.
  const forwarder = createForwarder({
    executable: options.relayExecutable,
    iceServers: () => (localRelay.state().enabled || !externalRelay() ? [] : [externalRelay()!]),
    signal: (peerId, signal) => live.forwarded(peerId, signal),
    failed: (peerId, error) => liveFailed(live.unreachable(undefined, peerId), error),
  });
  const live = createLiveInputs<Socket<SocketData>>({
    deviceOf,
    nameOf,
    forwarder,
    reroute: (sourceId) => {
      log(
        `live ${sourceId.slice(0, 8)}: the share couldn't reach Couch's forwarding relay; viewers connect to the sharer.`,
      );
      for (const playback of all()) if (sourceOf(playback) === sourceId) reconcile(playback);
      broadcast();
    },
    send: (socket, message) => send(socket, JSON.stringify(message)),
    ended: (source, publisherName = nameOf(source.deviceId)) => {
      const sourceId = source.id;
      liveStreams.end(sourceId);
      sendspin.endSource(sourceId);
      for (const playback of all()) {
        const state = stateOf(playback);
        const affected = state.queue.some((entry) => entry.liveSourceId === sourceId);
        if (
          state.queue.find(
            (entry) => entry.id === (state.currentEntryId ?? state.queueCursorEntryId),
          )?.liveSourceId === sourceId
        ) {
          // Its receivers' players close with the item, so they hear who stopped sharing first: sent now, since the
          // scheduled flush would find the playback settled and gone. The publisher, as the actor, hears nothing.
          playback.session.notice(
            { deviceId: source.deviceId, name: publisherName },
            `${publisherName} stopped sharing.`,
            "sharing-stopped",
          );
          flush();
        }
        playback.session.endSource(sourceId);
        if (affected) settle(playback);
      }
    },
    changed: () => broadcast(),
  });
  // An admitted AirPlay sender's sound is a live source Core publishes while it plays here
  // (docs/airplay.md). Every receiver plays Core's buffered stream of it.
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
        // The sender chose this Couch, regardless of the host controller's selected device.
        const playback = createPlayback();
        // A refused native audio preflight must leave the host's existing outputs alone.
        const output = (playback.joining = { deviceId: hostId(), picture: false, sound: true });
        playback.entered = () => assign(playback, [output], source);
        try {
          playback.session.command({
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
            `airplay ${id.slice(0, 8)} automatic playback failed: ${error instanceof Error ? error.message : String(error)}`,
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
  // A live media link names who it was made for: a Device's screen, or "core", Core's own decoder,
  // which no Device ID can equal and no Device is sent. The endpoint checks that one's current right.
  const liveRendition = (picture: boolean, sound: boolean): LiveRendition =>
    picture ? (sound ? "av" : "video") : "audio";
  const liveSignature = (
    sourceId: string,
    playbackId: string,
    principal: string,
    rendition: string,
  ) =>
    createHmac("sha256", liveKey)
      .update(`${sourceId}\n${playbackId}\n${principal}\n${rendition}`)
      .digest("base64url");
  const liveUrl = (
    sourceId: string,
    playbackId: string,
    principal: string,
    rendition: LiveRendition,
    target = origin,
  ) =>
    `${target}/api/live/media/${sourceId}/${playbackId}/${principal}/${rendition}/${liveSignature(sourceId, playbackId, principal, rendition)}/stream.m3u8`;
  // couch.log gets one timestamped line per event. A source appears only as its host: its URL can carry a token.
  const log = (line: string) => console.log(`${new Date().toISOString()} ${line}`);
  const failures = new WeakMap<Socket<SocketData>, Set<string>>();
  const sentStates = new WeakMap<Socket<SocketData>, Partial<Record<SessionPart, string>>>();
  // A queue is replaced when it changes, never edited, so each is written once however often its Playback is sent.
  // Only a share's name and description change under its entry.
  const writtenQueues = new WeakMap<readonly QueueEntry[], string>();
  const queueMessage = (queue: readonly QueueEntry[], actor: string) => {
    const written = writtenQueues.get(queue);
    if (written) return written;
    const shown = queue.map((entry) => {
      const source = live.source(entry.liveSourceId ?? "");
      if (!source || source.kind === "airplay") return entry;
      // The device that shares it needs no word on whose it is.
      const owner = source.deviceId === actor ? undefined : nameOf(source.deviceId);
      return {
        ...entry,
        title: liveTitle(source),
        subtitle: source.metadata?.description ?? owner,
      };
    });
    const message = JSON.stringify({ type: "queue", queue: shown } satisfies ServerMessage);
    if (!queue.some((entry) => entry.liveSourceId)) writtenQueues.set(queue, message);
    return message;
  };
  const browserLoads = new WeakMap<
    Socket<SocketData>,
    Extract<PlaybackCommand, { type: "load" }>
  >();
  // What a screen of a group has ready of the item that comes next.
  const nextLoads = new WeakMap<Socket<SocketData>, Extract<PlaybackCommand, { type: "load" }>>();
  // The transport each tab plays only through Core's relay, after it failed on a direct address.
  const relayedLoads = new WeakMap<Socket<SocketData>, string>();
  // The transport each tab is being reloaded through the relay, or that Core ended; its reports wait until a load is sent.
  const relaying = new WeakMap<Socket<SocketData>, string>();
  // What each tab last said it can't keep up with (BehindMessage); a device's newest tab speaks for it.
  const behindOf = new WeakMap<Socket<SocketData>, { picture: boolean; sound: boolean }>();
  const deviceTarget = (tab: Socket<SocketData>, playbackId: string) => ({
    origin: tab.data.origin,
    userAgent: tab.data.userAgent,
    relay: relayedLoads.get(tab) === playbackId,
  });
  const stateOf = (playback: Playback) => (playback.state ??= playback.session.state);
  const sourceOf = (playback: Playback) => {
    const state = stateOf(playback);
    return state.queue.find((entry) => entry.id === state.currentEntryId)?.liveSourceId;
  };
  const servedBy = (deviceId: string) =>
    all().find((playback) => playback.outputs.some((output) => output.deviceId === deviceId));
  // A Playback's mix: its outputs and the publisher's output held while its own capture plays there.
  const mixOf = (playback: Playback) =>
    playback.held ? [...playback.outputs, playback.held] : playback.outputs;
  const memberOf = (deviceId: string) =>
    servedBy(deviceId) ?? all().find((playback) => playback.held?.deviceId === deviceId);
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
    all().find((playback) => stateOf(playback).player.playbackId === playbackId);
  const named = (id: string) => playing(id) ?? playbacks.get(id);
  // A summary id names what its Playback plays when the command arrives.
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
  // The Playbacks each Device's windows look at: what it had, which it plays or played last, and over that what a person
  // there picked: chose, started elsewhere or added to. A Device without either yet has played, picked and stopped
  // nothing since Core runs.
  const views = new Map<string, { had?: string; picked?: string }>();
  const look = (actor: string, playback: Playback) =>
    views.set(actor, { ...views.get(actor), picked: playback.id });
  // The TV that each open Remote controls, by its window. The last one opened counts, over what the Device looks at.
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
  // Where each Device's Play goes, as it chose. Unlike what its windows look at (views), nothing else moves it.
  const chosen = store.playsOn();
  const savePlaysOn = (actorId: string, deviceId: string | null) => {
    if (deviceId) chosen.set(actorId, deviceId);
    else chosen.delete(actorId);
    store.savePlaysOn(actorId, deviceId);
  };
  // The TV that the Device's last open Remote controls.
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
    return reason ? { deviceId, missing: { deviceId: choice, reason } } : { deviceId: choice };
  };
  // The Device a window controls: the TV of its Remote, else one that plays what it looks at, else where its Play goes.
  const selected = (actorId: string) => {
    const tv = remoteTv(actorId);
    if (tv) return tv;
    const playback = views.has(actorId) || memberOf(actorId) ? lookedAt(actorId) : undefined;
    return (playback && controlDevice(playback, actorId)) ?? playsOn(actorId).deviceId;
  };
  // The Devices a request's Play on names (the WS action's deviceId or outputs, or REST's ?on=).
  const playOn = new WeakMap<PlaybackActor, PlayOutput[]>();
  const playingOn = (actor: PlaybackActor | undefined, on: PlayOutput[] | undefined) => {
    if (actor && on?.length) playOn.set(actor, on);
    return actor;
  };
  // What a person at the Device picked, while that stands: it plays on a Device that is there, or waits for one. A stopped
  // list that waits gives way to what plays here.
  const pickOf = (deviceId: string) => {
    const picked = playbacks.get(views.get(deviceId)?.picked ?? "");
    if (!picked || !reaches(picked, deviceId)) return undefined;
    if (goesOn(picked)) return picked;
    const own = memberOf(deviceId),
      waits = !picked.outputs.length && !!stateOf(picked).queue.length;
    return waits && (!own || isStopped(own)) ? picked : undefined;
  };
  // What plays on a Device, by whoever, is what it has. A pick that is over is over for good, whatever plays there next:
  // the Device goes back to what it had, or stays with the pick if that was stopped too.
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
  // A window looks at the TV of its Remote, else at its pick, at what its Device plays, or at what it had: never on at
  // what others play. One without any of it looks at where its Play goes, else at what the house hears. A TV never does
  // the latter: it offers whatever waits, a saved Up next or one whose last output was switched off, to go on there.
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
      // A share asks where it plays on the Device that shares it, and AirPlay, which has none, on all.
      const source = live.source(sourceOf(playback) ?? "");
      return source ? !view || source.deviceId === deviceId || live.hosted(source.id) : isTv;
    });
  };
  // What the house hears, of what this Device may control: the Couch computer's, else the newest that waits for a Device,
  // else the newest running. What was stopped and has no Device left comes last: nobody hears it.
  const houseHears = (deviceId: string, counts: (playback: Playback) => boolean = () => true) => {
    const heard = all().filter((playback) => controls(playback, deviceId) && counts(playback)),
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
  // Consent is what the device itself last sent; server admins cannot grant it. A device that goes
  // offline keeps it, so it resumes what it played when it reconnects.
  const shared = new Map<string, DeviceSharing>();
  const sharingOf = (id: string): DeviceSharing =>
    id === hostId()
      ? { audio: store.remoteControlEnabled(), video: store.remoteControlEnabled() }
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
  // The capturing Device controls its source but never receives it, unless it is a Live audio input (heldOutOf).
  // Its other playback is unaffected.
  const capturing = (playback: Playback, deviceId: string) => {
    const source = live.source(sourceOf(playback) ?? "");
    return !!source && heldOutOf(source) === deviceId;
  };
  const prepareOutput = (output: Pick<Output, "deviceId" | "sound">, source?: LiveSource) =>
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
    if (capturing(playback, deviceId)) throw new ControllerError(sharingSource(deviceId), 409);
  };
  // Counted from Core's start time, so a request after a restart is never one a window already dismissed.
  let choices = Date.now();
  // A group it keeps for private pictures pauses with the wait, as when its outputs go offline.
  const choose = (playback: Playback, deviceId: string, message = sharingSource(deviceId)) => {
    playback.choosing = ++choices;
    const { playbackId } = stateOf(playback).player;
    if (playback.synced && playbackId)
      playback.synced.send({ type: "pause", playbackId, paused: true });
    playback.session.wait(message);
  };
  const allows = (output: Output, actor: string) => {
    const allowed = outputFor(output.deviceId, actor);
    return (!output.picture || allowed.picture) && (!output.sound || allowed.sound);
  };
  const requireOutput = (output: Output, actor: string) => {
    if (!allows(output, actor))
      throw new ControllerError(
        `${nameOf(output.deviceId)} doesn't let others use its ${output.picture && !outputFor(output.deviceId, actor).picture ? "screen" : "speakers"}.`,
        403,
      );
  };
  // What a Device plays changes only with its consent: its place in a mix, served or held, must be shared with the actor.
  const requireReplacement = (deviceId: string, actor: string) => {
    const member = memberOf(deviceId),
      output = member && mixOf(member).find((output) => output.deviceId === deviceId);
    if (output) requireOutput(output, actor);
  };
  const requireControl = (id: string, actor: string) => {
    const output = outputFor(id, actor);
    if (!output.picture && !output.sound)
      throw new ControllerError(`${nameOf(id)} doesn't let others play there.`, 403);
  };
  // A held publisher output keeps the control it established; capture alone gives none over another Playback.
  const controls = (playback: Playback, actor: string) =>
    !playback.outputs.length || mixOf(playback).some((output) => allows(output, actor));
  // One of its Devices shares something with the actor, though maybe not what this uses.
  const reaches = (playback: Playback, actor: string) =>
    !playback.outputs.length || mixOf(playback).some(({ deviceId }) => shares(deviceId, actor));
  const requirePlayback = (playback: Playback, actor: string) => {
    if (!controls(playback, actor))
      throw new ControllerError("Others can't control what plays there.", 403);
  };
  const controlDevice = (playback: Playback, actor: string) => {
    const ids = mixOf(playback).flatMap((output) => (allows(output, actor) ? output.deviceId : []));
    return [playsOn(actor).deviceId, actor].find((id) => ids.includes(id)) ?? ids[0];
  };
  // It was stopped, or its Up next emptied: nothing of it is heard until something is played there again.
  const isStopped = (playback: Playback) => {
    const { currentEntryId, queue, queueCursorEntryId } = stateOf(playback);
    return !currentEntryId && (!queue.length || !!queueCursorEntryId);
  };
  const isOnline = (playback: Playback) =>
    mpvPlayback === playback || playback.outputs.some((output) => newest(output.deviceId));
  // It plays, or is paused, on a Device that is there, or it waits for one.
  const goesOn = (playback: Playback) =>
    !isStopped(playback) && (!playback.outputs.length || isOnline(playback));
  const isRunning = (playback: Playback) => {
    const { currentEntryId, player } = stateOf(playback);
    return (
      !!playback.outputs.length && !!currentEntryId && active(player.status) && isOnline(playback)
    );
  };
  const releaseRemote = (socket: Socket<SocketData>) => {
    const windows = remoteControllers.get(deviceOf(socket));
    if (windows?.delete(socket) && !windows.size) remoteControllers.delete(deviceOf(socket));
  };
  const intentOf = (playback: Playback | undefined) =>
    playback && live.source(sourceOf(playback) ?? "")?.intent;
  const requireProgramme = (playback: Playback, actor: string) => {
    requirePlayback(playback, actor);
    if (intentOf(playback) === "live") throw new ControllerError(LIVE_AUDIENCE_ONLY, 403);
  };
  const authorizePlayback =
    (playback: Playback, authorize: () => void, actor: string, participation = false) =>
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
      receiving: !!playback?.outputs.some((output) => output.deviceId === actor),
      scheduled: !!playback?.synced,
      mpv: mpvPlayback === playback,
      capture: !!playback && !!sourceOf(playback),
      seekable: !!playback && stateOf(playback).player.seekable,
      audioDelay: playback ? stateOf(playback).player.audioDelay : undefined,
    });
  // In Live only the host changes another device's level or place; each listener keeps its own.
  const lockedByLive = (actor: string, id: string, playback = lookedAt(actor)) =>
    id !== actor &&
    actor !== hostId() &&
    (intentOf(playback) === "live" || intentOf(memberOf(id)) === "live");
  // The Playback a device command names, else the looked-at one. A named one must not be private to the actor.
  const addressed = (playbackId: string | undefined, actor: string) => {
    if (playbackId === undefined) {
      const playback = lookedAt(actor);
      if (!playback) throw new Error("Play something first.");
      return playback;
    }
    const playback = playbacks.get(playbackId);
    if (!playback) throw new ControllerError("That isn't playing anymore.", 409);
    requirePlayback(playback, actor);
    return playback;
  };
  const requireAction = (playback: Playback, action: Action, actor: string) => {
    if (
      action.type === "track" &&
      (mpvPlayback === playback || (playback.synced && action.kind === "audio"))
    )
      throw new ControllerError("Audio and subtitles can't be changed here.", 409);
    if (!playbackActionAllowed(action, capabilities(playback, actor)))
      throw new ControllerError(
        intentOf(playback) === "live"
          ? LIVE_AUDIENCE_ONLY
          : "That doesn't work with what's playing.",
        403,
      );
  };
  const playerCommand = (command: PlaybackCommand) =>
    JSON.stringify({ type: "player", command } satisfies ServerMessage);
  // Every Device has one volume and mute; on the TV with system audio they are the system's.
  const soundOf = (deviceId: string) =>
    systemAudio && deviceId === hostId()
      ? {
          ...store.deviceSound(deviceId),
          volume: common.systemAudio?.volume ?? 0,
          muted: !!common.systemAudio?.muted,
        }
      : store.deviceSound(deviceId);
  // Levels a finger still moves, and on which page: their speakers play them, and everything else knows the saved ones.
  // before: what a group's proportion comes from.
  const moving = new Map<string, { volume: number; by: Socket<SocketData>; before?: number }>();
  const heard = (deviceId: string) => {
    const { volume, muted } = soundOf(deviceId);
    return muted ? 0 : (moving.get(deviceId)?.volume ?? volume);
  };
  const trimOf = (playback: Playback, deviceId: string) =>
    intentOf(playback) === "live" ? 100 : (playback.privateTrims.get(deviceId) ?? playback.mixTrim);
  // New private sound and revoked foreign influence return to the Device's own level. Regranting
  // audio joins the current All; a Device's own All remains its choice while it stays private.
  // Restored All has no actor: only shared audio accepts it until a new All establishes authority.
  const refreshTrims = (playback: Playback) => {
    let changed = false;
    for (const output of playback.outputs) {
      const before = trimOf(playback, output.deviceId);
      if (output.sound && !outputFor(output.deviceId, playback.trimActor ?? "").sound) {
        if (!playback.privateTrims.has(output.deviceId))
          playback.privateTrims.set(output.deviceId, 100);
      } else playback.privateTrims.delete(output.deviceId);
      changed ||= before !== trimOf(playback, output.deviceId);
    }
    return changed;
  };
  // The level a Device's sound plays at in a Playback, its trim included: what the one Volume shows and moves.
  const playsAt = (playback: Playback | undefined, deviceId: string) =>
    (soundOf(deviceId).volume *
      (playback?.outputs.some((output) => output.deviceId === deviceId && output.sound)
        ? trimOf(playback, deviceId)
        : 100)) /
    100;
  // The Bass and Treble a Device plays it with: none in Live, and none in a share that comes straight from its sender.
  const toneIn = (playback: Playback, deviceId = playback.outputs[0]?.deviceId) =>
    !deviceId || (sourceOf(playback) && (intentOf(playback) === "live" || !grouped(playback)))
      ? undefined
      : soundOf(deviceId).tone;
  // The Playback's trim attenuates sound without changing Device levels. On the TV the system volume does the rest.
  const rendered = (playback: Playback, output: Output | undefined) => {
    if (!output?.sound) return 0;
    const { deviceId } = output,
      volume = systemAudio && deviceId === hostId() ? 100 : heard(deviceId);
    // Only a page that plays it alone says so. A group's players and mpv have their own way to it.
    const cantMix =
      stateOf(playback).player.cantMix && !playback.synced && mpvPlayback !== playback;
    return heldBack(
      Math.round((volume * trimOf(playback, deviceId)) / 100),
      cantMix ? undefined : toneIn(playback, deviceId),
    );
  };
  const levelOf = (playback: Playback) => rendered(playback, playback.outputs[0]);
  const deliveryOf = (playback: Playback) =>
    playbackDelivery({
      source: live.source(sourceOf(playback) ?? ""),
      outputs: playback.outputs,
      inSync: playback.inSync,
      mpv: mpvPlayback === playback,
    });
  const grouped = (playback: Playback) => deliveryOf(playback) === "scheduled";
  // This item's relayed receivers stay failed until this playback retries, even if another restarts the shared stream.
  const bufferFailed = (playback: Playback) =>
    playback.bufferFailure?.playbackId === stateOf(playback).player.playbackId
      ? playback.bufferFailure.error
      : undefined;
  // An online receiver of this playback couldn't connect directly.
  const relays = (playback: Playback, sourceId: string) =>
    playback.outputs.some(
      (output) => live.relayed(sourceId, output.deviceId) && newest(output.deviceId),
    );
  // Core encodes a live input only while it plays buffered: In sync, or to a receiver that couldn't connect directly.
  const buffered = (sourceId: string) =>
    all().some(
      (playback) =>
        sourceOf(playback) === sourceId &&
        active(stateOf(playback).player.status) &&
        live.source(sourceId)?.audioDelivery !== "pcm" &&
        (!!playback.synced || (!bufferFailed(playback) && relays(playback, sourceId))),
    );
  const sourceFailure = (playback: Playback) => {
    const { currentEntryId, queue } = stateOf(playback);
    const page = queue.find((entry) => entry.id === currentEntryId)?.source.replace(/^web:/, "");
    const provider = page && providerForUrl(page);
    return `This doesn't play at ${provider ? providerNames[provider] : "the website"} right now. Try again.`;
  };
  // A page has nothing left to play of this load, and would ask its source for it a while longer. What it has
  // loaded plays to its end first.
  const sourceFailed = (playbackId: string, source: string) => {
    const playback = playing(playbackId);
    if (!playback) return;
    const { player } = stateOf(playback);
    const tab = [playback.renderer, ...playback.screens.keys()].find(
      (item) => item && browserLoads.get(item)?.source === source,
    );
    const screen = tab && playback.screens.get(tab);
    const waits = screen ? !screen.playing : player.status === "loading" || player.buffering;
    if (!tab || !waits || !["loading", "playing"].includes(player.status)) return;
    const error = sourceFailure(playback);
    logPlaybackError(playback.id, `on ${nameOf(deviceOf(tab))}`, playback.media?.source, error);
    if (screen) {
      screen.error = error;
      broadcast();
    } else unavailable(playback, error);
    relaying.set(tab, playbackId);
    send(tab, playerCommand({ type: "stop" }));
  };
  // With no receiver left to report, the playback shows why.
  const unavailable = (playback: Playback, error: string) => {
    const { player } = stateOf(playback);
    if (active(player.status))
      playback.session.observe({ ...player, status: "error", buffering: false, error });
  };
  const buffer = (
    source: { id: string; audio: boolean; video: boolean; audioDelivery?: "pcm" },
    signal?: AbortSignal,
  ) => {
    if (source.audioDelivery === "pcm") {
      live.upload(source.id, true);
      return Promise.resolve();
    }
    // Demand may disappear during startup, before the pending broadcast cleans up.
    if (!liveStreams.has(source.id))
      void liveStreams
        .start(source.id, source, () => live.position(source.id))
        .then(
          () => {
            if (!liveStreams.has(source.id)) return;
            if (!buffered(source.id)) return liveStreams.end(source.id);
            live.upload(source.id, true);
          },
          () => {},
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
        (player.timeline?.mapping === "unavailable" && player.playbackId) || undefined;
      observeSynced(playback);
      // Nobody took what comes next, as where the queue can't be saved: its first seconds would play all the same.
      if (player.status === "ended") forgetNext(playback);
      // Left alone and silent anyway, a Device goes on by itself: a group needs its lead to be heard again.
      if (player.status === "paused" && !grouped(playback)) return reconcile(playback);
      // Core's decoder for the clock alone failed, and the group plays on (scheduled-audio.ts):
      // its screens stop mapping timestamps, and a speaker that joins needs a resolution with sound.
      // Once that speaker's decoder runs, they map them again.
      const now = followOf(playback).timeline?.mapping;
      if (mapped === now || !player.playbackId) return;
      if (now === "unavailable" && playback.resolved?.output)
        playback.resolved.output = { ...playback.resolved.output, sound: false };
      for (const tab of playback.screens.keys())
        if (browserLoads.get(tab)?.playbackId === player.playbackId)
          send(
            tab,
            playerCommand({
              type: "follow",
              playbackId: player.playbackId,
              follow: followOf(playback),
            }),
          );
    });
    return group;
  };
  // A speaker's Sendspin delay applies only while its sound plays in this Playback's group, with others.
  const syncing = (playback: Playback, deviceId: string) =>
    !!playback.synced &&
    grouped(playback) &&
    sendspin.connected(deviceId) &&
    playback.outputs.some((output) => output.deviceId === deviceId && output.sound);
  const members = (playback: Playback) =>
    playback.outputs
      .filter((output) => output.sound)
      .map((output) => ({ deviceId: output.deviceId, level: rendered(playback, output) }));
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
  // The Devices a volume without a Device acts on: those in the Playback's sound, else the window's own.
  const sounding = (playback: Playback | undefined, deviceId: string) => {
    const ids =
      playback?.outputs.flatMap((output) => (output.sound ? [output.deviceId] : [])) ?? [];
    return ids.length ? ids : [deviceId];
  };
  // Of those, the sound an actor's Volume shows and moves: what its Device may control, as outputFor grants it.
  const controlled = (playback: Playback | undefined, actor: string) =>
    sounding(playback, selected(actor)).filter((id) => id === actor || sharingOf(id).audio);
  const active = (status: string) => ["loading", "playing", "paused"].includes(status);
  const deliver = (playback: Playback, command: PlaybackCommand) => {
    if (mpvPlayback === playback)
      mpv.send(
        command.type === "load"
          ? {
              ...command,
              // The outputs may have been another Device's when this load was put together.
              tone: toneIn(playback, hostId()),
              output: {
                picture: !!playback.outputs[0]?.picture,
                sound: !!playback.outputs[0]?.sound,
              },
            }
          : command,
      );
    // Every receiver of a Direct live input follows its controls, a relayed one still waiting for its stream too;
    // each keeps its own level (see level).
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
        // This is the speed the tab returns to when it stops following the group.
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
    intent: TransportIntent,
  ) => ({
    ...command,
    ...(intent.paused !== undefined ? { paused: intent.paused } : {}),
    ...(intent.position !== undefined ? { startPosition: intent.position } : {}),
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
        const { picture, sound } = playback.outputs[0]!;
        send(
          playback.renderer,
          playerCommand({
            type: "next",
            load: {
              ...load,
              output: { picture, sound },
              ...(sound ? {} : { audioSource: undefined }),
            },
          }),
        );
      }
      return;
    }
    // Whatever changes the current item may change the next one's place: it's made ready again if it still comes.
    forgetNext(playback);
    playback.place = undefined;
    if (command.type === "load") playback.asked = undefined;
    playback.leaving?.end();
    const preparing = playback.groupPreparation;
    if (command.type === "load" || command.type === "stop") {
      if (command.type === "load" && preparing?.loaded.playbackId === command.playbackId)
        command = transportLoad(command, preparing.transport);
      playback.groupPreparation = undefined;
    } else if (
      preparing &&
      preparing.loaded === playback.loaded &&
      "playbackId" in command &&
      command.playbackId === preparing.loaded.playbackId &&
      stateOf(playback).player.playbackId === command.playbackId
    ) {
      // The new worker has no load yet. Retain only the latest accepted intent
      // for this source, including when another output generation replaces it.
      if (command.type === "pause") preparing.transport.paused = command.paused;
      else if (command.type === "seek") preparing.transport.position = command.position;
      else if (command.type === "speed") preparing.transport.speed = command.speed;
    }
    // Resolution can belong to a prospective move/quality load. Only the Session's
    // admitted load commits it; a rejected transition leaves active caches intact.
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
    // Resolution may time out or fail while the old stream keeps playing. Only a load replaces its preview.
    if (
      command.type === "load" &&
      playback.resolved?.playbackId === command.playbackId &&
      playback.preview?.resolved !== playback.resolved
    ) {
      playback.preview?.controller.abort();
      playback.preview = { resolved: playback.resolved, controller: new AbortController() };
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
    if (command.type === "stop" || (command.type === "load" && (!sourceId || grouped(playback))))
      live.closePlayback(playback.id);
    if (command.type === "stop") playback.loaded = undefined;
    if (command.type === "load") {
      const source = sourceId ? live.source(sourceId) : undefined;
      // Outputs kept that it cannot use, such as a private picture of an audio-only source, wait with it
      // in Where it plays when it loads again, as on a reconnect; one already waiting keeps its request.
      // Another publisher's held output, which returns for this source, counts.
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
            (output.sound && source.audio),
        )
      ) {
        playback.loaded = command;
        if (playback.choosing)
          playback.session.wait(stateOf(playback).player.error ?? sharingSource(source.deviceId));
        else choose(playback, source.deviceId);
        return;
      }
      transition(playback, source);
      if (!source) playback.choosing = undefined;
      // With only its publisher selected, a shared source waits for Where it plays instead of failing.
      if (source && !playback.outputs.length) {
        playback.loaded = command;
        choose(playback, source.deviceId);
        return;
      }
      // A remote HEVC load retains the Linux host's policy, including cached reloads and joins.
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
      if (!playback.outputs.length) throw new Error("Choose a device to play it.");
      if (command.mpv && !playback.outputs.some((output) => output.deviceId === hostId()))
        throw new Error(`This channel plays only on ${nameOf(hostId())}.`);
      for (const output of playback.outputs)
        requireOutput(output, output.local ? output.deviceId : "");
      if (command.mpv)
        requireOutput(
          { deviceId: hostId(), picture: true, sound: playback.outputs[0]?.sound ?? true },
          playback.outputs.some((output) => output.deviceId === hostId() && output.local)
            ? hostId()
            : "",
        );
    }
    if (command.type === "load") {
      playback.loaded = command;
      for (const [tab, screen] of playback.screens) if (screen.error) playback.screens.delete(tab);
    }
    if (command.type === "load" && !!command.mpv !== (mpvPlayback === playback)) {
      if (command.mpv) {
        // The Playback's other Devices leave it: mpv plays only on the host.
        if (playback.renderer) send(playback.renderer, playerCommand({ type: "stop" }));
        assign(playback, [
          {
            deviceId: hostId(),
            picture: true,
            sound: playback.outputs[0]?.sound ?? true,
            local: playback.outputs.some((output) => output.deviceId === hostId() && output.local),
          },
        ]);
        mpvPlayback = playback;
      } else {
        mpv.send({ type: "stop" });
        mpvPlayback = null;
      }
    }
    // Each item is delivered as its own source and outputs require: a live input directly on each receiver unless In sync.
    if (command.type === "load" && grouped(playback) !== !!playback.synced) {
      if (playback.synced) {
        relieve(playback);
        playback.synced.close();
        playback.synced = undefined;
        hide(playback);
        // Its Device's newest tab plays it: an older one may have closed or been replaced while the group played.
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
              ...(playback.media?.playbackId === command.playbackId ? playback.media : {}),
              ...groupSelection(playback),
              captureIntent: intentOf(playback) ?? "relaxed",
            }
          : command,
      );
      // Screens follow the clock; only what they show reaches them.
      if (command.type === "load") {
        syncMembers(playback);
        show(playback);
      } else if (command.type === "stop") hide(playback);
      else if (
        command.type === "addSubtitle" ||
        command.type === "subtitleDelay" ||
        (command.type === "track" && command.kind === "subtitle")
      )
        for (const tab of playback.screens.keys()) send(tab, playerCommand(command));
      return;
    }
    if (mpvPlayback !== playback && !playback.renderer) {
      if (command.type === "load")
        throw new Error(
          playback.outputs[0]
            ? `${nameOf(playback.outputs[0].deviceId)} is offline.`
            : "Choose a device to play it.",
        );
      return; // The Playback waits for an output.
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
        : command,
    );
    if (command.type === "load") deliver(playback, { type: "volume", volume: levelOf(playback) });
  };
  // Devices join `playback` with these outputs. A Device that joins leaves the Playback it served,
  // which continues on its other outputs or pauses and waits (#644 Outputs).
  const assign = (
    playback: Playback,
    outputs: Output[],
    source = live.source(sourceOf(playback) ?? ""),
  ) => {
    playback.generation = (playback.generation ?? 0) + 1;
    const publisher = source && heldOutOf(source);
    if (source) {
      playback.held = outputs.find((output) => output.deviceId === publisher) ?? playback.held;
      outputs = outputs.filter((output) => output.deviceId !== publisher);
      if (
        outputs.length &&
        !outputs.some(
          (output) => (output.picture && source.video) || (output.sound && source.audio),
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
    // Solo hands everything to one Device, which plays it directly.
    if (playback.synced && !grouped(playback)) {
      relieve(playback);
      playback.synced.close();
      playback.synced = undefined;
      hide(playback);
    }
    // A group's speakers follow its outputs at once, so a publisher held out of them stops hearing its capture.
    syncMembers(playback);
    if (!playback.renderer && outputs[0]) playback.renderer = newest(outputs[0].deviceId) ?? null;
    if (outputs[0]) playback.choosing = undefined;
  };
  // A Device that joins another Playback is no longer held for this one: it is never reclaimed.
  const claim = (playback: Playback, deviceId: string) => {
    for (const other of all())
      if (other !== playback && other.held?.deviceId === deviceId) other.held = undefined;
  };
  // Once the publisher's capture is no longer current, its output returns, unless it went elsewhere or lost consent.
  // The load that follows plays a single output; outputs that span Devices form their group first, once
  // `source` is current: Play reconciles after its item is committed, so it never reconciles against the outgoing one.
  const restore = (playback: Playback, source = live.source(sourceOf(playback) ?? "")) => {
    const held = playback.held!;
    playback.held = undefined;
    if (servedBy(held.deviceId) || !allows(held, held.local ? held.deviceId : "")) return;
    assign(playback, [...playback.outputs, held], source);
    if (grouped(playback) && live.source(sourceOf(playback) ?? "") === source) reconcile(playback);
  };
  // The selected mix moves to an item of `source`, however it was played: another publisher's held output
  // returns first; then this source's publisher is held.
  const transition = (playback: Playback, source: ReturnType<typeof live.source>) => {
    if (playback.held && playback.held.deviceId !== (source && heldOutOf(source)))
      restore(playback, source);
    if (source)
      assign(
        playback,
        source.intent === "live"
          ? playback.outputs
              .map((output) => ({ ...output, picture: false, sound: output.sound && source.audio }))
              .filter((output) => output.sound || output.deviceId === heldOutOf(source))
          : playback.outputs,
        source,
      );
  };
  const waitingForDevice = "Waiting for a device.";
  const release = (playback: Playback, deviceId: string, wait = true) => {
    live.closePlayback(playback.id, deviceId);
    if (playback.leaving?.deviceId === deviceId) playback.leaving.end();
    playback.outputs = playback.outputs.filter((output) => output.deviceId !== deviceId);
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
  // A Device that stops serving anything (its fader to 0, consent withdrawn, unpaired) goes on looking at what it left,
  // wherever that plays or waits by then. Of a Live it left it shows nothing.
  const leave = (playback: Playback, deviceId: string) => {
    release(playback, deviceId);
    if (intentOf(playback) === "live") views.set(deviceId, { picked: views.get(deviceId)?.picked });
  };
  // The newest tab of an output Device plays (#644 Tabs); an output back online resumes, paused.
  // In a synced Playback the picture Devices' newest tabs show the picture.
  const handOver = (playback: Playback, socket: Socket<SocketData>) => {
    if (playback.synced) return show(playback);
    // Each receiver of a Direct live input has its own peer, which the reload gives its Device's newest tab;
    // another Device's receiver keeps playing.
    if (sourceOf(playback)) {
      if (!playback.renderer || !sockets.has(playback.renderer)) playback.renderer = socket;
      playback.session.reload();
      return;
    }
    if (playback.renderer && playback.renderer !== socket && sockets.has(playback.renderer))
      send(playback.renderer, playerCommand({ type: "stop" }));
    playback.renderer = socket;
    playback.session.reload();
  };
  // The clock a screen of this Playback follows: the source's timestamps for a live item.
  const followOf = (
    playback: Playback,
    playbackId = playback.loaded?.playbackId ?? stateOf(playback).player.playbackId,
  ): Follow => ({
    group: sendspinGroup(playback.id),
    pts: !!playback.media?.live,
    timeline: {
      kind: playback.media?.live ? "source-pts" : "position",
      generation: playbackId ?? playback.id,
      mapping: playback.media?.live
        ? (playback.loaded?.mpegts && !pictureGroup(playback)) ||
          (!sourceOf(playback) && playback.media.hasAudio === false) ||
          (!!playback.unmapped && playback.unmapped === playback.loaded?.playbackId)
          ? "unavailable"
          : "hls"
        : "media",
    },
  });
  // Raw MPEG-TS that browsers decode plays on a group's screens from Core's one repackaged
  // playlist (ts-repack.ts), so they follow the group's clock. mpv channels stay on the host.
  const pictureGroup = (playback: Playback) =>
    grouped(playback) && playback.outputs.some((output) => output.picture);
  const repackaged = async <T extends { source: string; mpegts?: boolean; mpv?: boolean }>(
    playback: Playback,
    playbackId: string,
    media: T,
    signal: AbortSignal,
  ): Promise<T & { hls?: boolean }> =>
    media.mpegts && !media.mpv && pictureGroup(playback)
      ? {
          ...media,
          source: await repacks.playlist(playbackId, media.source, signal),
          mpegts: undefined,
          hls: true,
        }
      : media;
  // Synced picture (#644 ticket 11): each picture Device's newest tab shows the current item as
  // resolved for its own engine and origin, muted, following the group's clock. Nothing else moves.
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
        : [],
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
      // A screen already showing the item carries on in the new generation.
      if (previous?.playbackId === loaded.playbackId && !previous.error) {
        previous.generation = generation;
        continue;
      }
      if (previous?.playbackId === loaded.playbackId && previous.generation === generation)
        continue;
      const screen: { playbackId: string; generation?: number; error?: string; started?: boolean } =
        {
          playbackId: loaded.playbackId,
          generation,
        };
      playback.screens.set(tab, screen);
      const isCurrent = () => {
        const output = playback.outputs.find((output) => output.deviceId === deviceOf(tab));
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
        (error) => {
          if (!isCurrent()) return superseded();
          screen.error =
            safePlaybackError(error instanceof Error ? error.message : "").trim() ||
            "The picture didn't load.";
          send(tab, playerCommand({ type: "stop" }));
          logPlaybackError(
            playback.id,
            `on ${nameOf(deviceOf(tab))}`,
            entry.source,
            screen.error,
            !(error instanceof UnavailableError) && !reported.has(error),
          );
          broadcast();
        },
      );
    }
  };
  // next: what plays there now. A page that has it ready turns to it by itself.
  const hide = (playback: Playback, next?: string) => {
    for (const tab of playback.screens.keys()) {
      if (next && nextLoads.get(tab)?.playbackId === next) continue;
      if (sockets.has(tab)) send(tab, playerCommand({ type: "stop" }));
      playback.screens.delete(tab);
    }
  };
  // A page that shows the current item gets the next picture ready, as a Device that plays alone does. If that fails, it's
  // tried again at its turn.
  const showNext = (playback: Playback, loaded: Extract<PlaybackCommand, { type: "load" }>) => {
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
        () => {},
      );
  };
  const screenLoad = async (
    playback: Playback,
    entry: QueueEntry,
    loaded: NonNullable<Playback["loaded"]>,
    tab: Socket<SocketData>,
  ): Promise<Extract<PlaybackCommand, { type: "load" }>> => {
    const signal = AbortSignal.any([shutdown.signal, AbortSignal.timeout(30_000)]);
    const output = { picture: true, sound: false };
    const { headers = {}, ...media } = await (entry.liveSourceId
      ? resolveEntry(entry, loaded.playbackId, signal, tab, playback, output)
      : sharedResolution(playback, entry, loaded.playbackId, output, tab, signal).media.then(
          (media) => repackaged(playback, loaded.playbackId, media, signal),
        ));
    if (playback.session.pictureQualities(loaded.playbackId, media.videoQualities)) broadcast();
    const selected = entry.liveSourceId
      ? media
      : await prepareSource({ ...media, headers }, { picture: true, sound: false }, signal);
    const fresh = entry.liveSourceId
      ? {
          ...media,
          source: liveUrl(
            entry.liveSourceId,
            loaded.playbackId,
            deviceOf(tab),
            "video",
            tab.data.origin,
          ),
        }
      : await passThrough.prepare(
          loaded.playbackId,
          selected,
          headers,
          deviceTarget(tab, loaded.playbackId),
          signal,
          playback.compressor.enabled,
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
  // The compressor, FX and a Device's Bass and Treble play a browser's sound through Web Audio, which needs CORS-readable
  // bytes.
  const webAudio = (playback: Playback, deviceId?: string) =>
    playback.compressor.enabled || fxActive(playback.fx) || !!toneIn(playback, deviceId);
  const webAudioLoad = (load: Extract<PlaybackCommand, { type: "load" }> | undefined) =>
    !!load?.compressor?.enabled || fxActive(load?.fx) || !!load?.tone;
  // Loading again what a page may read already would only interrupt it.
  const needsReadable = (tab: Socket<SocketData>, playbackId: string) => {
    const load = browserLoads.get(tab);
    return !load || !passThrough.readable(playbackId, load);
  };
  // Prepare CORS-readable bytes without changing Direct into a Sendspin group.
  const directMedia = async (
    playback: Playback,
    tab: Socket<SocketData>,
    playbackId: string,
    audioCors = webAudio(playback),
    output = playback.outputs.find((output) => output.deviceId === deviceOf(tab)) ?? {
      picture: true,
      sound: true,
    },
  ) => {
    const state = stateOf(playback),
      entry = state.queue.find((item) => item.id === state.currentEntryId);
    if (!entry || entry.liveSourceId || state.player.playbackId !== playbackId)
      throw new Error("This isn't playing anymore.");
    const signal = AbortSignal.any([shutdown.signal, AbortSignal.timeout(30_000)]);
    const resolved = cachedResolution(playback, playbackId, output, tab) ?? {
      playbackId,
      vp9: tab.data.vp9,
      output: { picture: output.picture, sound: output.sound },
      media: resolveEntry(entry, playbackId, signal, tab, playback, output),
    };
    const { headers = {}, ...media } = await resolved.media;
    const selected = await prepareSource(
      { ...media, headers },
      output,
      signal,
      undefined,
      sourceSelection(playback),
    );
    const prepared = await passThrough.prepare(
      playbackId,
      selected,
      headers,
      deviceTarget(tab, playbackId),
      signal,
      audioCors,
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
        duration: media.metadata?.duration ?? entry.duration ?? state.player.duration ?? undefined,
      },
    };
  };
  const compressionMedia = async (
    playback: Playback,
    tab: Socket<SocketData>,
    playbackId: string,
  ) => (await directMedia(playback, tab, playbackId, true)).prepared;
  // Web Audio may be asked for while a Device is away or its item is still being prepared, and the address is then one
  // that its page may not read: it loads once more. Says whether it does.
  const loadReadable = async (playback: Playback) => {
    const tab = playback.renderer,
      { playbackId } = stateOf(playback).player,
      load = tab && browserLoads.get(tab);
    // A change of speed makes it another load, of the same address.
    const isLoaded = () => {
      const now = browserLoads.get(tab!);
      return now?.source === load!.source && now.audioSource === load!.audioSource;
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
    if (!tab?.data.origin || load?.playbackId !== playbackId || !isNeeded()) return false;
    const media = await compressionMedia(playback, tab, playbackId!);
    // Its source may share itself with any page: then it was readable all along.
    if (media.source === load!.source && media.audioSource === load!.audioSource) return false;
    if (!isNeeded()) return false;
    playback.session.reload(media);
    return true;
  };
  // A tab that fails on a web provider's address it read straight from the source (a link tied
  // to Core's address, a provider that refuses browsers) loads again through Core's relay, once
  // per transport. Household sources were direct before and keep their first error.
  // Its error stands only if that preparation fails; a relay failure reports itself.
  const relayFallback = (
    tab: Socket<SocketData>,
    loaded: Extract<PlaybackCommand, { type: "load" }>,
    report: PlayerState,
  ) => {
    const playback = all().find((item) => item.renderer === tab || item.screens.has(tab));
    const { playbackId } = loaded;
    if (
      !playback ||
      mpvPlayback === playback ||
      sourceOf(playback) ||
      loaded.mpv ||
      relayedLoads.get(tab) === playbackId ||
      stateOf(playback).player.playbackId !== playbackId ||
      !(playback.synced ? playback.screens.has(tab) : playback.renderer === tab) ||
      playback.media?.playbackId !== playbackId ||
      !playback.media.publicNetwork ||
      !passThrough.direct(playbackId, [loaded.source, loaded.audioSource])
    )
      return false;
    relayedLoads.set(tab, playbackId);
    log(
      `relay fallback ${playback.id.slice(0, 8)}: ${nameOf(deviceOf(tab))} couldn't read its source directly (${safePlaybackError(report.error ?? "")}); loading it through Couch.`,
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
    // Another error from this load (a second media element, an hls.js fatal error) would put
    // the Session in "error", and it would then refuse the relayed load.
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
      },
    );
    return true;
  };
  // The group reports the sound; a screen adds the subtitles it shows. Paused in Where it plays, it keeps that message.
  const observeSynced = (playback: Playback) => {
    const { heard, seen } = playback;
    if (!heard || playback.carrying) return;
    const picture = seen?.playbackId === heard.playbackId ? seen : undefined;
    const waiting =
      playback.choosing && heard.status === "paused"
        ? { error: stateOf(playback).player.error }
        : {};
    playback.session.observe({
      ...heard,
      ...(picture
        ? {
            tracks: [
              ...(picture.tracks?.filter((track) => track.kind !== "audio") ?? []),
              ...(heard.tracks ?? []),
            ],
            subtitleDelay: picture.subtitleDelay,
          }
        : {}),
      ...waiting,
    });
  };
  const groupSelection = (playback: Playback) => {
    const audioSelection = playback.session.audioSelection();
    return audioSelection ? { audioSelection, audioTrack: audioSelection.index } : {};
  };
  // The track somebody chose is the current item's.
  const sourceSelection = (playback: Playback, isNext = false) => ({
    ...(isNext ? {} : groupSelection(playback)),
    audioLanguage: stateOf(playback).preferences?.profile.audioLanguage,
  });
  // Direct capture uses the same player and output ownership with a low-latency media transport. A receiver
  // that couldn't connect directly plays Core's buffered stream instead, once it is ready; the others are unaffected.
  const routeLive = (playback: Playback, sourceId: string) => {
    const source = live.source(sourceId),
      { player } = stateOf(playback);
    const load =
      playback.loaded?.playbackId === player.playbackId && active(player.status)
        ? playback.loaded
        : undefined;
    const failed = !!bufferFailed(playback);
    const relaying = !!source && !!load && !failed && relays(playback, sourceId);
    // Once the stream is ready the item reloads as the Session has it then, paused included; a failure is liveStreams' failed.
    if (relaying && !liveStreams.available(sourceId))
      void buffer(source)
        .then(() => {
          if (stateOf(playback).player.playbackId === load.playbackId) playback.session.reload();
        })
        .catch(() => {});
    const receivers = playback.outputs.flatMap((output) => {
      const socket = newest(output.deviceId),
        picture = output.picture && !!source?.video,
        sound = output.sound && !!source?.audio,
        relayed = live.relayed(sourceId, output.deviceId);
      const relay = relayed
        ? liveStreams.available(sourceId) && load
          ? liveUrl(
              sourceId,
              load.playbackId,
              output.deviceId,
              liveRendition(picture, sound),
              socket?.data.origin,
            )
          : null
        : undefined;
      return socket && (picture || sound) && !(relayed && failed)
        ? [
            {
              socket,
              deviceId: output.deviceId,
              picture,
              sound,
              volume: rendered(playback, output),
              relay,
            },
          ]
        : [];
    });
    // Prefer the first routed receiver while a relay waits; with none yet, keep the pending renderer for controls and reload.
    playback.renderer =
      (receivers.find((receiver) => receiver.relay !== null) ?? receivers[0])?.socket ?? null;
    live.route(
      playback.id,
      sourceId,
      load,
      receivers.flatMap(({ relay, ...receiver }) =>
        relay === null ? [] : [{ ...receiver, relay }],
      ),
    );
  };
  // A receiver whose connection failed plays Core's buffered stream instead.
  const liveFailed = (peer: ReturnType<typeof live.unreachable>, error: string) => {
    const playback = peer && playbacks.get(peer.playbackId);
    if (!peer || !playback) return;
    log(
      `live fallback ${playback.id.slice(0, 8)}: ${safePlaybackError(`Direct connection to ${nameOf(peer.deviceId)} failed (${error}); trying Couch's buffered stream.`)}`,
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
    playback.outputs.find((output) => output.sound && output.deviceId === deviceOf(tab));
  // The group is heard, or is told to do something else: the tab that carried it shows its picture, muted and
  // following the group's clock, or nothing.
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
      }),
    );
    send(tab, playerCommand({ type: "volume", volume: 0 }));
  };
  // The Device that plays on alone shows its picture in step with the group, so its own sound only opens. Both are
  // heard for a moment: neither begins or ends at once.
  const overlapMs = 150;
  const retire = (
    playback: Playback,
    group: NonNullable<Playback["synced"]>,
    tab: Socket<SocketData>,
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
  // Whether its tab has the sound of what it shows, too, and plays it as the group did here.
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
  // Whether the group plays here now, and so plays on when the others leave: loading the item would interrupt it. It
  // stays a group, for one Device, until something needs another load. FX play only by themselves, and pictures of raw
  // MPEG-TS follow only while there are more.
  const playsInGroup = (playback: Playback, output: Output | undefined) => {
    const { player } = stateOf(playback),
      { heard, loaded, screens } = playback,
      tab = output && newest(output.deviceId);
    return (
      !!tab &&
      !sourceOf(playback) &&
      !playback.session.pendingTransport &&
      !fxActive(playback.fx) &&
      !(output.picture && loaded?.mpegts) &&
      player.status === "playing" &&
      heard?.playbackId === player.playbackId &&
      heard.status === "playing" &&
      (output.sound ? sendspin.started(output.deviceId) : !!screens.get(tab)?.started)
    );
  };
  // A level reaches every player: a group's speakers, each receiver of a Direct live input at its own, else the renderer.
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
          }),
        );
    } else if (sourceId && mpvPlayback !== playback) routeLive(playback, sourceId);
    else deliver(playback, { type: "volume", volume: levelOf(playback) });
  };
  const groupMedia = async (playback: Playback, playbackId: string) => {
    const signal = AbortSignal.any([shutdown.signal, AbortSignal.timeout(30_000)]);
    const state = stateOf(playback),
      entry = state.queue.find((item) => item.id === state.currentEntryId);
    if (!entry || state.player.playbackId !== playbackId)
      throw new Error("This isn't playing anymore.");
    const output = {
        picture: playback.outputs.some((output) => output.picture),
        sound: playback.outputs.some((output) => output.sound),
      },
      tab = newest(playback.outputs.find((output) => output.picture)?.deviceId ?? "");
    const resolved =
      cachedResolution(playback, playbackId, output) ??
      sharedResolution(playback, entry, playbackId, output, tab, signal);
    const { headers = {}, ...media } = await repackaged(
      playback,
      playbackId,
      await resolved.media,
      signal,
    );
    const live =
      media.metadata?.endless ??
      (playback.media?.playbackId === playbackId && !!playback.media.live);
    // An endless stream's sound is the clock its pictures follow, so Core decodes it with no speaker too.
    const sound =
      (output.sound || (live && !media.radio && !media.mpegts)) && media.hasAudio !== false;
    const selected = sound
      ? await createSourcePreparation(signal, passThrough.reader(playbackId)).select(
          { ...media, headers },
          { picture: false, sound: true },
          sourceSelection(playback),
        )
      : media;
    // Core decodes this resolution's sound, so a speaker that joins later shares it.
    if (sound && resolved.output) resolved.output = { ...resolved.output, sound: true };
    const relay =
      sound &&
      (media.publicNetwork || !!selected.audioManifest || (!entry.liveSourceId && selected.hls));
    const core = relay
      ? await passThrough.prepare(
          playbackId,
          { ...selected, mpv: false },
          headers,
          { origin: await passThrough.coreOrigin(), userAgent: "Couch", relay: true },
          signal,
          true,
        )
      : selected;
    return {
      resolved,
      media: {
        playbackId,
        source: core.source,
        audioSource: core.audioSource,
        headers: relay ? {} : headers,
        publicNetwork: media.publicNetwork,
        live,
        mpegts: media.mpegts,
        audioOnly: media.audioOnly,
        hasAudio: media.hasAudio,
        duration: media.metadata?.duration ?? state.player.duration ?? undefined,
      },
    };
  };
  // What a listener hears now, to read a second time: the sound track that plays, always through Core's relay, which
  // knows its headers and renews its links. Only from the public internet: a paired device names this address.
  const audibleSource = async (
    playback: Playback,
    entry: QueueEntry,
    playbackId: string,
    signal: AbortSignal,
  ) => {
    const sound = { picture: false, sound: true };
    // A live link can die within a minute (RaiPlay's): the one that plays is spent, and a decoder waits for its renewals.
    const { headers = {}, ...media } = await (entry.endless
      ? resolveEntry(entry, playbackId, signal, null, playback, sound)
      : (
          cachedResolution(playback, playbackId, sound) ??
          sharedResolution(playback, entry, playbackId, sound, null, signal)
        ).media);
    await lookupPublic(new URL(media.source).hostname.replace(/^\[|\]$/g, "")).catch((error) => {
      throw error instanceof PublicNetworkError
        ? new SongRecognitionError(
            "This plays from a private address, so Couch can't listen in.",
            409,
          )
        : error;
    });
    const selection = sourceSelection(playback);
    const selected = await createSourcePreparation(signal, passThrough.reader(playbackId)).select(
      { ...media, headers },
      sound,
      selection,
    );
    const { source, audioSource = source } = await passThrough.prepare(
      playbackId,
      { ...selected, publicNetwork: true, mpv: false },
      headers,
      { origin: await passThrough.coreOrigin(), userAgent: "Couch", relay: true },
      signal,
      true,
    );
    return audioInput(audioSource, {}, signal, false, true, undefined, selection);
  };
  // People ask about what they just heard, so a recording is heard from a little earlier.
  const heardFrom = ({ session }: Playback) =>
    Math.max(0, Math.floor(session.clock ? positionAt(session.clock, Date.now()) : 0) - 8);
  // Delivery follows from outputs (#644 Delivery): one Device plays directly; outputs that span
  // Devices are Synced, and the Playback's Sendspin group takes over its sound where it is.
  const reconcile = (playback: Playback, keepsGroup = true) => {
    refreshTrims(playback);
    const sourceId = sourceOf(playback),
      source = sourceId && live.source(sourceId);
    const own = source && playback.outputs.find((output) => output.deviceId === heldOutOf(source));
    if (own) {
      playback.held = own;
      release(playback, own.deviceId, false);
      if (!playback.outputs.length) choose(playback, own.deviceId);
    }
    if (grouped(playback)) {
      const fresh = !playback.synced;
      if (playback.carrying && !soundOutput(playback, playback.carrying)) relieve(playback);
      live.closePlayback(playback.id);
      playback.synced ??= newGroup(playback);
      const { player } = stateOf(playback);
      const missingSound =
        !source &&
        playback.outputs.some((output) => output.sound) &&
        !!player.playbackId &&
        !cachedResolution(playback, player.playbackId, { picture: false, sound: true });
      // A screen that joins a group whose sound reads a raw MPEG-TS channel moves it to the repackaged one.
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
      // A first speaker cannot decode a prior picture-only resolution while its
      // audio is being selected. Admit it after the prepared group load instead.
      if (!missingSound) syncMembers(playback);
      // Cached audio still needs a replacement if an output edit retired its
      // pending selection. Unchanged reconciliations keep the current work.
      if (
        !preparing &&
        (fresh || missingSound || missingRepack || !!pending) &&
        playback.loaded?.playbackId === player.playbackId &&
        active(player.status)
      ) {
        // The Direct renderer keeps its picture, now muted and following the clock. Raw MPEG-TS
        // can't follow it, so that screen loads the repackaged playlist instead.
        const renderer = playback.renderer;
        if (!source && !playback.loaded?.mpegts && renderer) {
          if (
            playback.outputs.some(
              (output) => output.picture && output.deviceId === deviceOf(renderer),
            )
          )
            playback.screens.set(renderer, {
              playbackId: player.playbackId!,
              generation: playback.generation,
            });
          playback.carrying = renderer;
          playback.renderer = null;
          // Where it is heard no more, or not now, nothing has to go on.
          if (player.status !== "playing" || !soundOutput(playback, renderer)) relieve(playback);
        }
        if (source) {
          const group = playback.synced;
          // Session owns the current pause state, subtitles and selected tracks.
          // Clear only the delivered load until that canonical reload is ready.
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
            (error) => {
              if (
                playback.synced === group &&
                stateOf(playback).player.playbackId === player.playbackId
              )
                playback.session.observe({
                  ...stateOf(playback).player,
                  status: "error",
                  buffering: false,
                  error: error instanceof Error ? error.message : "This isn't shared anymore.",
                });
            },
          );
        } else {
          const group = playback.synced,
            loaded = playback.loaded,
            generation = playback.generation;
          const preparing: NonNullable<Playback["groupPreparation"]> = {
            group,
            generation,
            loaded,
            transport:
              playback.groupPreparation?.loaded === loaded
                ? { ...playback.groupPreparation.transport }
                : {},
          };
          playback.groupPreparation = preparing;
          const isCurrent = () =>
            playback.synced === group &&
            stateOf(playback).player.playbackId === player.playbackId &&
            grouped(playback) &&
            playback.loaded === loaded &&
            playback.generation === generation &&
            playback.groupPreparation === preparing;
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
              // How much later than it was sent the station's first sound was heard, stalls included. An Ogg station counts
              // from a time of its own, so it can seem to have played for longer than it was asked for: then nobody knows.
              const behindMs = asked && place && place.at - asked - place.position * 1000;
              group.send(
                transportLoad(
                  {
                    ...loaded,
                    ...media,
                    ...groupSelection(playback),
                    ...(loaded.radio && carrying && behindMs !== undefined && behindMs > -1000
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
                  preparing.transport,
                ),
              );
              syncMembers(playback);
              playback.groupPreparation = undefined;
            })
            .catch((error) => {
              if (isCurrent()) {
                playback.groupPreparation = undefined;
                relieve(playback);
                unavailable(
                  playback,
                  error instanceof Error ? error.message : "The sound didn't start. Try again.",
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
      // The group's play or pause carries on: its tab's picture loses the group's clock and may
      // report a pause before its own load arrives.
      const held = {
        paused: stateOf(playback).player.status === "paused",
        pauses: playback.session.pauses,
        position: playback.session.position,
      };
      const [output] = playback.outputs;
      const tab = output && newest(output.deviceId);
      const goesOn = !!tab && !source && canGoOn(playback, tab);
      const staysInGroup = !goesOn && keepsGroup && playsInGroup(playback, output);
      // Nothing is loaded now, so nobody waits for what a speaker that left was to play.
      if (goesOn || staysInGroup) playback.groupPreparation = undefined;
      if (staysInGroup) {
        syncMembers(playback);
        show(playback);
        return;
      }
      relieve(playback);
      if (goesOn) retire(playback, playback.synced, tab);
      else playback.synced.close();
      playback.synced = undefined;
      // A screen on the Device left plays on, with its sound; any other screen stops.
      const { playbackId } = stateOf(playback).player;
      if (tab && !source && playback.screens.get(tab)?.playbackId === playbackId)
        playback.screens.delete(tab);
      show(playback);
      if (tab && !source) {
        playback.renderer = tab;
        if (goesOn) {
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
              const output = playback.outputs.find((output) => output.deviceId === deviceOf(tab));
              if (
                !playback.synced &&
                playback.renderer === tab &&
                newest(deviceOf(tab)) === tab &&
                playback.generation === generation &&
                stateOf(playback).player.playbackId === playbackId &&
                output &&
                allows(output, output.local ? output.deviceId : "")
              ) {
                playback.resolved = resolved;
                playback.media = media;
                if (!goesOn) playback.session.reload(prepared, false, held);
              }
            },
            (error) => {
              if (
                !goesOn &&
                !playback.synced &&
                playback.renderer === tab &&
                playback.generation === generation &&
                stateOf(playback).player.playbackId === playbackId
              )
                unavailable(
                  playback,
                  error instanceof Error ? error.message : "The sound didn't start. Try again.",
                );
            },
          );
      }
    }
    if (source && !grouped(playback)) {
      // An online receiver reports for it, so an offline one doesn't close the others' peers. One whose
      // buffered stream failed can't: when only those are online, the playback shows the error.
      const failed = bufferFailed(playback);
      const output = playback.outputs.find(
        (output) =>
          ((output.picture && source.video) || (output.sound && source.audio)) &&
          newest(output.deviceId) &&
          !(failed && live.relayed(source.id, output.deviceId)),
      );
      playback.renderer = output ? (newest(output.deviceId) ?? null) : null;
      if (playback.renderer && active(stateOf(playback).player.status)) playback.session.reload();
      else {
        live.closePlayback(playback.id);
        if (failed && playback.outputs.some((output) => newest(output.deviceId)))
          unavailable(playback, failed);
      }
    }
    offline(playback);
  };
  // A Playback plays on while one of its outputs is online, and pauses and waits when none is,
  // however the last one left: its tab closed, or its Device moved to another Playback (#644 Offline).
  const offline = (
    playback: Playback,
    deviceId = playback.outputs[0]?.deviceId,
    brokeOff = false,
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
    if (playback.groupPreparation) playback.groupPreparation.transport.paused = true;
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
      // The one that comes next, while another still plays.
      next?: QueueEntry,
    ) => {
      signal.throwIfAborted();
      const { playbackId } = pending.resolved;
      const { headers = {}, preview: _preview, ...original } = resolved;
      // A move plays on one Device, which reads a raw channel itself; the group it leaves is no reason to repackage.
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
        stateOf(playback).queue.find((item) => item.id === stateOf(playback).currentEntryId);
      // A broadcast saved while live can resolve to a finished recording.
      let isLiveMedia = media.metadata?.endless ?? !!entry?.endless;
      // Resolution coverage can exceed this attempt's channels. A prospective
      // move retains its proposed selection until its destination is committed.
      const output = pending.moving
        ? (pending.resolved.output ?? { picture: true, sound: true })
        : { ...sourceOutput(playback) };
      const preparation = createSourcePreparation(signal, passThrough.reader(playbackId));
      // Select channels before probing or relaying any bytes. Direct has no Core
      // decoder; keep the original resolution for a later group/picture change.
      const selected = entry?.liveSourceId
        ? media
        : await preparation.select(
            { ...media, headers },
            output,
            sourceSelection(playback, !!next),
          );
      // Classify raw URLs from the selected rendition. resolveEntry keeps their
      // original URL, so selection runs once and picture can be restored later.
      // A finite HLS source keeps the image previews declared in the bytes read here.
      let preview: ReturnType<typeof hlsPreview>;
      if (!isLiveMedia && entry && /^https?:/.test(entry.source))
        isLiveMedia = await preparation
          .live(selected.source, selected, (master, media) => {
            preview = hlsPreview(master.url, master.lines.join("\n"), {
              url: media.url,
              text: media.lines.join("\n"),
            });
          })
          .catch(() => false);
      if (!isLiveMedia && preview) resolved.preview ??= preview;
      const prepared = entry?.liveSourceId
        ? media
        : await passThrough.prepare(
            playbackId,
            selected,
            headers,
            tab?.data.origin
              ? deviceTarget(tab, playbackId)
              : // Its Device left while this resolved. The load says so, unless it is back by then and plays this through Core.
                selected.publicNetwork
                ? { origin: await passThrough.coreOrigin(), userAgent: "Couch", relay: true }
                : null,
            signal,
            // Of the Device it moves to, not of the one that still plays it.
            webAudio(playback, tab ? deviceOf(tab) : undefined),
          );
      // An endless stream's sound is the clock its pictures follow, so Core decodes it with no speaker too.
      const groupSound =
        grouped(playback) &&
        (playback.outputs.some((output) => output.sound) ||
          (isLiveMedia && !media.radio && !media.mpegts)) &&
        media.hasAudio !== false;
      const coreSelected =
        groupSound && !entry?.liveSourceId
          ? await preparation.select(
              { ...media, headers },
              { picture: false, sound: true },
              sourceSelection(playback, !!next),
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
            { origin: await passThrough.coreOrigin(), userAgent: "Couch", relay: true },
            signal,
            true,
          )
        : coreSelected;
      const coreHeaders = coreRelay ? {} : headers;
      signal.throwIfAborted();
      if (playback.generation !== pending.generation || (!next && playback.pending !== pending)) {
        // Initial preparation can outlive an accepted output edit. Rebuild only
        // that current route; prospective moves still reject a changed mix.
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
      for (const output of playback.joining ? [playback.joining] : playback.outputs)
        requireOutput(output, output.local ? output.deviceId : "");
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
      signal: AbortSignal,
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
          // Outputs can change during resolution or byte preparation. Prepare
          // that current load for the current mix; prospective moves stay strict.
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
              entry = state.queue.find((item) => item.id === state.currentEntryId);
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
                output,
              ),
            };
            media = await pending.resolved.media;
          }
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
      output: { picture: boolean; sound: boolean },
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
      if (!media || media.metadata?.endless || playback.ahead?.next !== next) return;
      next.media = media;
      playback.session.prepared(playbackId, media);
    };
    playback.session = createSession(
      {
        ...store,
        ...saved,
        saveProgress(...progress) {
          const isWatched = store.saveProgress(...progress);
          // One that was queued has no list of its own that says what follows it.
          const [, item, entry, next] = progress;
          if (item.watched && item.lastPlayedAt && entry && !next && seriesOfEntry(entry))
            void continuing.follow(entry, item.lastPlayedAt);
          // The session may be in the middle of a write that goes with it.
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
                const source = live.source(entry?.liveSourceId ?? sourceOf(playback) ?? "");
                const output = (playback.joining ? [playback.joining] : mixOf(playback)).find(
                  (output) => output.deviceId === hostId(),
                );
                return output ? prepareOutput(output, source) : "";
              },
            }
          : {}),
        resolveSource: async (entry, playbackId, signal) => {
          // Solo resolves for the Device it moves to: its engine and origin choose formats and Pass-through.
          const tab = playback.next ?? decidingTab(playback);
          const output = { ...sourceOutput(playback) };
          return prepareResolution(
            {
              playbackId,
              vp9: tab?.data.vp9 ?? true,
              output,
              media: resolveEntry(entry, playbackId, signal, tab, playback, output),
            },
            tab,
            signal,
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
            signal,
          );
        },
        comesNext: (entry) => {
          if (!/^(web|https?):/.test(entry.source)) return;
          const tab = decidingTab(playback),
            output = { ...sourceOutput(playback) },
            key = aheadKey(entry, tab, playback, output);
          if (playback.ahead?.key !== key) {
            const media = resolveEntry(entry, AHEAD, shutdown.signal, tab, playback, output);
            media.catch(() => {}); // At its turn it's resolved as if this hadn't been tried.
            playback.ahead = { key, until: Date.now() + aheadMs, media };
          }
          const { ahead } = playback;
          if (
            (!ahead.next || ahead.next.pending.generation !== playback.generation) &&
            Date.now() < ahead.until &&
            // Else another player than now plays it: one that's left of a group goes on alone.
            grouped(playback) === !!playback.synced &&
            !placeOf(entry)
          )
            void prepareNext(entry, ahead, tab, output).catch(() => {});
        },
        takeNext: (entry) => {
          const { media, pending, playbackId } = nextOf(playback, entry) ?? {};
          // A group has had it open since then, and may play it already.
          if (!media || (!playback.synced && Date.now() >= playback.ahead!.until)) return;
          playback.ahead = undefined;
          playback.pending = pending;
          // The group's clock turns at once, and the last picture would follow it. Next stops that at once.
          hide(playback, stateOf(playback).player.status === "ended" ? playbackId : undefined);
          return { playbackId: playbackId!, media };
        },
        observe: (player) => subtitles.observe(player),
        stopped: (playbackId) => subtitles.stopped(playbackId),
        moved: (from, to) => subtitles.moved(from, to),
        entered: () => playback.entered?.(),
      },
    );
    playbacks.set(id, playback);
    return playback;
  };
  // The outputs Play on names, every Device's rights checked before any of them leaves what it plays.
  const namedOutputs = (on: PlayOutput[], actorId: string) =>
    on.map(({ deviceId, picture, sound }): Output => {
      requireControl(deviceId, actorId);
      if (on.length > 1 && !newest(deviceId)) throw new Error(`${nameOf(deviceId)} is offline.`);
      const allowed = outputFor(deviceId, actorId),
        // Only its sound, or only its picture, asks for that channel even where it isn't shared, to be refused.
        output = {
          ...allowed,
          picture: picture ?? (sound === false || allowed.picture),
          sound: sound ?? (picture === false || allowed.sound),
        };
      requireOutput(output, actorId);
      requireReplacement(deviceId, actorId);
      return output;
    });
  // A window looks at what it started, but one with an open Remote goes on with its TV. Play on ends that, and its (first)
  // Device is where the next Play goes. A shared source's place is only its own.
  const showPlay = (actorId: string, playback: Playback, deviceId: string, keeps: boolean) => {
    if (keeps) {
      remoteControllers.delete(actorId);
      savePlaysOn(actorId, deviceId);
    }
    if (!remoteControllers.has(actorId)) look(actorId, playback);
  };
  const splitOf = (on: PlayOutput[]) =>
    new Set(
      on
        .filter(({ picture, sound }) => picture === false || sound === false)
        .map((output) => output.deviceId),
    );
  // A mix as ordinary Play on `deviceId` goes on with it. Once a split left it without a Device online for the picture
  // or for the sound, that Device plays everything it may.
  const completed = (playback: Playback, deviceId: string, actorId: string) => {
    const online = playback.outputs.filter((output) => newest(output.deviceId));
    if (
      !playback.split?.has(deviceId) ||
      (online.some((output) => output.picture) && online.some((output) => output.sound))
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
        : output,
    );
  };
  // Every Play reserves here once its item has checked out. Ordinary Play keeps the mix it goes to, a held publisher
  // included, but leaves a Live that its own Device listens to. Play on isolates the Devices it names, held or in a mix,
  // which the actor then selects.
  const own = (
    actor: PlaybackActor | undefined,
    source?: LiveSource,
    place = playsOn(actor?.deviceId ?? hostId()).deviceId,
  ) => {
    const actorId = actor?.deviceId ?? hostId(),
      on = actor && playOn.get(actor),
      outputs = on && namedOutputs(on, actorId),
      deviceId = outputs?.[0]?.deviceId ?? place;
    requireControl(deviceId, actorId);
    // Named Devices keep a playback only where they are its whole mix: a held publisher stays with its programme.
    const stays = (playback: Playback) => {
      const mix = mixOf(playback).map((output) => output.deviceId);
      if (intentOf(playback) === "live") return !on && deviceId !== actorId;
      return (
        !on || (mix.length === on.length && on.every((output) => mix.includes(output.deviceId)))
      );
    };
    let playback = on ? servedBy(deviceId) : memberOf(deviceId);
    if (playback && stays(playback)) {
      requireProgramme(playback, actorId);
      // Who had or picked what was stopped here doesn't go on to what plays here now.
      if (isStopped(playback))
        for (const [id, { had, picked }] of views)
          if (id !== actorId)
            views.set(id, {
              had: had === playback.id ? undefined : had,
              picked: picked === playback.id ? undefined : picked,
            });
      // A shared source takes its outputs only once the Session admits it.
      const next = source ? playback.outputs : (outputs ?? completed(playback, deviceId, actorId));
      if (next !== playback.outputs) assign(playback, next);
    } else {
      if (playback && intentOf(playback) !== "live") requireProgramme(playback, actorId);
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
  // Before anything plays, everyone who queues fills the one Up next on the Couch computer. A Device that chose a place,
  // an open Remote and a TV start theirs where their Play goes.
  const queuesOn = (actorId: string) =>
    !chosen.has(actorId) &&
    !remoteControllers.has(actorId) &&
    !store.deviceTv(actorId) &&
    newest(hostId()) &&
    shares(hostId(), actorId)
      ? hostId()
      : undefined;
  // Control acts on the looked-at Playback; with none, it starts one.
  const viewed = (actor: PlaybackActor | undefined) => {
    const actorId = actor?.deviceId ?? hostId(),
      playback = lookedAt(actorId) ?? own(actor, undefined, queuesOn(actorId));
    requireProgramme(playback, actorId);
    return playback;
  };
  // Queue goes to what the window shows, if that plays. Only when it shows nothing that plays, it goes to what the house
  // hears, else to what was stopped there, else to a stopped list that has no Device left. The window then looks at the
  // list it added to. An open Remote and a TV queue on what they look at.
  const queued = (actor: PlaybackActor | undefined) => {
    const actorId = actor?.deviceId ?? hostId();
    if (remoteControllers.has(actorId) || actorId === hostId() || store.deviceTv(actorId))
      return viewed(actor);
    // One that has done nothing yet has nothing in view but what plays where its Play goes.
    const inView = views.has(actorId) ? lookedAt(actorId) : memberOf(playsOn(actorId).deviceId);
    // What somebody plays on their own Device alone, but the Couch computer, a window sees and controls, but doesn't add to
    // unasked.
    const isShared = ({ outputs }: Playback) =>
      outputs.length !== 1 || !outputs[0]?.local || outputs[0].deviceId === hostId();
    // Nobody hears a share that waits for a Device, and a Live has no Up next.
    const isHeard = (playback: Playback) => !!playback.outputs.length || !sourceOf(playback);
    const takesQueue = (playback: Playback) =>
      isShared(playback) && isHeard(playback) && intentOf(playback) !== "live";
    const playback =
      (inView?.outputs.length && goesOn(inView) ? inView : undefined) ??
      houseHears(actorId, (playback) => goesOn(playback) && takesQueue(playback)) ??
      (inView && isHeard(inView) ? inView : undefined) ??
      houseHears(actorId, takesQueue) ??
      own(actor, undefined, queuesOn(actorId));
    requireProgramme(playback, actorId);
    look(actorId, playback);
    return playback;
  };
  const mediaPlayback = (actor: PlaybackActor | undefined, playNow: boolean) =>
    playNow ? own(actor) : queued(actor);
  // A saved Playback with no outputs starts where ordinary Play would: on that Device's whole mix,
  // moved at once so none of it reloads on the way, or only on the Devices Play on names.
  const present = (playback: Playback, actor: PlaybackActor | undefined) => {
    const actorId = actor?.deviceId ?? hostId();
    requirePlayback(playback, actorId);
    if (!playback.outputs.length) {
      const on = actor && playOn.get(actor),
        named = on && namedOutputs(on, actorId),
        deviceId = named?.[0]?.deviceId ?? playsOn(actorId).deviceId,
        mix = on ? undefined : servedBy(deviceId),
        outputs =
          named ?? (mix ? completed(mix, deviceId, actorId) : [outputFor(deviceId, actorId)]);
      requireControl(deviceId, actorId);
      for (const output of outputs) requireReplacement(output.deviceId, actorId);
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
  // What is pressed in the player plays, or waits, in the Playback it shows, wherever that Device's own Play goes.
  const shownPlayback = (id: string, actor: PlaybackActor | undefined, playNow: boolean) => {
    const playback = playbacks.get(id);
    if (!playback) throw new Error("This isn't playing anymore.");
    requireProgramme(playback, actor?.deviceId ?? hostId());
    return playNow ? present(playback, actor) : playback;
  };
  // Solo (#644 Actions): the Device takes over the Playback's outputs, and the current item
  // continues there where it was.
  const sendTo = async (
    playback: Playback,
    output: Output,
    authorize: () => void,
    actor: string,
    resumes = !!playback.choosing,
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
      throw new ControllerError("It's already moving. Try again in a moment.", 409);
    const tab = newest(output.deviceId);
    if (!tab) throw new Error(`${nameOf(output.deviceId)} is offline.`);
    if (mpvPlayback === playback)
      throw new Error(`This channel plays only on ${nameOf(hostId())}.`);
    if (playback.outputs.length === 1 && playback.outputs[0]!.deviceId === output.deviceId) return;
    // Where the group plays already just as it should, the others only leave. Subtitles are each screen's own. A
    // station has no picture, though the move asks for one.
    const here = playback.outputs.find(({ deviceId }) => deviceId === output.deviceId),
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
    // The output chosen for a waiting shared source starts it rather than resuming a pause it never had, as Play does.
    const { playbackId } = stateOf(playback).player;
    if (resumes && playbackId)
      await playback.session.command({ type: "pause", playbackId, paused: false }, permitted);
    const moving = (playback.moving = Symbol());
    const generation = playback.generation,
      source = live.source(sourceOf(playback) ?? "");
    const current = () => {
      permitted();
      if (
        playback.moving !== moving ||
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
      if (playback.moving === moving) {
        if (playback.pending?.moving === moving) playback.pending = undefined;
        playback.next = undefined;
        playback.joining = undefined;
        playback.moving = undefined;
      }
    }
    broadcast();
  };
  // Play on a Playback whose last Device was switched off: it goes on where the actor's Play goes, a TV's on that
  // TV, which never leaves another Playback for it.
  const resume = async (playback: Playback, authorize: () => void, actor: string) => {
    const tv = store.deviceTv(actor),
      deviceId = tv ? actor : playsOn(actor).deviceId;
    const free = () => {
      authorize();
      requireControl(deviceId, actor);
      const other = memberOf(deviceId);
      if (other && other !== playback)
        throw new ControllerError(
          `${nameOf(deviceId)} is playing something else. Stop it there, then press Play again.`,
          409,
        );
    };
    free();
    try {
      playback.resuming = sendTo(playback, outputFor(deviceId, actor), free, actor, true);
      await playback.resuming;
    } catch (error) {
      // It waits as before, so a Device that joins later doesn't start it for a Play that failed.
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
  // Where it plays (#644 Actions): a Device's sound joins or leaves, and a screen's tile toggles
  // its picture. A speaker's delay is its own (Sendspin).
  const requireOutputDelay = (playback: Playback, deviceId: string) => {
    // Direct playback has no shared clock to align with; the saved value waits for the next group.
    if (!syncing(playback, deviceId))
      throw new ControllerError(
        `Sync adjustment applies while ${nameOf(deviceId)} plays in sync with other devices.`,
        409,
      );
  };
  const setOutput = async (
    playback: Playback,
    deviceId: string,
    change: { picture?: boolean; sound?: boolean; delay?: number },
    authorize: () => void,
    actor: string,
  ) => {
    authorize();
    requireOutput(
      {
        deviceId,
        picture: change.picture === true,
        sound: change.sound === true || change.delay !== undefined,
      },
      actor,
    );
    if (change.picture || change.sound) requireReceiver(playback, deviceId);
    if (change.delay !== undefined) {
      requireOutputDelay(playback, deviceId);
      sendspin.setDelay(deviceId, change.delay);
    }
    if (change.picture === undefined && change.sound === undefined) return;
    // A change while the Device is still joining applies to the output it joins with.
    const joining = playback.joining?.deviceId === deviceId ? playback.joining : undefined;
    const current = playback.outputs.find((output) => output.deviceId === deviceId) ?? joining;
    if (current)
      requireOutput(
        {
          deviceId,
          picture: change.picture !== undefined && current.picture,
          sound: change.sound !== undefined && current.sound,
        },
        actor,
      );
    const next: Output = {
      deviceId,
      picture: change.picture ?? current?.picture ?? false,
      sound: change.sound ?? current?.sound ?? false,
      local: current?.local || deviceId === actor,
    };
    requireOutput(next, next.local ? deviceId : actor);
    if (next.sound && !current?.sound) prepareOutput(next, live.source(sourceOf(playback) ?? ""));
    if (next.picture !== current?.picture || next.sound !== current?.sound)
      playback.split?.delete(deviceId);
    if (joining) {
      Object.assign(joining, next);
      return;
    }
    if (!current && !playback.outputs.length) {
      if (next.picture || next.sound) await sendTo(playback, next, authorize, actor);
      return;
    }
    const playbackId = stateOf(playback).player.playbackId,
      source = live.source(sourceOf(playback) ?? ""),
      tab = playback.renderer,
      joinsLive = source?.intent === "live" && !memberOf(deviceId);
    let direct: Awaited<ReturnType<typeof directMedia>> | undefined;
    // Keep the current renderer and output intent until changed Direct channels
    // are ready. A failed preparation leaves the same enable request retryable.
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
      direct = await directMedia(playback, tab, playbackId, webAudio(playback), next);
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
      // A Device serves one Playback, so it leaves the one it served (#644 Outputs).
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
      playback.outputs = playback.outputs.map((output) => (output === current ? next : output));
    }
    playback.generation = (playback.generation ?? 0) + 1;
    // As in sendTo, an output a waiting shared source uses starts it.
    if (
      playback.choosing &&
      source &&
      playbackId &&
      ((next.picture && source.video) || (next.sound && source.audio))
    ) {
      await playback.session.command({ type: "pause", playbackId, paused: false }, authorize);
      // A group that waited through Next was never sent the item it held: it loads it now.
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
    // A screen that joins a synced Playback loads the picture for itself and follows the clock.
    reconcile(playback);
    if (direct) {
      playback.resolved = direct.resolved;
      playback.media = direct.media;
      playback.session.reload(direct.prepared);
    }
    if (!playback.synced && current && next.sound !== current.sound) level(playback);
    broadcast(joinsLive ? [deviceId, actor] : undefined);
  };
  // The whole arrangement at once (Action "arrange"). Only what changes needs a right, so another Device's private
  // picture may stay while its shared sound goes.
  const arrange = async (
    playback: Playback,
    on: PlayOutput[],
    authorize: () => void,
    actor: string,
  ) => {
    const currentOf = (deviceId: string) =>
      playback.outputs.find((output) => output.deviceId === deviceId);
    const allowed = () => {
      authorize();
      const joining = namedOutputs(
        on.filter(({ deviceId }) => !currentOf(deviceId)),
        actor,
      );
      if (joining.length && mpvPlayback === playback)
        throw new Error(`This channel plays only on ${nameOf(hostId())}.`);
      const next = on.flatMap(({ deviceId, picture, sound }): Output[] => {
        const joins = joining.find((output) => output.deviceId === deviceId);
        if (joins) return [joins];
        const current = currentOf(deviceId)!;
        const output = {
          ...current,
          picture: picture ?? current.picture,
          sound: sound ?? current.sound,
        };
        return output.picture || output.sound ? [output] : [];
      });
      if (!next.length) throw new Error("Choose a device that plays it.");
      for (const { deviceId } of joining) {
        if (!newest(deviceId)) throw new Error(`${nameOf(deviceId)} is offline.`);
        requireReceiver(playback, deviceId);
      }
      for (const current of playback.outputs) {
        const changed = next.find((output) => output.deviceId === current.deviceId);
        requireOutput(
          {
            deviceId: current.deviceId,
            picture: (changed?.picture ?? false) !== current.picture,
            sound: (changed?.sound ?? false) !== current.sound,
          },
          actor,
        );
      }
      const touched = new Set([...on, ...playback.outputs].map((output) => output.deviceId));
      if ([...touched].some((deviceId) => lockedByLive(actor, deviceId, playback)))
        throw new ControllerError(LIVE_AUDIENCE_ONLY, 403);
      return next;
    };
    if (playback.moving)
      throw new ControllerError("It's already moving. Try again in a moment.", 409);
    if (!playback.outputs.length) throw new ControllerError("Play it somewhere first.", 409);
    const next = allowed(),
      left = playback.outputs
        .map((output) => output.deviceId)
        .filter((deviceId) => !next.some((output) => output.deviceId === deviceId));
    const [only] = next;
    // One Device alone plays it directly, which the move prepares. Nothing to move where it plays already.
    if (next.length === 1 && only) {
      const current = currentOf(only.deviceId);
      if (current && !left.length)
        await setOutput(
          playback,
          only.deviceId,
          { picture: only.picture, sound: only.sound },
          authorize,
          actor,
        );
      else await sendTo(playback, only, () => void allowed(), actor);
    } else {
      const source = live.source(sourceOf(playback) ?? "");
      for (const output of next) {
        const current = currentOf(output.deviceId);
        if (output.sound && !current?.sound) prepareOutput(output, source);
        if (output.picture !== current?.picture || output.sound !== current?.sound)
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
  // A Device's volume or mute reaches its player live, Direct or Synced.
  const setSound = async (
    deviceId: string,
    change: { volume?: number; muted?: boolean },
    authorize: () => void,
    actor: string,
  ) => {
    const permitted = () => {
      authorize();
      requireOutput({ deviceId, picture: false, sound: true }, actor);
    };
    permitted();
    if (systemAudio && deviceId === hostId()) {
      if (change.volume !== undefined) await soundRouting!.volume(change.volume, permitted);
      if (change.muted !== undefined) await soundRouting!.mute(change.muted, permitted);
      return;
    }
    const previous = soundOf(deviceId);
    // A finger may end where it began, with its speaker still at the step before.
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
      // The old group would keep playing at its previous level through a mute.
      playback.leaving?.end();
      level(playback);
    }
    broadcast();
  };
  // Ten steps a second for every Device in a room would each be written to the disk and to every page.
  const moveTo = (
    deviceIds: string[],
    volumes: number[],
    by: Socket<SocketData>,
    levels?: number[],
  ) => {
    for (const [index, deviceId] of deviceIds.entries()) {
      requireOutput({ deviceId, picture: false, sound: true }, deviceOf(by));
      // The TV's system tells everyone of each change itself, so it only takes the last.
      if (!systemAudio || deviceId !== hostId())
        moving.set(deviceId, { volume: volumes[index]!, by, before: levels?.[index] });
    }
    for (const playback of new Set(deviceIds.map(servedBy))) if (playback) level(playback);
  };
  // What the last volume was refused for, or no longer reached, plays at its saved level again, as every page shows it.
  const endMoving = (by: Socket<SocketData>, deviceId?: string) => {
    for (const [id, step] of moving)
      if (step.by === by && (deviceId ?? id) === id) {
        moving.delete(id);
        const playback = servedBy(id);
        if (playback) level(playback);
      }
  };
  // Kept wherever it plays, and heard at once: by itself here, in a group with what its page is told (flush).
  const setTone = async (deviceId: string, tone: Tone, authorize: () => void, actor: string) => {
    authorize();
    requireOutput({ deviceId, picture: false, sound: true }, actor);
    store.saveDeviceSound(deviceId, { tone });
    broadcast([deviceId, actor]);
    const playback = servedBy(deviceId);
    if (!playback) return;
    level(playback);
    if ((await loadReadable(playback)) || playback.synced || sourceOf(playback)) return;
    const { playbackId } = stateOf(playback).player;
    if (playbackId) sendPlayer(playback, { type: "tone", playbackId, tone: toneIn(playback) });
  };
  // Several Devices move together: the loudest reaches `volume`, the others keep their proportion.
  // In a Playback they move from what they play at, its trim included, and keep their proportion even from a trim at 0,
  // or from a Volume at 0: that remembers the levels it silenced, since the 0 it gives each Device holds no proportion.
  const setVolume = async (
    deviceIds: string[],
    volume: number,
    authorize: () => void,
    actor: string,
    movedBy?: Socket<SocketData>,
    playback?: Playback,
  ) => {
    const at = deviceIds.map((id) => playsAt(playback, id)),
      own = deviceIds.map((id) => soundOf(id).volume),
      silenced = deviceIds.map((id) => playback?.silenced?.get(id) ?? 0);
    const levels = [at, own, silenced].find((levels) => Math.max(0, ...levels)) ?? at,
      loudest = Math.max(0, ...levels);
    const volumes = levels.map((level) =>
      loudest ? Math.round((level * volume) / loudest) : volume,
    );
    if (movedBy) return moveTo(deviceIds, volumes, movedBy, playback && levels);
    for (const [index, id] of deviceIds.entries())
      await setSound(id, { volume: volumes[index] }, authorize, actor);
    if (playback && !volume && loudest)
      playback.silenced = new Map(deviceIds.map((id, index) => [id, levels[index]!]));
  };
  // All changes only sound the actor may control; private speakers retain their chosen attenuation.
  // Outputs and their consent are runtime state. Restart restores queues and All without outputs.
  const setTrim = (playback: Playback, trim: number, actor: string) => {
    for (const output of playback.outputs)
      if (output.sound) {
        if (!outputFor(output.deviceId, actor).sound)
          playback.privateTrims.set(output.deviceId, trimOf(playback, output.deviceId));
        else playback.privateTrims.delete(output.deviceId);
      }
    playback.mixTrim = trim;
    playback.trimActor = actor;
    store.playback(playback.id).saveMixTrim(trim);
    playback.leaving?.end();
    level(playback);
    broadcast();
  };
  // Raising sound while All is at 0 brings All back to 100; muted and 0-level Devices stay silent.
  const unsilence = (playback: Playback | undefined, actor = hostId()) => {
    if (playback?.mixTrim === 0 && intentOf(playback) !== "live") setTrim(playback, 100, actor);
  };
  // A Device's own outputs stay its own; the channels it gives others end with its consent, held ones too.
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
        if (next.picture === output.picture && next.sound === output.sound) continue;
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
            // Withdrawing the last destination cancels its initial preparation,
            // preserving the permission reason rather than a later stale-work error.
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
        } else playback.outputs = playback.outputs.map((item) => (item === output ? next : item));
      }
      // A live source plays only where an output uses it. Once consent leaves none, the shared
      // outputs it cannot use leave too, and it waits in Where it plays; private ones stay. As when
      // consent ends entirely, their controllers follow its publisher, where the choice resumes it.
      // Core's own source (AirPlay) has no publishing Device: they keep the playback that waits.
      const source = changed && live.source(sourceOf(playback) ?? "");
      if (
        source &&
        !playback.outputs.some(
          (output) => (output.picture && source.video) || (output.sound && source.audio),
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
            `${nameOf(changed!)} doesn't let others play this there. Choose another device.`,
          );
      }
      const trimChanged = refreshTrims(playback);
      if (changed || trimChanged) {
        playback.generation = (playback.generation ?? 0) + 1;
        // What it needs after a group, reconcile loads: the last load was for another Device.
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

  // What every window shares, whichever Playback it looks at.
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
  // State goes out once per turn of the event loop: a hundred speakers leaving at once send one
  // state, not a hundred to every socket, which filled the 4 MB above and dropped every client (#644 ticket 10).
  let pending: "all" | Set<string> | undefined;
  const tell = (to: "all" | string[]) => {
    if (!pending) setImmediate(flush);
    pending = to === "all" || pending === "all" ? "all" : new Set([...(pending ?? []), ...to]);
  };
  // Given devices hear it at once, every other page at its own moment within a second, soon enough for others' names and
  // states, together with what else came until then. Fifty pages told in one go fill a 100 Mbit line for 25 ms, and
  // Live's sound waits behind them. Twenty moments of 48 ms: a second holds even when timers run a little late.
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
    // Once whoever changes something is through: Next moves the queue on before it takes what is ready.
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
  // Each who opens the page, joins a Live, starts to hear it or falls behind would else have the room written to every
  // other page: for fifty who come at once 200 times to each of fifty phones, which draw it, while Live's sound waits.
  // Those who play something else together hear at once: one speaker less concerns them all.
  const devicesChanged = (devices?: string[]) =>
    broadcast(
      devices?.every((id) => {
        const playback = memberOf(id);
        if (playback) return intentOf(playback) === "live";
        // Where another page's Play goes to it, that changes once it's gone.
        return id !== hostId() && ![...chosen].some(([by, to]) => to === id && by !== id);
      })
        ? devices
        : undefined,
    );
  const flush = () => {
    const to = pending;
    if (!to) return;
    pending = undefined;
    settleViews();
    if (closed || !sockets.size) return;
    const hears = (socket: Socket<SocketData>) => to === "all" || to.has(deviceOf(socket));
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
    // Its publisher hears this after any message already being sent, which may still ask for the upload.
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
    // A speaker's delay is its player's own, as it last reported it; it applies while the speaker is in sync.
    // Its state gathers what it reports and what Core sees, worst first.
    const outputsOf = (playback: Playback) =>
      playback.outputs.map((output): Output => {
        const sourceId = sourceOf(playback);
        const delay = sendspin.delay(output.deviceId);
        const { player } = stateOf(playback);
        const tab = newest(output.deviceId),
          screen = tab && playback.screens.get(tab),
          current =
            screen?.playbackId === player.playbackId && screen.generation === playback.generation;
        const screenError = output.picture && current ? screen.error : undefined;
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
            : output.sound && playback.synced && sendspin.stalled(output.deviceId)
              ? "stalled"
              : player.status !== "paused" && joining
                ? "joining"
                : (output.picture && behind?.picture) || (output.sound && behind?.sound)
                  ? "behind"
                  : liveRelayed || (!!tab && relayedLoads.get(tab) === player.playbackId)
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
    const outputViews = new Map(all().map((playback) => [playback, outputsOf(playback)]));
    const shared = {
      ...common,
      playbacks: all().map((playback): PlaybackSummary => {
        const state = stateOf(playback);
        const cursor = state.queue.findIndex(
          (entry) => entry.id === (state.currentEntryId ?? state.queueCursorEntryId),
        );
        const loaded =
          playback.loaded?.playbackId === state.player.playbackId ? playback.loaded : undefined;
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
          // Shown 40 points high, beside its name.
          thumbnail: pickImage(current?.images, { width: 200 })?.url ?? current?.thumbnail,
          ...(mediaId ? { mediaId } : {}),
          ...(state.player.playbackId ? { playing: state.player.playbackId } : {}),
          running: isRunning(playback) || undefined,
          status: state.player.status,
          outputs: outputViews.get(playback)!,
          // A room left alone still hears its group (playsInGroup), not its own player.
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
          ...(common.askEveryDevice && playback.choosing ? { choosing: playback.choosing } : {}),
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
    const views = new Map<string, string>();
    const couchViews = new Map<string, string>();
    const outputMessages = new Map<Playback | undefined, string>();
    // Windows that saw the same share one edit too. The whole list to each of fifty listeners is a megabyte at once,
    // and Live's sound waits behind it on the network.
    const edits = new Map<string, { message: string; text: string }>();
    const edited = (part: SessionPart, before: string, message: string) => {
      const known = edits.get(before);
      if (known?.message === message) return known.text;
      const edit = JSON.stringify({
        type: "edit",
        part,
        edit: editOf(before, message),
      } satisfies ServerMessage);
      const text = edit.length < message.length ? edit : message;
      edits.set(before, { message, text });
      return text;
    };
    // A synchronous flush shares level reads, then discards them before the next change.
    const levels = new Map<Playback | undefined, Map<string, number>>();
    const levelAt = (playback: Playback | undefined, deviceId: string) => {
      let projected = levels.get(playback);
      if (!projected) {
        projected = new Map();
        levels.set(playback, projected);
      }
      if (!projected.has(deviceId)) projected.set(deviceId, playsAt(playback, deviceId));
      return projected.get(deviceId)!;
    };
    const hearing = new Set(
      all().flatMap((playback) => [
        ...(playback.synced ? members(playback).map((member) => member.deviceId) : []),
        ...(playback.leaving ? [playback.leaving.deviceId] : []),
      ]),
    );
    for (const socket of sockets) {
      if (!hears(socket)) continue;
      const actor = deviceOf(socket);
      const privateIds = new Set<string>();
      // The device that shares sees who receives its own share, by name and state, even privately: its source stays.
      const ownShares = new Set<string>();
      for (const playback of playbacks.values()) {
        if (controls(playback, actor)) continue;
        privateIds.add(playback.id);
        if (live.source(sourceOf(playback) ?? "")?.deviceId === actor) ownShares.add(playback.id);
      }
      // Windows with the same private Playbacks share one serialized Couch view for this flush.
      const couchView = [...privateIds].map((id) => (ownShares.has(id) ? `${id}+` : id)).join(",");
      if (!couchViews.has(couchView)) {
        const summaries = shared.playbacks.map((summary): PlaybackSummary =>
          privateIds.has(summary.id)
            ? {
                ...summary,
                title: undefined,
                series: undefined,
                thumbnail: undefined,
                mediaId: undefined,
                playing: undefined,
                liveSourceId: ownShares.has(summary.id) ? summary.liveSourceId : undefined,
                private: true,
              }
            : summary,
        );
        couchViews.set(
          couchView,
          JSON.stringify({
            type: "couch",
            couch: { ...shared, playbacks: summaries },
          } satisfies ServerMessage),
        );
      }
      const target = lookedAt(actor),
        playback = target && !privateIds.has(target.id) ? target : undefined,
        device = selected(actor),
        moves = controlled(playback, actor);
      // The one Volume: the loudest level the sound it moves plays at, so it reaches what it shows, kept while muted
      // like each Device's fader. Without any, the window shows the Playback's level and can't change it.
      const volume = Math.round(
          Math.max(
            0,
            ...(moves.length ? moves : sounding(playback, device)).map((id) =>
              levelAt(playback, id),
            ),
          ),
        ),
        actions = capabilities(target, actor),
        playsOnView = playsOn(actor),
        view = `${playback?.id}:${device}:${volume}:${JSON.stringify([actions, playsOnView])}`;
      const state = playback ? stateOf(playback) : idle();
      if (!views.has(view)) {
        const { queue: _queue, outputs: _outputs, ...session } = state;
        // Where it plays goes as its clock's anchor, so a window anchors where a clock message would.
        const clock = playback?.session.clock,
          anchored = clock?.playbackId === state.player.playbackId ? clock : undefined;
        views.set(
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
          } satisfies ServerMessage),
        );
      }
      if (!outputMessages.has(playback))
        outputMessages.set(
          playback,
          JSON.stringify({
            type: "outputs",
            outputs: playback ? outputViews.get(playback)! : [],
          } satisfies ServerMessage),
        );
      // Each part goes only when it changed for this window.
      const sent = sentStates.get(socket) ?? {};
      sentStates.set(socket, sent);
      const queue = queueMessage(state.queue, actor);
      // The window takes a queue with the Playback that follows it, so that goes again too.
      if (sent.queue !== queue) sent.playback = undefined;
      for (const [part, message] of [
        ["couch", couchViews.get(couchView)!],
        ["queue", queue],
        ["playback", views.get(view)!],
        ["outputs", outputMessages.get(playback)!],
      ] as const)
        if (sent[part] !== message) {
          const before = socket.data.edits ? sent[part] : undefined;
          sent[part] = message;
          send(socket, before ? edited(part, before, message) : message);
        }
      // The newest tab of each synced speaker plays its sound over Sendspin; a screen follows its clock.
      const listen = hearing.has(deviceOf(socket)) && newest(deviceOf(socket)) === socket,
        watch = all().some((playback) => playback.screens.has(socket));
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
  const publish = (playback: Playback, state: SessionState, clock?: PlaybackClock) => {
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
    const message = JSON.stringify({ type: "clock", ...clock } satisfies ServerMessage);
    for (const socket of sockets)
      if (lookedAt(deviceOf(socket)) === playback && controls(playback, deviceOf(socket)))
        send(socket, message);
  };
  // When the queue ends, the Playback ends (#644 End).
  const settle = (playback: Playback) => {
    if (playbacks.get(playback.id) !== playback) return;
    // Its Undo needs it a while longer.
    if (playback.session.stoppedId || playback.session.holdsRemoval) return;
    const state = stateOf(playback);
    const cursor = state.queue.findIndex(
      (entry) => entry.id === (state.currentEntryId ?? state.queueCursorEntryId),
    );
    // After a restart, what Autoplay had left waits with its item.
    const done =
      (state.currentEntryId === null && !state.autoplay?.total) ||
      (state.player.status === "ended" && !state.autoplay?.pending);
    if (!done || state.queue.length > cursor + 1) return;
    live.closePlayback(playback.id);
    playbacks.delete(playback.id);
    for (const output of [...playback.outputs]) release(playback, output.deviceId, false);
    radioProgramme?.remove(playback.id);
    playback.synced?.close();
    hide(playback);
    playback.session.close();
    try {
      store.forgetPlayback(playback.id);
    } catch {
      /* A stale row is dropped at the next start. */
    }
    broadcast();
  };
  const invalidate = (...domains: Domain[]) => {
    if (closed) return;
    const versions = { ...common.versions };
    for (const domain of domains) versions[domain] = (versions[domain] ?? 0) + 1;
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
  // The watching profile and its preferences are the same in every Playback.
  const setViewing = (profile: WatchingProfile, reset = false) => {
    common.activeProfile = profile;
    common.preferences = store.playbackPreferences(profile.id);
    for (const playback of all()) playback.session.viewing(profile, common.preferences, reset);
  };
  const busy = (mediaId?: string) => all().some((playback) => playback.session.busy(mediaId));
  const viewing: Viewing = {
    get state() {
      const views = all().map(stateOf);
      return {
        activeProfile: common.activeProfile,
        queue: views.flatMap((view) => view.queue),
        currentEntryId: views.find((view) => view.currentEntryId)?.currentEntryId ?? null,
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
          409,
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
          409,
        );
      const active = common.activeProfile.id === id;
      const profile = store.removeProfile(id, expectedName);
      for (const playback of all()) playback.session.forgetProfile(id);
      if (active) setViewing(profile, true);
      invalidate("progress");
      return profile;
    },
    selectProfile(id) {
      if (busy())
        throw new ViewingError("Stop playback before selecting another watching profile.", 409);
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
        placement,
      );
    },
    playHistory: (mediaId, startAt, authorize, playedBy, selection) => {
      // Checked before Play on moves its Device; the Session checks the rest.
      if (!store.sharedProgress(mediaId)) throw new ViewingError("It's no longer in Played.", 404);
      const saved =
        all()
          .flatMap((playback) => stateOf(playback).queue)
          .find((entry) => playbackMediaId(entry) === mediaId) ?? store.historySource(mediaId);
      if (!saved || playbackMediaId(saved) !== mediaId)
        throw new ViewingError("Couch doesn't know this anymore. Search for it again.", 409);
      // The item a waiting list stopped at goes on with that list.
      const waiting = selection
        ? undefined
        : all().findLast((playback) => {
            const { queue, queueCursorEntryId } = stateOf(playback);
            const place = queue.find((entry) => entry.id === queueCursorEntryId);
            return !playback.outputs.length && place && playbackMediaId(place) === mediaId;
          });
      const playback = waiting ? present(waiting, playedBy) : own(playedBy);
      playback.session.playHistory(
        mediaId,
        startAt,
        authorizePlayback(playback, authorize, playedBy?.deviceId ?? hostId()),
        playedBy,
        selection,
      );
    },
  };
  // mpv stays in "error" while it keeps playing (a refused compressor) and publishes every second.
  let mpvFailure = "";
  const mpv = createMpv((player) => {
    const failure =
      mpvPlayback && player.status === "error" ? `${player.playbackId} ${player.error}` : "";
    if (mpvPlayback && failure && failure !== mpvFailure)
      logPlaybackError(mpvPlayback.id, "mpv", mpvPlayback.media?.source, player.error ?? "");
    mpvFailure = failure;
    mpvPlayback?.session.observe(player);
  });
  const passThrough = createPassThrough(
    (playbackId) =>
      !!playing(playbackId) || all().some(({ ahead }) => ahead?.next?.playbackId === playbackId),
    undefined,
    sourceFailed,
  );
  const repacks = createRepacks((playbackId) => {
    const playback = playing(playbackId);
    return !!playback?.synced && active(stateOf(playback).player.status);
  });
  // A link can die within a minute: after a long pause before its turn the next item is resolved again.
  const aheadMs = 30_000;
  // In the log, for the ID of the playback that isn't there yet.
  const AHEAD = "ahead";
  // A film begins as it always did: its picture has to be there with it.
  const isMusic = (entry: QueueEntry, { audioOnly }: MediaSource) => {
    const url = entry.source.replace(/^web:/, "");
    return (
      audioOnly ||
      ["youtube", "spotify"].includes(providerForUrl(url) ?? "") ||
      audioExtensions.has(new URL(url).pathname.split(".").at(-1)!.toLowerCase())
    );
  };
  const placeOf = (entry: QueueEntry) => store.sharedProgress(playbackMediaId(entry)!)?.position;
  const aheadKey = (
    { id, quality }: QueueEntry,
    tab: Socket<SocketData> | null | undefined,
    playback: Playback,
    { picture, sound }: { picture: boolean; sound: boolean },
  ) => {
    const { speed, subtitleLanguage } = stateOf(playback).preferences?.profile ?? {},
      vp9 = tab?.data.vp9 ?? true;
    return JSON.stringify([id, quality, vp9, subtitleLanguage, speed, picture, sound]);
  };
  // What its player has ready, if this entry still comes next, in the same quality and on the same Devices.
  const nextOf = (playback: Playback, entry = playback.session.upNext) => {
    const { ahead, generation } = playback;
    return entry &&
      ahead?.next?.media &&
      ahead.next.pending.generation === generation &&
      ahead.key === aheadKey(entry, decidingTab(playback), playback, sourceOutput(playback))
      ? ahead.next
      : undefined;
  };
  // A group's speakers may have its first seconds already, for when the current item ends.
  const forgetNext = (playback: Playback) => {
    if (playback.ahead?.next?.media) playback.synced?.send({ type: "next" });
    if (playback.ahead) playback.ahead.next = undefined;
  };
  // Each resolution keeps its renewal where a later load can see whether it is dead (reusable).
  function resolveEntry(...args: Parameters<typeof resolveEntryOnce>) {
    const media = resolveEntryOnce(...args);
    void media.then(
      ({ renewal }) => renewal && renewals.set(media, renewal),
      () => {},
    );
    return media;
  }
  async function resolveEntryOnce(
    entry: QueueEntry,
    playbackId: string,
    signal: AbortSignal,
    tab: Socket<SocketData> | null | undefined,
    playback: Playback,
    output = sourceOutput(playback),
  ): Promise<MediaSource & { headers?: Record<string, string> }> {
    if (entry.liveSourceId) {
      const source = live.source(entry.liveSourceId);
      if (!source) throw new Error("That isn't shared anymore.");
      if (grouped(playback) && !playback.joining) await buffer(source, signal);
      signal.throwIfAborted();
      if (live.source(source.id) !== source) throw new Error("That isn't shared anymore.");
      return {
        source: source.audioDelivery === "pcm" ? "" : liveUrl(source.id, playbackId, "core", "av"),
        ...(source.audioDelivery === "pcm" ? { liveSourceId: source.id } : { hls: true }),
        audioOnly: !source.video,
        hasAudio: source.audio,
        metadata: { endless: true },
      };
    }
    if (entry.source.startsWith("web:")) {
      const { ahead } = playback;
      if (ahead?.key === aheadKey(entry, tab, playback, output) && Date.now() < ahead.until) {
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
          output,
        );
      } catch (error) {
        if (playbackId === AHEAD) throw error;
        const message = safePlaybackError(
          error instanceof Error ? error.message : "Couch couldn't open this.",
        );
        logMediaDiagnostic("resolve-failed", playbackId, {
          canceled: signal.aborted,
          error: message,
        });
        const timedOut =
          signal.reason instanceof DOMException && signal.reason.name === "TimeoutError";
        if ((!signal.aborted || timedOut) && !(error instanceof UnavailableError)) {
          reportPlaybackFailure("resolve", mediaAddress(entry.source.slice(4)).host, message);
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
          : playback.outputs.some((output) => output.deviceId === hostId()),
      );
      // Keep codec policy in Core, never in the browser player protocol.
      playback.hostMpv ??= new Set();
      // A pending Solo and the playing transport can resolve concurrently. Retire older policies.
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
      radioProgramme?.load(playbackId, entry.source, station.source, playback.id);
      return { ...station, radio: true };
    }
    // Local files, the library and Jellyfin were removed; their saved entries stay readable but unplayable.
    if (!/^https?:/.test(entry.source))
      throw new Error("Couch can't play this anymore. Remove it from Up next.");
    return { source: entry.source };
  }
  const subtitles = createSubtitles(
    (playbackId) => playing(playbackId) && stateOf(playing(playbackId)!).player,
    (playbackId, subtitle) => playing(playbackId)?.session.addSubtitle(playbackId, subtitle),
  );
  // Saved Playbacks come back idle, with no outputs, until a Device plays them.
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
        authorizePlayback(playback, authorize ?? (() => {}), playedBy?.deviceId ?? hostId()),
        playedBy,
        mode === "next" ? "next" : undefined,
        title,
      );
    },
    resolveSource: async (source) => {
      const page = await loadProviderList(source.provider, source.url, shutdown.signal);
      return { name: page.title ?? "Playlist", entries: providerListEntries(page) };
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
    // Look the Playback up on every check: one that ended while sampling grants nothing.
    authorizePlayback: (playbackId, actor, authorize) => () => {
      const playback = playing(playbackId);
      if (!playback) throw new SongRecognitionError("This isn't playing anymore.", 404);
      authorizePlayback(playback, authorize, actor.deviceId)();
    },
    playing: async (playbackId, signal) => {
      const playback = playing(playbackId)!;
      const state = stateOf(playback);
      const entry = state.queue.find((item) => item.id === state.currentEntryId)!;
      if (entry.liveSourceId)
        throw new SongRecognitionError(
          "This comes straight from the device that shares it, so Couch can't listen in.",
          409,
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
      return { sound: await audibleSource(playback, entry, playbackId, signal), heardIn };
    },
    signal: shutdown.signal,
  });
  // A Live TV channel's programme comes from its guide; it changes when the next one starts.
  const channelProgramme = (source: string) => {
    const { now, nextStart } = guide.programmeAt(source.slice(5));
    const at = Date.now(),
      // A guide refreshed meanwhile is read again within a quarter of an hour.
      until = Math.min(now?.end ?? Infinity, nextStart ?? Infinity, at + 15 * 60_000);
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
        id.startsWith("iptv:") ? channelProgramme(id) : radio.metadata.get(id, streamUrl, signal),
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
        const current = state.queue.find((entry) => entry.id === state.currentEntryId);
        if (current && channelIds.some((id) => current.source === `iptv:${id}`))
          playback.session.command({ type: "stop" });
      }
    },
    enqueue: (channel, playNow, authorize, playedBy, placement) => {
      const playback = mediaPlayback(playedBy, !!playNow);
      const permitted = authorizePlayback(playback, authorize, playedBy?.deviceId ?? hostId());
      const waiting = upcomingQueue(stateOf(playback)),
        same = (entry: QueueEntry) => entry.source === `iptv:${channel.id}`;
      // Play next moves it up from where it waits; one that plays or played comes again after what plays.
      const existing = (placement ? waiting : stateOf(playback).queue).find(same);
      if (existing) {
        if (placement && existing !== waiting[0])
          playback.session.command(
            { type: "move", entryId: existing.id, beforeEntryId: waiting[0]!.id },
            permitted,
            playedBy,
          );
        else if (playNow)
          playback.session.command(
            { type: "play", entryId: existing.id, fromStart: true },
            permitted,
            playedBy,
          );
      } else
        playback.session.command(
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
          playedBy,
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
        stateOf(holding(reference.id)!).queue.find((item) => item.id === reference.id);
      if (!entry) throw new ControllerError("It's no longer in Up next.", 404);
      if (entry.liveSourceId)
        throw new ControllerError("What a device shares can't be saved.", 400);
      return entry;
    },
    isLiked: (mediaId) => busy(mediaId) || !!store.sharedProgress(mediaId)?.watched,
    prepare: async (entry) => {
      if (entry.source.startsWith("radio:")) radio.getPlayable(entry.source.slice(6));
    },
    reservePlay: (playedBy) => own(playedBy).session.reservePlay(),
    enqueue: (entry, intent, authorize, playedBy, placement) => {
      const playback = mediaPlayback(playedBy, intent !== undefined),
        permitted = authorizePlayback(playback, authorize, playedBy?.deviceId ?? hostId());
      if (intent !== undefined)
        playback.session.playNewEntries([entry], { intent, authorize: permitted, playedBy });
      else
        playback.session.command(
          { type: "enqueue", entry, ...(placement ? { placement } : {}) },
          permitted,
          playedBy,
        );
    },
  });
  const PLAYING_NOW = "It's playing now. Stop it first.";
  /** Takes something played out of Played or Continue; what plays now would be back at once. */
  const takeProgress = (
    asked: Parameters<Take>[0],
    take: (mediaId: string) => ProgressSnapshot,
    putBack: (rows: ProgressSnapshot, left: ProgressSnapshot) => void,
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
    onMove: (changed) => invalidate(...changed.map((kind) => savedDomains[kind])),
    takes: {
      later: forLater.take,
      provider: providers.take,
      radio: radio.takeFavorites,
      list: playlists.take,
      played: (asked) =>
        takeProgress(asked, store.takeSharedProgress, (rows) => {
          // Played again since, it is in Played already.
          if (rows[0] && !store.sharedProgress(rows[0].mediaId)) store.restoreSharedProgress(rows);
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
            if (rows[0] && busy(rows[0].mediaId)) throw new ControllerError(PLAYING_NOW, 409);
            store.restoreSharedProgress(rows, left);
          },
        ),
    },
  });
  // Ends everything a Device's token authorized: its connections, audio, publications and outputs.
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
        void options.nativeBluetooth?.({ op: "cancel", owner: device.id }).catch(() => {});
      invalidate("devices");
    },
    onRevoke: async (id, name) => {
      retireDevice(id, name);
      // The pages needn't wait for the relay, which may take seconds to start again.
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
        if (!playback?.outputs.some((output) => output.deviceId === hostId() && output.sound))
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
        for (const playback of all()) playback.session.updateSystemAudio(value);
        invalidate("sound");
        if (
          raised &&
          playback?.outputs.some((output) => output.deviceId === hostId() && output.sound)
        )
          unsilence(playback);
      },
    });
  const reconnectBluetooth = store.audioProfile()?.bluetoothAddress;
  if (systemAudio && reconnectBluetooth)
    void options
      .nativeBluetooth?.({ op: "reconnect", owner: "boot", device: reconnectBluetooth })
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
    idle: () => !closed && all().every((playback) => stateOf(playback).player.status === "idle"),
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
    viewing: { store, session: viewing, continuing, refreshHistory: metadata.refreshHistory },
  });
  let pairWindow = Date.now();
  let wrongCodes = 0;
  const tvPairing = createTvPairing(store, () => invalidate("devices"));

  const allowed = (request: Request, requireOrigin: boolean): boolean => {
    if (options.managedLan && !loopbackPeer(requestPeer(request)) && !store.remoteControlEnabled())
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

  // null is the app window that runs this Couch.
  const playbackActor = (
    deviceId: string | null,
    named?: string | null,
  ): PlaybackActor | undefined => {
    const tab = named && /^[\w-]{1,64}$/.test(named) ? { tab: named } : {};
    if (deviceId === null)
      return { deviceId: store.hostDevice()?.id ?? "host", name: store.installationName(), ...tab };
    const device = store.device(deviceId);
    return device ? { deviceId: device.id, name: device.name, ...tab } : undefined;
  };

  // Catalog intake stays private to the hub. Callers do not reserve, normalize
  // or apply play intent; Session alone owns queue order and playback. Already
  // normalized enqueue/transport commands still go directly to Session.
  const enqueueMedia = (
    action: Action,
    authorize: () => void,
    playedBy?: PlaybackActor,
    remoteTarget?: string,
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
    const web = (link: Omit<Extract<Action, { type: "enqueueWeb" }>, "type">): Intake => {
      // A shared Spotify track link carries a locale and tracking (`/intl-it/track/…?si=`); the queue keeps its page.
      const spotify = spotifyLink(link.url);
      const item = spotify?.kind === "track" ? { ...link, url: spotify.url } : link;
      const title = item.title?.trim();
      // Until the page's own title resolves, the link itself names it ("youtube.com/watch?v=…"), not just its host.
      const url = new URL(item.url);
      const linkTitle =
        `${url.host.replace(/^www\./, "")}${url.pathname.replace(/\/$/, "")}${url.search}`.slice(
          0,
          200,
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
    // Play all starts as soon as the list's first part is read; Queue all waits for the whole list.
    const list = async (
      provider: ProviderId,
      url: string,
      quality?: VideoQuality,
      playNow?: boolean,
    ): Promise<Intake> => {
      const { more, ...page }: Awaited<ReturnType<typeof startProviderList>> = playNow
        ? await startProviderList(provider, url, shutdown.signal)
        : await loadProviderList(provider, url, shutdown.signal);
      const rest = more?.then(({ items, short }) => ({
        entries: providerListEntries({ items }, quality),
        short,
      }));
      rest?.catch(() => {}); // Read on only when Play all starts.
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
            : () => list(action.provider, action.url, action.quality, action.playNow);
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
      // Intake checks out before Play on moves any output; synchronous intake does not yield. Ordinary
      // Play reserves before a list loads, so a later Play overtakes it.
      let pending = prepare();
      if (pending instanceof Promise && playedBy && playOn.has(playedBy)) {
        pending = await pending;
        if (!authorized()) return;
      }
      if (pending instanceof Promise) pending.catch(() => {}); // Awaited below, unless Play is refused first.
      // Play starts on the selected Device; Queue adds to the looked-at Playback (#644 ticket 9).
      const shown = action.type === "enqueueProvider" ? action.playbackId : undefined,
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
        actor,
      );
      const intent = action.playNow ? session.reservePlay() : undefined;
      // Do not yield for synchronous intake: a following Stop must not overtake
      // an already prepared atom/album/radio command before its queue mutation.
      const prepared = pending instanceof Promise ? await pending : pending;
      if (!prepared || !authorized()) return;
      for (const entry of "entry" in prepared ? [prepared.entry] : prepared.entries) {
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
            if (store.enrichHistorySource(mediaId, entry.source, details)) invalidate("progress");
          } catch {
            /* Optional catalogue refresh must not prevent playback. */
          }
        }
      }
      if ("entry" in prepared) {
        const { entry, inspectUrl } = prepared;
        if (action.type === "enqueueProvider" && action.collection)
          entry.collection =
            providers.cachedItem(action.url, action.collection)?.collection ?? action.collection;
        if (intent !== undefined)
          session.playNewEntries([entry], {
            intent,
            startAt: prepared.fromStart ? 0 : undefined,
            authorize,
            playedBy,
          });
        else
          session.command(
            {
              type: "enqueue",
              entry,
              ...(action.placement ? { placement: action.placement } : {}),
            },
            authorize,
            playedBy,
          );
        if (entry.source.startsWith("web:")) {
          void metadata
            .load(entry.source.slice(4))
            .then((details) => {
              if (!closed && Object.keys(details).length) {
                authorize();
                holding(entry.id)?.session.enrichEntry(entry.id, entry.source, details, true);
              }
            })
            .catch(() => {});
        }
        if (inspectUrl) {
          const controller = new AbortController();
          inspections.set(entry.id, controller);
          // A pasted Play already extracts its title with the stream. Queue-only entries,
          // failed or cancelled playback still get their independent metadata inspection.
          const state = stateOf(playback);
          const resolution =
            playback.pending?.resolved.playbackId === state.player.playbackId
              ? playback.pending.resolved
              : playback.resolved;
          const resolving =
            state.currentEntryId === entry.id && resolution?.playbackId === state.player.playbackId
              ? resolution.media
              : undefined;
          void (async () => {
            const metadata = await resolving?.then(
              (media) => media.metadata,
              () => undefined,
            );
            controller.signal.throwIfAborted();
            return (
              metadata ??
              inspectWebMedia(
                inspectUrl,
                controller.signal,
                await streamingCommunityOrigin(inspectUrl),
              )
            );
          })()
            .then((metadata) => {
              if (!closed && !controller.signal.aborted) {
                authorize();
                holding(entry.id)?.session.enrichEntry(entry.id, entry.source, metadata);
              }
            })
            .catch(() => {})
            .finally(() => {
              if (inspections.get(entry.id) === controller) inspections.delete(entry.id);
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
                more.then((part) => part.entries),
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
                  actor,
                );
              })
              .catch(() => {});
        } else {
          // A list longer than Up next's room queues what fits; a full Up next still refuses it.
          const room = 500 - stateOf(playback).queue.length;
          session.loadQueue(
            room > 0 ? prepared.entries.slice(0, room) : prepared.entries,
            "append",
            authorize,
            playedBy,
            action.placement,
          );
        }
      }
    })();
  };

  // Settings and device writes bump one revision so every remote refetches that view.
  const writes: [RegExp, Domain[]][] = [
    [/^\/api\/settings\/streamingcommunity$/, ["settings", "providers"]],
    [/^\/api\/settings\//, ["settings"]],
    [/^\/api\/sound(?:\/|$)/, ["sound"]],
    [/^\/api\/bluetooth(?:\/|$)/, ["bluetooth", "sound"]],
    [/^\/api\/display(?:\/|$)/, ["display"]],
  ];
  type Fetch = (request: Request, upgrade: Upgrade<SocketData>) => Promise<Response | undefined>;
  const publishWrites =
    (handle: Fetch): Fetch =>
    async (request, upgrade) => {
      const response = await handle(request, upgrade);
      if (response?.ok && !["GET", "HEAD", "OPTIONS"].includes(request.method)) {
        const path = new URL(request.url).pathname;
        const domains = writes.find(([pattern]) => pattern.test(path))?.[1];
        if (domains) invalidate(...domains);
      }
      return response;
    };

  // Whether this Couch plays anything, for the app, health checks and unattended updates. An
  // admitted AirPlay sender or live publisher counts even before anyone plays its source.
  const status = () =>
    all()
      .map((playback) => stateOf(playback).player.status)
      .find((value) => ["loading", "playing", "paused"].includes(value)) ??
    (airplay.active() || live.sources().length > 0 ? "playing" : "idle");
  const frontend = createFrontend();
  // Unauthenticated pairing: the LAN's own origins only, while sharing is on, with a JSON body.
  type Respond = (body: unknown, status?: number) => Response;
  const publicPairing =
    (handle: (body: Record<string, unknown>, respond: Respond) => Promise<Response>) =>
    async (request: Request) => {
      if (!allowed(request, true))
        return json(
          { error: "This address doesn't work. Open Couch at the address it shows." },
          403,
        );
      const respond: Respond = (body, status = 200) => cors(request, json(body, status));
      if (!store.remoteControlEnabled())
        return respond({ error: REMOTES_OFF(store.installationName()) }, 503);
      if (request.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json")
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
  const routes: Record<string, (request: Request) => Response | Promise<Response>> = {
    "/api/health": (request) =>
      allowed(request, false)
        ? json({ ok: true, player: status() })
        : json({ error: "This address doesn't work. Open Couch at the address it shows." }, 403),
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
            }),
          )
        : json({ error: "This address doesn't work. Open Couch at the address it shows." }, 403),
    "POST /api/pair": publicPairing(async (body, respond) => {
      // Only wrong codes count, so a crowd with the right one pairs at once. No await may come between this look and
      // the code's, or tries sent together would pass it.
      if (Date.now() - pairWindow >= 60_000) {
        pairWindow = Date.now();
        wrongCodes = 0;
      }
      if (wrongCodes >= 20)
        return respond({ error: "Too many tries. Try again in a minute." }, 429);
      if (!("code" in body) || body.code !== pairingCode) {
        wrongCodes++;
        return respond({ error: "That code is wrong. Enter the one Couch shows now." }, 401);
      }
      const previous = typeof body.id === "string" ? store.device(body.id) : null;
      const token = store.pair(
        "id" in body ? body.id : undefined,
        "name" in body ? body.name : undefined,
      );
      if (previous) retireDevice(previous.id, previous.name);
      invalidate("devices");
      return respond({
        token,
        device: store.deviceForToken(token),
        installationId: store.installationId(),
      });
    }),
    // A TV asks for a code to show, then polls with its secret until an admin approves it (tv-pairing.ts).
    "POST /api/pair/tv": publicPairing(async (body, respond) =>
      respond(tvPairing.request(body.id, body.name)),
    ),
    "POST /api/pair/tv/poll": publicPairing(async (body, respond) =>
      respond(tvPairing.collect(body.code, body.secret)),
    ),
  };
  const api = publishWrites(async (request, upgrade) => {
    const url = new URL(request.url);
    const upload = url.pathname === "/api/live/upload";
    const websocket = url.pathname === "/api/ws" || upload;
    if (!allowed(request, websocket))
      return json({ error: "This address doesn't work. Open Couch at the address it shows." }, 403);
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
        }),
      );
    const token = websocket
      ? (url.searchParams.get("token") ?? "")
      : (request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "");
    const trusted =
      token === options.hostToken && (!options.managedLan || loopbackPeer(requestPeer(request)));
    if (!trusted && !store.remoteControlEnabled())
      return cors(request, json({ error: REMOTES_OFF(store.installationName()) }, 503));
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
        ? { device, authority: device.role, claimAvailable: devices.claimAvailable() }
        : null;
    };
    // Each connection presents its Sendspin key, the Device's one ID (#644 ticket 5).
    if (websocket && !upload) {
      // Host windows can present different SDK IDs; keep their existing connections and work.
      const previous = trusted ? null : store.deviceForToken(token);
      if (store.identify(trusted ? null : token, url.searchParams.get("device"))) {
        if (previous) retireDevice(previous.id, previous.name);
        invalidate("devices");
      }
    }
    const caller = identity();
    if (!caller) return cors(request, json({ error: "Pair this device first." }, 401));
    if (url.pathname === "/api/live/ice-servers")
      return cors(
        request,
        request.method === "GET"
          ? json(iceServers())
          : new Response(null, { status: 405, headers: { Allow: "GET" } }),
      );
    // The Couch's own settings are admin-managed from any paired device. Writes check again after reading the body.
    const administrator = () =>
      caller.authority === "controller" ? cors(request, json({ error: ADMIN_ONLY }, 403)) : null;
    const stillAdministrator = () => {
      const current = identity();
      if (!current || current.authority === "controller")
        throw new ControllerError(NO_LONGER_ADMIN, 403);
    };
    if (url.pathname === "/api/settings/live-relay/local") {
      const refused = administrator();
      if (refused) return refused;
      if (request.method === "GET") return cors(request, json(localRelay.state()));
      if (request.method !== "POST")
        return cors(request, new Response(null, { status: 405, headers: { Allow: "GET, POST" } }));
      try {
        const enabled = await settingField(request, "enabled");
        if (typeof enabled !== "boolean")
          throw new ControllerError("Choose whether to run the built-in relay.");
        if (!options.managedLan)
          throw new ControllerError("The built-in relay requires Couch's managed LAN listener.");
        stillAdministrator();
        store.saveLocalRelayEnabled(enabled);
        await localRelay.setEnabled(enabled);
        return cors(request, json(localRelay.state()));
      } catch (error) {
        return cors(request, failure(error, "Couldn't save the local relay setting."));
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
            headers: { Allow: url.pathname === "/api/settings/airplay" ? "GET, POST" : "POST" },
          }),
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
          const { status, error } = airplay.state();
          if (enabled && (status === "unsupported" || status === "unavailable"))
            throw new ControllerError(error!, 409);
          stillAdministrator();
          store.saveAirPlayEnabled(enabled);
          await airplay.setEnabled(enabled);
        }
        stillAdministrator();
        return cors(request, json(airplay.state()));
      } catch (error) {
        return cors(request, failure(error, "Couldn't save the AirPlay setting."));
      }
    }
    if (url.pathname === "/api/settings/live-relay") {
      const refused = administrator();
      if (refused) return refused;
      if (request.method === "GET") return cors(request, json(relaySettings()));
      if (request.method !== "POST")
        return cors(request, new Response(null, { status: 405, headers: { Allow: "GET, POST" } }));
      try {
        const relay = parseLiveRelay(await settingField(request, "relay"));
        stillAdministrator();
        store.saveLiveRelay(relay);
        savedRelay = relay;
        // Existing peers keep playing. Connected publishers and receivers use the
        // new configuration when they next negotiate, without reloading capture.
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
      if (!live.acceptsUpload(sourceId, trusted ? hostId() : caller.device!.id, key, uploadId))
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
          return void socket.close(1008, "The capture upload is no longer authorized.");
        socket.on("message", () => {
          if (!admitted()) socket.close(1008, "The capture upload is no longer authorized.");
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
        `couch_audio=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/sendspin${url.protocol === "https:" ? "; Secure" : ""}`,
      );
      response.headers.set("Access-Control-Allow-Credentials", "true");
      return response;
    }
    if (url.pathname === "/api/settings/live-audio") {
      const refused = administrator();
      if (refused) return refused;
      if (request.method === "GET") return cors(request, json(store.liveAudioSettings()));
      if (request.method !== "POST")
        return cors(request, new Response(null, { status: 405, headers: { Allow: "GET, POST" } }));
      try {
        const settings = await settingField(request, "settings");
        stillAdministrator();
        store.saveLiveAudioSettings(settings);
        broadcast();
        return cors(request, json(store.liveAudioSettings()));
      } catch (error) {
        return cors(request, failure(error, "Couldn't save the audio settings."));
      }
    }
    if (url.pathname === "/api/settings/sharing") {
      if (request.method === "GET")
        return cors(request, json({ enabled: store.remoteControlEnabled() }));
      if (request.method !== "POST")
        return cors(request, new Response(null, { status: 405, headers: { Allow: "GET, POST" } }));
      const refused = administrator();
      if (refused) return refused;
      try {
        const enabled = await settingField(request, "enabled");
        if (typeof enabled !== "boolean")
          throw new ControllerError("Choose whether to share on the network.");
        stillAdministrator();
        // A device turning sharing off over the LAN gets its reply before that listener stops.
        // Only the host can turn it on, so a remote's On is already saved: waiting on the
        // listener would let it overwrite an Off accepted meanwhile.
        if (enabled ? !store.remoteControlEnabled() : loopbackPeer(requestPeer(request)))
          await lan?.setEnabled(enabled);
        store.saveRemoteControlEnabled(enabled);
        void airplay.refresh();
        // The listener queues that stop now, so a host enabling sharing again restarts it afterwards.
        if (!enabled && lan && !loopbackPeer(requestPeer(request)))
          void lan
            .setEnabled(false, new Promise<void>((resolve) => afterResponse(request, resolve)))
            .catch((error) => console.error("Couch: couldn't stop the LAN listener.", error));
        if (!enabled) {
          for (const device of store.devices())
            if (device.role !== "host") sendspin.drop(device.id);
          for (const socket of sockets)
            if (!socket.data.trusted) {
              sockets.delete(socket);
              socket.close(4003, "Sharing is off. Your pairing is remembered.");
            }
        }
        // Only remote devices lose access: what the host plays keeps playing, now as its own.
        if (!enabled)
          for (const playback of all()) {
            playback.outputs = playback.outputs.map((output) =>
              output.deviceId === hostId() ? { ...output, local: true } : output,
            );
            if (playback.held?.deviceId === hostId())
              playback.held = { ...playback.held, local: true };
          }
        applyConsent();
        invalidate("devices");
        return cors(request, json({ enabled }));
      } catch (error) {
        return cors(request, errorAnswer(error, "Couldn't save Share on network."));
      }
    }
    if (url.pathname === "/api/settings/http") {
      if (!options.managedLan)
        return cors(
          request,
          json({ error: "HTTP connections need Couch's managed LAN listener." }, 404),
        );
      // Whether HTTP is on is visible in every connection's addresses, so any paired device reads it.
      if (request.method === "GET") return cors(request, json({ enabled: allowLanHttp }));
      if (request.method !== "POST")
        return cors(request, new Response(null, { status: 405, headers: { Allow: "GET, POST" } }));
      const refused = administrator();
      if (refused) return refused;
      try {
        const enabled = await settingField(request, "enabled");
        if (typeof enabled !== "boolean")
          throw new ControllerError("Choose whether to allow HTTP connections.");
        stillAdministrator();
        store.saveAllowLanHttp(enabled);
        allowLanHttp = enabled;
        // A device that turns HTTP off over HTTP gets this reply, then loses that connection.
        lan?.server?.setAllowHttp(enabled, request);
        publishLanUrls();
        invalidate("devices");
        return cors(request, json({ enabled }));
      } catch (error) {
        return cors(request, errorAnswer(error, "Couldn't save HTTP connections."));
      }
    }
    if (url.pathname === "/api/settings/tv-mode") {
      if (request.method !== "POST")
        return cors(request, new Response(null, { status: 405, headers: { Allow: "POST" } }));
      const refused = administrator();
      if (refused) return refused;
      try {
        const enabled = await settingField(request, "enabled");
        if (typeof enabled !== "boolean")
          throw new ControllerError("Choose whether to use TV mode.");
        if (tvAppliance)
          throw new ControllerError(
            `TV mode is set by ${store.installationName()}'s launcher.`,
            409,
          );
        if (!options.nativeTvMode) throw new ControllerError("TV mode needs the Couch app.", 409);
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
        return cors(request, new Response(null, { status: 405, headers: { Allow: "GET, POST" } }));
      try {
        const value = await settingField(request, "domain");
        if (typeof value !== "string") throw new ControllerError("Enter a network address.");
        const domain = value.trim();
        const alias = domain ? originDomainUrl(domain, port) : "";
        if (alias)
          try {
            await lan?.validateAlias(alias);
          } catch (error) {
            throw new ControllerError(
              error instanceof Error ? error.message : "That address isn't available.",
            );
          }
        if (identity()?.authority === "controller" || !identity())
          throw new ControllerError(NO_LONGER_ADMIN, 403);
        const previous = store.originDomain() || suggestedDomain;
        const previousAlias = previous
          ? secureOrigin(originDomainUrl(previous, port, !previous.startsWith("http://")), port)
          : "";
        store.saveOriginDomain(alias);
        // Keep only the address used by this administrator until Couch restarts.
        // Its browser can finish the save and continue using its paired session.
        const usingPreviousAlias =
          previousAlias &&
          (request.headers.get("host")?.toLowerCase() === new URL(previousAlias).host ||
            request.headers.get("origin") === previousAlias);
        if (usingPreviousAlias && previousAlias !== (alias && secureOrigin(alias, port)))
          retainedOrigins.add(previousAlias);
        await lan?.refresh().catch(() => {});
        return cors(request, json(originSettings()));
      } catch (error) {
        return cors(request, failure(error, "Couldn't save the network address."));
      }
    }
    // Who may see the pairing code may approve a TV: the host or an admin.
    const tvRequest = /^\/api\/pair\/tv\/(\d{6})$/.exec(url.pathname)?.[1];
    if (tvRequest) {
      const refused = administrator();
      if (refused) return refused;
      if (request.method !== "GET" && request.method !== "POST")
        return cors(request, new Response(null, { status: 405, headers: { Allow: "GET, POST" } }));
      try {
        return cors(
          request,
          json(
            request.method === "GET" ? tvPairing.describe(tvRequest) : tvPairing.approve(tvRequest),
          ),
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
        if (!websocket && /\/(?:load|play)$/.test(url.pathname))
          on = parsePlayOn(url.searchParams.getAll("on"));
      } catch (error) {
        return cors(request, json({ error: (error as Error).message }, 400));
      }
      const playedBy = playingOn(
        playbackActor(trusted ? null : caller.device!.id, request.headers.get(tabHeader)),
        on,
      );
      const currentIdentity = identity;
      const authorize = () => {
        const current = identity();
        if (!current || (!trusted && current.device?.id !== caller.device!.id))
          throw new ControllerError("This device was removed. Pair again.", 401);
      };
      if (websocket && buildInfo.packaged && buildKey(buildInfo) !== url.searchParams.get("build"))
        return cors(request, json({ error: VERSION_MISMATCH }, 409));
      if (!trusted) store.touchDevice(caller.device!.id);
      if (!websocket) {
        try {
          if (url.pathname === "/api/settings/streamingcommunity")
            return cors(request, await streamingCommunitySettings.handle(request, currentIdentity));
          if (url.pathname === "/api/settings/startup")
            return cors(request, await startup.handle(request, currentIdentity));
          if (/^\/api\/bluetooth(?:\/|$)/.test(url.pathname))
            return cors(
              request,
              await bluetoothSettings(request, currentIdentity, options.nativeBluetooth),
            );
          if (/^\/api\/sound(?:\/|$)/.test(url.pathname))
            return cors(request, await sound!.handle(request, currentIdentity));
          if (/^\/api\/display(?:\/|$)/.test(url.pathname))
            return cors(
              request,
              await displaySettings(request, currentIdentity, options.nativeDisplay),
            );
          if (/^\/api\/updates(?:\/|$)/.test(url.pathname))
            return cors(
              request,
              await updateSettings(request, currentIdentity, invokeUpdate, updateTargets, {
                releases: releaseHistory,
                helpers: options.helperUpdates,
                playing: (id) =>
                  id === "host"
                    ? ["loading", "playing", "paused"].includes(status())
                    : live.sources().some((source) => source.deviceId === id) ||
                      all().some(
                        (playback) =>
                          ["loading", "playing", "paused"].includes(
                            stateOf(playback).player.status,
                          ) &&
                          (playback.outputs.some((output) => output.deviceId === id) ||
                            playback.held?.deviceId === id),
                      ),
              }),
            );
          if (/^\/api\/appearance(?:\/|$)/.test(url.pathname))
            return cors(request, await appearance.handle(request, currentIdentity));
          if (/^\/api\/iptv(?:\/|$)/.test(url.pathname))
            return cors(request, await guide.handle(request, currentIdentity, playedBy));
          if (
            /^\/api\/devices(?:\/|$)/.test(url.pathname) ||
            url.pathname === "/api/settings" ||
            url.pathname === "/api/settings/setup"
          )
            return cors(request, await devices.handle(request, currentIdentity));
          if (
            /^\/api\/radio\/(?:avoid(?:\/programmes)?|programmes|sources|playlists(?:\/[\w-]{1,80}(?:\/refresh)?)?)$/.test(
              url.pathname,
            )
          )
            return cors(request, await radioSettings.handle(request, currentIdentity));
          if (url.pathname === "/api/identified-songs")
            return cors(request, await songIdentification.handle(request, authorize, playedBy!));
          if (/^\/api\/for-later(?:\/|$)/.test(url.pathname))
            return cors(request, await forLater.handle(request, authorize, playedBy));
          if (/^\/api\/hidden(?:\/|$)/.test(url.pathname))
            return cors(request, await hidden.handle(request, authorize));
          if (url.pathname === "/api/new")
            return cors(request, await whatsNew.handle(request, authorize));
          if (/^\/api\/saved(?:\/|$)/.test(url.pathname))
            return cors(request, await saved.handle(request, authorize));
          if (/^\/api\/home(?:\/|$)/.test(url.pathname)) {
            const pairedAt = playedBy && store.device(playedBy.deviceId)?.createdAt;
            return cors(request, await home.handle(request, authorize, pairedAt));
          }
          if (url.pathname === "/api/autoplay" && request.method === "GET") {
            authorize();
            const playback = playbacks.get(url.searchParams.get("playback") ?? "");
            const offset = Number(url.searchParams.get("offset") ?? 0);
            if (!playback) throw new ControllerError("Playback changed.", 404);
            requirePlayback(playback, playedBy?.deviceId ?? hostId());
            if (!Number.isSafeInteger(offset) || offset < 0)
              throw new ControllerError("Invalid offset.", 400);
            return cors(request, json(playback.session.autoplayPage(offset)));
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
                },
              ),
            );
          }
          if (url.pathname === "/api/artwork")
            return cors(
              request,
              await artworkResponse(request, authorize, (saved) =>
                currentPicture(saved, healStreamingCommunity),
              ),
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
              }),
            );
          return cors(
            request,
            await (/^\/api\/playlists(?:\/|$)/.test(url.pathname)
              ? playlists.handle(request, authorize, playedBy)
              : url.pathname.startsWith("/api/providers/")
                ? providers.handle(request, authorize)
                : catalog.handle(request, trusted, authorize, playedBy)),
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
      // Compatibility serves even public pages only to the selected LAN and admitted origins.
      if (allowLanHttp && !loopbackPeer(requestPeer(request)) && !allowed(request, false))
        return json(
          { error: "This address doesn't work. Open Couch at the address it shows." },
          403,
        );
      const { pathname } = new URL(request.url);
      const route = routes[pathname] ?? routes[`${request.method} ${pathname}`];
      if (route) return route(request);
      const audioToken =
        /^\/api\/audio\/([^/]+)\/sendspin$/.exec(pathname)?.[1] ??
        (pathname === "/sendspin"
          ? /(?:^|;\s*)couch_audio=([^;]*)/.exec(request.headers.get("cookie") ?? "")?.[1]
          : undefined);
      if (audioToken || pathname === "/sendspin") {
        if (!allowed(request, false))
          return json(
            { error: "This address doesn't work. Open Couch at the address it shows." },
            403,
          );
        const host = audioToken === options.hostToken && loopbackPeer(requestPeer(request));
        const device = host
          ? store.hostDevice()
          : store.remoteControlEnabled()
            ? store.deviceForToken(audioToken ?? "")
            : null;
        if (!device) return json({ error: "Pair this device first." }, 401);
        return upgrade({
          rawUpgrade: (req, socket, head) => sendspin.upgrade(req, socket, head, device.id),
        })
          ? undefined
          : json({ error: "WebSocket upgrade required." }, 426);
      }
      if (request.method === "GET" && /^\/api\/subtitles\/[\w-]+\.vtt$/.test(pathname))
        return subtitles.serve(new URL(request.url));
      if (request.method === "GET" && pathname.startsWith("/api/relay/"))
        return allowed(request, false)
          ? passThrough.serve(request)
          : new Response(null, { status: 403 });
      if (request.method === "GET" && pathname.startsWith("/api/live/media/")) {
        if (!allowed(request, false)) return new Response(null, { status: 403 });
        const [
          sourceId = "",
          playbackId = "",
          principal = "",
          rendition = "",
          signature = "",
          file = "",
          ...extra
        ] = pathname.slice("/api/live/media/".length).split("/");
        const expected = Buffer.from(liveSignature(sourceId, playbackId, principal, rendition)),
          supplied = Buffer.from(signature);
        const playback = playing(playbackId),
          peer = requestPeer(request).replace(/^::ffff:/, "");
        const source = live.source(sourceId);
        // The signature grants one rendition, and every request rechecks the current
        // output. Old AV links lose access as soon as either channel is deselected.
        // In sync screens receive only picture; Core decodes the shared sound separately.
        const entitled =
          principal === "core"
            ? rendition === "av" && (loopbackPeer(peer) || peer === hostname)
            : !!playback?.outputs.some((output) => {
                if (output.deviceId !== principal) return false;
                const picture = output.picture && !!source?.video,
                  sound = output.sound && !!source?.audio;
                return playback.synced
                  ? picture && rendition === "video"
                  : live.relayed(sourceId, principal) &&
                      (picture || sound) &&
                      rendition === liveRendition(picture, sound);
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
          await liveStreams.response(sourceId, file, rendition as LiveRendition),
        );
      }
      const page =
        ["GET", "HEAD"].includes(request.method) && !pathname.startsWith("/api/")
          ? await frontend(pathname)
          : null;
      return page ?? api(request, upgrade);
    },
    websocket: {
      maxPayload: 65_536, // Control messages and individual capture upload chunks are bounded.
      open(socket: Socket<SocketData>) {
        try {
          socket.data.authorize();
        } catch {
          socket.close(4001, "Pair this device again.");
          return;
        }
        sockets.add(socket);
        send(socket, JSON.stringify({ type: "time", now: Date.now() } satisfies ServerMessage));
        send(
          socket,
          JSON.stringify({
            type: "liveIceServers",
            iceServers: iceServers(),
          } satisfies ServerMessage),
        );
        store.saveDeviceTv(deviceOf(socket), socket.data.tv);
        log(`device online ${nameOf(deviceOf(socket))}`);
        if (socket.data.updates && !socket.data.trusted)
          clientUpdates.set(
            socket,
            createNativeUpdates((requestId, action) => {
              send(
                socket,
                JSON.stringify({ type: "updates", requestId, action } satisfies ServerMessage),
              );
            }),
          );
        if (socket.data.deviceId) {
          const { audio, video } = sharingOf(socket.data.deviceId),
            { sharing } = socket.data;
          shared.set(socket.data.deviceId, sharing);
          if (sharing.audio !== audio || sharing.video !== video) applyConsent();
        }
        // The newest tab renders for its Device (#644 Tabs); an output back online resumes, paused.
        const playback = servedBy(deviceOf(socket));
        if (playback && mpvPlayback !== playback) handOver(playback, socket);
        devicesChanged([deviceOf(socket)]);
      },
      close(socket: Socket<SocketData>) {
        if (sockets.delete(socket) && !closed) log(`device offline ${nameOf(deviceOf(socket))}`);
        remote.close(socket);
        clientUpdates.get(socket)?.close();
        clientUpdates.delete(socket);
        if (closed) return;
        // A finger that was on this page sends no last one, so what it may still move stays where it was.
        for (const [deviceId, { volume, by, before }] of moving)
          if (by === socket && (deviceId === deviceOf(socket) || sharingOf(deviceId).audio)) {
            const playback = servedBy(deviceId);
            if (playback && !volume && before !== undefined)
              (playback.silenced ??= new Map()).set(deviceId, before);
            store.saveDeviceSound(deviceId, { volume });
          }
        endMoving(socket);
        try {
          socket.data.speedHold?.release();
        } catch {
          // Session already reported the loss of its renderer.
        }
        releaseRemote(socket);
        // The Device is a TV while its newest tab is; with none left it stays what it last was.
        const next = newest(deviceOf(socket));
        if (next) store.saveDeviceTv(deviceOf(socket), next.data.tv);
        // Any receiver of a Direct live input, not only the one reporting, hands its peer to its Device's older tab.
        const receiving = new Set(
          all().filter((playback) => live.receivers(playback.id).includes(socket)),
        );
        const { failedAt } = socket.data;
        const brokeOff =
          failedAt !== undefined && Date.now() - failedAt < LEAVING_MS
            ? all().find((playback) => playback.renderer === socket)
            : undefined;
        live.disconnect(socket);
        for (const playback of all())
          if (sourceOf(playback) && (playback.renderer === socket || receiving.has(playback)))
            reconcile(playback);
          else if (playback.renderer === socket) {
            const tab = newest(deviceOf(socket));
            if (tab) handOver(playback, tab);
            else playback.renderer = null;
          } else if (playback.screens.delete(socket)) show(playback);
        for (const playback of all())
          if (playback.outputs.some((output) => output.deviceId === deviceOf(socket)))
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
          // live.receive still checks the exact publisher/receiver grant before forwarding.
          if (!socket.data.signaling || Date.now() - socket.data.signaling.window >= 1000)
            socket.data.signaling = { window: Date.now(), count: 0, bytes: 0, peers: new Map() };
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
          } catch {
            /* The normal command parser rejects invalid JSON. */
          }
        }
        if (remote.receive(socket, message)) return;
        const uploadFailure = parseLiveUploadFailed(message);
        if (uploadFailure) {
          let accepted;
          try {
            accepted = live.acceptsUploadFailure(
              socket,
              uploadFailure.sourceId,
              uploadFailure.uploadId,
            );
          } catch {
            socket.close(1008, "No permission for that live upload.");
            return;
          }
          if (accepted) {
            const { sourceId, error } = uploadFailure;
            // Timestamped audio reaches speakers only through its upload, so that share ends with it.
            if (live.source(sourceId)?.audioDelivery !== "pcm") liveStreams.fail(sourceId, error);
            else {
              sendspin.endSource(sourceId);
              for (const playback of all())
                if (sourceOf(playback) === sourceId) unavailable(playback, error);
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
          if (before?.picture !== behind.picture || before?.sound !== behind.sound)
            devicesChanged([deviceOf(socket)]);
          return;
        }
        const player = parsePlayer(message);
        if (player) {
          socket.data.failedAt =
            player.status === "error" ? (socket.data.failedAt ?? Date.now()) : undefined;
          // A browser can't tell a relayed source's refusal from a format it can't play.
          const loaded = browserLoads.get(socket);
          if (player.playbackId && relaying.get(socket) === player.playbackId) return;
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
            player.playbackId && loaded && passThrough.limit(player.playbackId, loaded.source);
          const playback = all().find(
            (item) =>
              item.renderer === socket || item.carrying === socket || item.screens.has(socket),
          );
          if (player.status === "error" && limit) player.error = limit;
          else if (refused && refused >= 500 && playback) player.error = sourceFailure(playback);
          else if (refused) player.error = "The website refused to send this. Try again.";
          // Once per error a tab reports for this load. Core already logged a group's
          // own failure; an echoed state adds no second account of the same error.
          const echoed =
            playback?.synced &&
            playback.heard?.status === "error" &&
            player.playbackId === playback.heard.playbackId &&
            player.error === playback.heard.error?.slice(0, 300);
          const failure = player.status === "error" ? `${player.playbackId} ${player.error}` : "";
          if (playback && failure && !echoed && !failures.get(socket)?.has(failure)) {
            logPlaybackError(
              playback.id,
              `on ${nameOf(deviceOf(socket))}`,
              playback.media?.source,
              `${player.error ?? ""}${refused ? ` HTTP ${refused}` : ""}`,
            );
            if (!failures.has(socket)) failures.set(socket, new Set());
            failures.get(socket)!.add(failure);
          }
          // A screen that plays its item's picture has joined; one that can't says why.
          const screen = playback?.screens.get(socket);
          if (screen?.playbackId === player.playbackId) {
            screen.playing = player.status === "playing" && !player.buffering;
            const started = screen.started || player.status === "playing";
            const error = player.status === "error" ? (player.error ?? undefined) : undefined;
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
            // After a pause the page loads a station again by itself. It also says that it loads before its player is
            // there, without tracks, and again with whatever changes until it plays.
            if (player.status === "paused") playback.asked = undefined;
            else if (player.status === "loading" && !player.buffering && player.tracks)
              playback.asked ??= Date.now();
            playback.place =
              player.status === "playing" && !player.buffering
                ? { position: player.position, at: Date.now() }
                : undefined;
          }
          // Only a report with a picture is a screen's: one still loading, or just reconnected, has no tracks yet.
          if (playback?.carrying === socket && player.status === "playing")
            playback.session.observe(player);
          if (playback?.synced) {
            if (player.tracks?.some((track) => track.kind === "video")) {
              playback.seen = player;
              observeSynced(playback);
            }
            if (player.playbackId && player.duration !== null && playback.heard?.duration == null)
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
        let result: ServerMessage = { type: "result", requestId: command.requestId, ok: true };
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
            explicitPlayOn,
          );
          const deviceId = deviceOf(socket);
          const authorize = socket.data.authorize;
          const guardedTarget = command.targetDeviceId;
          const remoteTarget =
            guardedTarget ??
            (remoteControllers.has(deviceId) && !explicitPlayOn ? selected(deviceId) : undefined);
          const releasing = action.type === "holdSpeed" && !action.held;
          if (guardedTarget && !releasing) {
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
              servedBy(guardedTarget) !== holding(action.entryId, action.type === "play")
            )
              throw new Error("Up next on the TV changed. Try again.");
          }
          let playback: Playback | undefined;
          let removed: string | undefined;
          const enqueued = enqueueMedia(
            action,
            authorize,
            playedBy,
            explicitPlayOn ? undefined : remoteTarget,
          );
          if (releasing) {
            // Even after switching TVs or losing control, this connection can release its own press.
            if (socket.data.speedHold?.playbackId === action.playbackId) {
              const { release } = socket.data.speedHold;
              delete socket.data.speedHold;
              release();
            }
          } else if (enqueued) {
            await enqueued;
            if (closed) return;
            playback = lookedAt(deviceId);
          } else if (action.type === "saveGroup" || action.type === "removeGroup") {
            // Anybody may, as with Home and Saved: a group gives nobody a right on its devices.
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
            // Nothing is encoded yet: receivers connect to the publisher, and Core asks for an upload only when it buffers.
            if (action.intent === "live" && !socket.data.trusted)
              throw new ControllerError(
                "Live starts only in the Couch app, on the computer that runs Couch.",
                403,
              );
            const source = live.publish(socket, action);
            if (source.audioDelivery === "pcm") {
              sendspin.registerSource(source.id, source);
              live.upload(source.id, true);
            }
          } else if (action.type === "updateLiveMetadata") {
            const source = live.updateMetadata(socket, action.sourceId, action.metadata);
            sendspin.updateSource(source);
          } else if (action.type === "removeLiveListener") {
            // The host or an administrator removes a Live audio listener: its stream closes with the reason, and it leaves.
            authorize();
            if (
              socket.data.deviceId &&
              store.device(socket.data.deviceId)?.role !== "administrator"
            )
              throw new ControllerError(ADMIN_ONLY, 403);
            playback = playbacks.get(action.playbackId);
            const sourceId =
              playback && intentOf(playback) === "live" ? sourceOf(playback) : undefined;
            if (
              !playback ||
              !sourceId ||
              !playback.outputs.some((output) => output.deviceId === action.deviceId)
            )
              throw new ControllerError("That device stopped listening.", 409);
            // Sent before it leaves, while the listener still views this Playback, as Stop sharing's notice is.
            const remover = socket.data.deviceId ?? hostId();
            const source = live.source(sourceId);
            playback.session.notice(
              { deviceId: remover, name: nameOf(remover) },
              `${nameOf(remover)} removed this device from ${source ? liveTitle(source) : "the Live"}.`,
              "listener-removed",
              action.deviceId,
            );
            flush();
            leave(playback, action.deviceId);
            reconcile(playback);
            broadcast();
          } else if (action.type === "leave") {
            playback = named(action.playbackId);
            if (!playback || !playback.outputs.some((output) => output.deviceId === deviceId))
              throw new ControllerError("This device doesn't play that anymore.", 409);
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
              allowed = outputFor(target, deviceId),
              output = {
                ...allowed,
                picture: action.picture ?? allowed.picture,
                sound: action.sound ?? allowed.sound,
              };
            const publisher = heldOutOf(source);
            const usable = (output: Output) =>
              output.deviceId !== publisher &&
              ((output.picture && source.video) || (output.sound && source.audio));
            const sharedBy = all().filter(
              (item) => sourceOf(item) === source.id && active(stateOf(item).player.status),
            );
            // A playback waiting in Where it plays is a request to choose, not another place it plays.
            const receiving = sharedBy.filter((item) => item.outputs.length),
              waiting = sharedBy.findLast((item) => !item.outputs.length);
            // On its publisher, Play leads to the one playback it may view instead of starting another.
            const viewable =
              playNow && target === publisher && receiving.length === 1
                ? receiving[0]!.outputs.find((output) => shares(output.deviceId, deviceId))
                : undefined;
            // Its publisher's own playback, where it is held, is where it plays too.
            const there = playNow
              ? receiving.find((item) =>
                  mixOf(item).some((output) => output.deviceId === (viewable?.deviceId ?? target)),
                )
              : undefined;
            // Play and Play on converge: a receiver joins the playback of this source, with its queue and clock.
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
                409,
              );
            let fresh = false,
              continuing = false;
            if (there) playback = there;
            else if (joining[0]) {
              playback = joining[0];
              if (!usable(output))
                throw new ControllerError(
                  `${nameOf(target)} doesn't let others play this there.`,
                  403,
                );
              // Joining gives control of that playback, so it needs the control Where it plays would (#644 Outputs).
              if (source.intent !== "live" && !controls(playback, deviceId))
                throw new ControllerError(
                  `${liveTitle(source)} is private on ${playback.outputs.map((output) => nameOf(output.deviceId)).join(", ")}. ${nameOf(target)} can join once others may play there.`,
                  403,
                );
              await setOutput(
                playback,
                target,
                { picture: output.picture, sound: output.sound },
                authorizePlayback(playback, authorize, deviceId, source.intent === "live"),
                deviceId,
              );
            } else if (playNow && target === publisher && waiting) {
              playback = waiting;
              authorizePlayback(playback, authorize, deviceId)();
              choose(playback, source.deviceId);
            } else if (playNow) {
              fresh = true;
              // Ordinary Play keeps the selected mix, without its publisher; with nothing left it waits in Where it plays.
              requireReplacement(target, deviceId);
              const mix = memberOf(target),
                outputs = (action.deviceId ? [output] : mix ? mixOf(mix) : [output]).filter(
                  (output) => output.deviceId !== publisher,
                );
              if (outputs.length && !outputs.some(usable))
                throw new Error(`${nameOf(target)} doesn't let others play this there.`);
              if (
                outputs.length &&
                !outputs.some((output) => usable(output) && newest(output.deviceId))
              )
                throw new Error(`${nameOf(target)} is offline.`);
              // Acquire the output only after the incoming Live item enters, so
              // a continuous listener never visits an idle, non-listening route.
              continuing =
                !!action.deviceId && source.intent === "live" && !!mix && intentOf(mix) === "live";
              playback = continuing
                ? createPlayback()
                : own(
                    playingOn(playedBy, action.deviceId ? [{ deviceId: action.deviceId }] : []),
                    source,
                  );
              if (continuing) playback.createdFor = playedBy;
            } else {
              fresh = true;
              playback = mediaPlayback(playedBy, false);
            }
            const select = (shown: Playback) => {
              remoteControllers.delete(deviceId);
              look(deviceId, shown);
            };
            // Play where its buffered stream failed tries that stream again; the other receivers keep their peers.
            if (there && live.relayed(source.id, target) && bufferFailed(there)) {
              there.bufferFailure = undefined;
              there.session.reload();
            }
            if (!fresh && playNow) {
              select(playback);
              broadcast([deviceId]);
            }
            if (fresh) {
              // A new item's selection and outputs change only once the Session admits it, so a refused Play changes neither.
              const entering = playback;
              if (playNow)
                entering.entered = () => {
                  if (continuing) entering.state = entering.session.state; // entered precedes the Session's next publication.
                  if (action.deviceId) assign(entering, [output], source);
                  else transition(entering, source);
                  select(entering);
                  if (continuing) reconcile(entering);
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
                  playedBy,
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
            if (!picked || !isRunning(picked)) throw new Error("That isn't playing anymore.");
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
                throw new Error("The TV isn't connected. Try again when it's back.");
              const windows =
                remoteControllers.get(deviceId) ?? new Map<Socket<SocketData>, string>();
              windows.delete(socket);
              windows.set(socket, action.deviceId);
              remoteControllers.set(deviceId, windows);
            }
            broadcast();
          } else if (action.type === "navigate" || action.type === "text") {
            const target = action.deviceId ?? selected(deviceId);
            requireControl(target, deviceId);
            if (action.deviceId && selected(deviceId) !== target)
              throw new Error("Remote moved to another TV. Choose this one again.");
            const tv = tvSocket(target);
            if (!tv) throw new Error("The TV isn't connected. Try again when it's back.");
            if (action.type === "navigate")
              send(
                tv,
                JSON.stringify({ type: "navigation", key: action.key } satisfies ServerMessage),
              );
            else await remote.text(tv, action.token, action.text, action.submit === true);
          } else if (action.type === "compressor") {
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
              settings.enabled && direct && renderer && needsReadable(renderer, action.playbackId)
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
            // Settings retain this source/load identity, including pending group preparation.
            if (target.loaded) target.loaded.compressor = settings;
            if (media || (!settings.enabled && stateOf(target).player.status === "error"))
              target.session.reload(media, !settings.enabled);
            else if (target.media?.live && target.synced && !grouped(target))
              reconcile(target, false);
            else
              sendPlayer(target, { type: "compressor", playbackId: action.playbackId, settings });
            broadcast();
          } else if (action.type === "fx") {
            const target = lookedAt(deviceId);
            if (!target || stateOf(target).player.playbackId !== action.playbackId)
              throw new Error("This isn't playing anymore.");
            const permitted = authorizePlayback(target, authorize, deviceId);
            permitted();
            if (sourceOf(target)) throw new Error("FX doesn't work with what a device shares.");
            // openDAW runs in the browser that plays the sound; Core's synced and mpv sound has no FX.
            if (grouped(target) || mpvPlayback === target)
              throw new Error("FX works only while one device plays alone.");
            const edit = (target.fxEdits = (target.fxEdits ?? 0) + 1),
              { settings } = action,
              renderer = target.renderer;
            const media =
              fxActive(settings) && renderer && needsReadable(renderer, action.playbackId)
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
            // A newer edit arrived while this one prepared CORS-readable media: it carries the latest settings
            // and applies them itself, whichever finishes first, so this one steps aside instead of failing it.
            if (target.fxEdits === edit) {
              store.playback(target.id).saveFx(settings);
              target.fx = settings;
              if (target.loaded) target.loaded.fx = settings;
              if (media) target.session.reload(media);
              else if (target.synced) reconcile(target);
              else sendPlayer(target, { type: "fx", playbackId: action.playbackId, settings });
              broadcast();
            }
          } else if (action.type === "tone") {
            if (lockedByLive(deviceId, action.deviceId))
              throw new ControllerError(LIVE_AUDIENCE_ONLY, 403);
            const { bass, treble } = action;
            await setTone(action.deviceId, { bass, treble }, authorize, deviceId);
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
              deviceId,
            );
            const permitted = authorizePlayback(
              target,
              authorize,
              deviceId,
              action.type === "output",
            );
            permitted();
            requireAction(target, action, deviceId);
            if (action.type === "output" && lockedByLive(deviceId, action.deviceId, target))
              throw new ControllerError(LIVE_AUDIENCE_ONLY, 403);
            if (action.type === "solo") {
              // Only this Device keeps the Playback: its picture, when it shows one, and its sound.
              requireControl(action.deviceId, deviceId);
              const allowed = outputFor(action.deviceId, deviceId);
              const output = {
                ...allowed,
                picture:
                  allowed.picture &&
                  (!target.outputs.length || target.outputs.some((output) => output.picture)),
              };
              if (!output.picture && !output.sound)
                throw new ControllerError(
                  `${nameOf(action.deviceId)} doesn't let others use its speakers.`,
                  403,
                );
              // Move here is exclusive, across the queue too: another device's private output, or a publisher's
              // private output held to return after its source, stays its own, so it is refused, not partial.
              // Checked again where the move lands, after the item resolves for its new Device.
              const exclusive = () => {
                permitted();
                const kept = target.outputs.filter(
                  (item) => item.deviceId !== action.deviceId && !allows(item, deviceId),
                );
                if (kept.length)
                  throw new ControllerError(
                    `Can't move it here while ${kept.map((item) => nameOf(item.deviceId)).join(", ")} plays it privately.`,
                    403,
                  );
                if (
                  target.held &&
                  target.held.deviceId !== action.deviceId &&
                  !allows(target.held, deviceId)
                )
                  throw new ControllerError(
                    `Can't move it here while ${nameOf(target.held.deviceId)} keeps it privately.`,
                    403,
                  );
              };
              exclusive();
              const left = target.outputs
                .map((item) => item.deviceId)
                .filter((id) => id !== action.deviceId);
              if (target.outputs.length && !left.length) {
                if (output.sound && !target.outputs[0]!.sound)
                  await setOutput(target, action.deviceId, { sound: true }, exclusive, deviceId);
              } else await sendTo(target, output, exclusive, deviceId);
              // A held publisher output, which exclusive allowed, does not return after the move.
              target.held = undefined;
              if (!sourceOf(target)) savePlaysOn(deviceId, action.deviceId);
              broadcast();
            } else if (action.type === "allSpeakers") {
              setTrim(target, action.level, deviceId);
            } else {
              // A level of 0 takes the Device's sound out and keeps its volume; more sets the volume and puts its sound in.
              if (
                (action.picture || action.level) &&
                !target.outputs.some((output) => output.deviceId === action.deviceId)
              )
                requireReplacement(action.deviceId, deviceId);
              // Checked before the volume below, so a refused picture leaves the volume as it was.
              if (action.picture !== undefined)
                requireOutput({ deviceId: action.deviceId, picture: true, sound: false }, deviceId);
              if (action.picture || action.level) requireReceiver(target, action.deviceId);
              if (action.delay !== undefined) requireOutputDelay(target, action.deviceId);
              if (action.level)
                await setSound(action.deviceId, { volume: action.level }, permitted, deviceId);
              await setOutput(
                target,
                action.deviceId,
                {
                  picture: action.picture,
                  sound: action.level === undefined ? undefined : action.level > 0,
                  delay: action.delay,
                },
                permitted,
                deviceId,
              );
              if (action.level) unsilence(target, deviceId);
            }
          } else if (action.type === "volume" || action.type === "mute") {
            // Without a Device, the group changes only the speakers this device may control.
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
            permitted();
            const target = lookedAt(deviceId),
              targets = action.deviceId
                ? [action.deviceId]
                : controlled(target, deviceId).filter((id) => !lockedByLive(deviceId, id));
            if (target) requireAction(target, action, deviceId);
            const inSound = (id: string) =>
              !!target?.outputs.some((output) => output.deviceId === id && output.sound);
            if (action.type === "volume" && !action.deviceId) {
              // The one Volume: the loudest sound you may control reaches it, and a trim older clients set (All) folds
              // into those levels, so no hidden level silences them. Other devices' private sound keeps its attenuation.
              const trimmed =
                !!target && targets.some((id) => inSound(id) && trimOf(target, id) !== 100);
              // Folding the trim changes the Playback too, so it must be allowed before any level moves.
              if (trimmed) authorizePlayback(target!, authorize, deviceId)();
              // A step that folds the trim in is saved with it, or every page would show the Devices without either.
              const movedBy = action.moving && !trimmed ? socket : undefined;
              await setVolume(targets, action.volume, permitted, deviceId, movedBy, target);
              if (trimmed) setTrim(target!, 100, deviceId);
            } else if (action.type === "volume") {
              const movedBy = action.moving && socket;
              await setVolume(targets, action.volume, permitted, deviceId, movedBy);
              if (action.volume > 0 && targets.some(inSound)) unsilence(target, deviceId);
            } else {
              const unmuted = action.muted ? [] : targets.filter((id) => soundOf(id).muted);
              for (const id of targets)
                await setSound(id, { muted: action.muted }, permitted, deviceId);
              if (unmuted.some(inSound)) unsilence(target, deviceId);
            }
          } else {
            // Transport commands name their player and queue commands their entry; the rest act on
            // the looked-at Playback, and Play now on the selected Device's.
            if (remoteTarget && action.type !== "enqueue" && !servedBy(remoteTarget))
              throw new Error("Nothing plays on the TV now.");
            playback =
              "playbackId" in action && action.playbackId
                ? playing(action.playbackId)
                : "entryId" in action
                  ? holding(action.entryId, action.type === "play")
                  : undefined;
            // A command for something that no longer plays must not reach what this window looks at.
            if (!playback && "playbackId" in action && action.playbackId)
              throw new Error("This isn't playing anymore.");
            if (action.type === "undoStop") {
              playback = all().find((item) => item.session.stoppedId === action.stoppedId);
              if (!playback || (!mixOf(playback).length && lookedAt(deviceId) !== playback))
                throw new Error(TOO_LATE);
            }
            // What these take back stays where it was, whatever this window looks at by now.
            if (action.type === "restoreRemoved")
              playback = all().find((item) => item.session.canRestore(action.token));
            if (action.type === "unqueue") {
              const taken = new Set(action.entryIds);
              playback = all().find((item) =>
                stateOf(item).queue.some((entry) => taken.has(entry.id)),
              );
            }
            playback ??=
              action.type === "enqueue"
                ? mediaPlayback(playedBy, !!action.playNow)
                : action.type === "preferences"
                  ? // Settings save them also while nothing is in view, and that shows the window nothing.
                    (lookedAt(deviceId) ?? createPlayback())
                  : viewed(playedBy);
            // Queue entries can outlive their TV assignment. Recheck the resolved Playback at
            // dispatch (and async authorization), even for an older client without an envelope guard.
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
              deviceId,
            );
            permitted();
            requireAction(playback, action, deviceId);
            if (action.type === "play" || (action.type === "undoStop" && !mixOf(playback).length))
              present(playback, playedBy);
            if (action.type === "clearUpNext") {
              const state = stateOf(playback);
              for (const entry of state.queue.slice(queueCursorIndex(state) + 1))
                inspections.get(entry.id)?.abort();
            }
            if (action.type === "unqueue")
              for (const id of action.entryIds) inspections.get(id)?.abort();
            if (action.type === "remove") {
              inspections.get(action.entryId)?.abort();
              removed = stateOf(playback).queue.find((entry) => entry.id === action.entryId)?.title;
            }
            const wasEmpty = action.type === "restoreRemoved" && !stateOf(playback).queue.length;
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
            // Nothing is left there but what its Undo brings back. The window that did it stays with that, also one that
            // only looked at what the house plays: it doesn't go on to the next.
            if (
              action.type === "stop" ||
              ((action.type === "remove" || action.type === "clearUpNext") &&
                !stateOf(playback).queue.length)
            ) {
              if (action.type !== "stop")
                result = { ...result, removal: stateOf(playback).queueRemoval };
              if (inView && !views.has(deviceId) && !remoteControllers.has(deviceId)) {
                views.set(deviceId, { had: playback.id });
                broadcast();
              }
            }
            // The window that brings back what was stopped, or an emptied Up next, sees it again.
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
              stateOf(playback!).queue.find((entry) => entry.id === entryId)?.title;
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
                        : action.type === "enqueueProvider" || action.type === "enqueueWeb"
                          ? `${added} ${action.title || "media"}`
                          : action.type === "enqueueRadio"
                            ? `${added} ${titleOf(action.entryId) || "media"}`
                            : action.type === "play"
                              ? `played ${titleOf(action.entryId) || "media"}`
                              : null;
            if (label) playback.session.notice(playedBy, `${playedBy.name} ${label}`);
          }
        } catch (error) {
          result = {
            ...result,
            ok: false,
            error: error instanceof Error ? error.message : "Couch couldn't do that. Try again.",
          };
        } finally {
          const { action } = command;
          if (action.type === "output" || (action.type === "volume" && !action.moving))
            endMoving(socket, action.deviceId);
          // A Playback started for a command that failed ends with it.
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
  const origin = urlFor(hostname === "0.0.0.0" || hostname === "::" ? "127.0.0.1" : hostname, port);
  // The app window loads Core from localhost (#644: Twitch rejects Origin 127.0.0.1).
  const local = [origin, urlFor("localhost", port)];
  const secureAdvertised = advertised.map((url) => secureOrigin(url, port));
  const allowedHosts = new Set(
    options.managedLan
      ? local.map((url) => new URL(url).host)
      : [...addresses]
          .map((address) => new URL(urlFor(address, port)).host)
          .concat(secureAdvertised.map((url) => new URL(url).host)),
  );
  const allowedOrigins = new Set(
    options.managedLan
      ? local
      : [...addresses]
          .map((address) => new URL(urlFor(address, port)).origin)
          .concat(secureAdvertised),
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
  const withHttp = (urls: string[]) =>
    allowLanHttp ? [...urls, ...urls.map((url) => httpOrigin(url, port))] : urls;

  let lanUrls: string[] = [];
  const publishLanUrls = (next = lanUrls) => {
    lanUrls = next;
    const current = store.originDomain() || suggestedDomain;
    const currentAlias = current
      ? secureOrigin(originDomainUrl(current, port, !current.startsWith("http://")), port)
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
          }),
      ),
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
                !store.originDomain().startsWith("http://"),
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
        // Stay HTTPS-only until setup finishes: Settings cannot reach this listener yet.
        const listener = await serve({
          ...serveOptions,
          hostname: network.address,
          port: listenPort,
          tls: { ...(await tls()), securePort: port },
        });
        if (listenPort !== port) return listener;
        // STUN only adds address candidates; HTTPS sharing and TURN work without it.
        const stun = await serveLiveStun(network, port).catch((error) => {
          console.error("Couch: live address discovery is unavailable.", error);
          return null;
        });
        await localRelay.setNetwork(network);
        listener.setAllowHttp(allowLanHttp);
        return {
          ...listener,
          stun: !!stun,
          stop: async () => {
            await Promise.all([listener.stop(), stun?.stop(), localRelay.setNetwork(null)]);
          },
        };
      },
      changed: (next, error, suggested) => {
        // A computer that starts before its network (a TV at boot) gets its radio in seconds, not minutes.
        if (next.length && !lanUrls.length) radio.retryNow();
        lanError = error;
        suggestedDomain = suggested ? `http://${new URL(suggested).hostname}:${port}` : "";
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
      // Start every producer's shutdown before waiting for any one producer.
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
