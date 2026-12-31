import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from "react";
import { type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type {
  Action,
  ConnectionInfo,
  Domain,
  NavigationKey,
  SessionState,
} from "../../shared/protocol";
import { applyTvNavigation } from "../navigation";
import { useGamepadNavigation } from "../gamepad";
import { wakeTvRest } from "../tv-rest";
import { couchApp, isNativeHost } from "./native-context";
import { isTvPresentation } from "./presentation";
import { forgetConnection } from "./connection";
import { linkedCodeAfter, pairingCodeFromHash } from "./pairing-link";
import { createQueries, outdate } from "./queries";
import { useSession, type Credentials } from "./session";
import { useInterfaceSize } from "../interface-size";
import { forItsScreen, qualityOn, useVideoQualityPreference } from "../video-quality";
import type { VideoQuality } from "../../shared/providers";
import { playingOnDevice, useScreenWakeLock } from "../screen-wake-lock";
import { usePlaybackDevice } from "../sections/shell/PlaybackDevice";
import { choosesHere, resumesSomewhere } from "./where-it-plays";
import { applyUndo, emptied, justQueued, queuedStands, undoPlan, undoStands } from "./undo";
import { undoMs } from "../../shared/undo";
import { PlaybackClockContext } from "./playback-clock";
import { SessionGateContext } from "./gate-context";
import {
  announcePlay,
  deviceId,
  loadLocalDeviceName,
  saveLocalDeviceName,
  shareOncePaired,
  useLocalDeviceName,
} from "./device-id";
import { apiSend, thisTab } from "../api/client";
import {
  dismiss,
  dismissAll,
  failed,
  queued,
  undoable,
  type About,
  type UndoLimits,
} from "../toasts";
import {
  aboutAction,
  canRepeat,
  hadHappened,
  undoPress,
  sameItem,
  whatFailed,
} from "./what-failed";

const tokenKey = "couch.remote-token";
const installationKey = "couch.remote-installation-id";
const nativeHost = isNativeHost();
const tvPresentation = isTvPresentation();
let cacheSequence = 0;
const domains: readonly Domain[] = [
  "progress",
  "radio",
  "iptv",
  "providers",
  "playlists",
  "for-later",
  "hidden",
  "home",
  "identified",
  "devices",
  "settings",
  "sound",
  "bluetooth",
  "display",
];

// These change how the current item plays, never what an Undo brings back, so a coming Undo is still offered.
const keepsUndo = new Set<Action["type"]>([
  "volume",
  "mute",
  "tone",
  "seek",
  "pause",
  "speed",
  "holdSpeed",
  "track",
  "playsOn",
]);

/** What a finished command changed: its answer can come before the snapshot that shows it. */
async function untilFound<Found>(find: () => Found[], isCurrent: () => boolean) {
  let found = find();
  for (let tries = 0; !found.length && tries < 20 && isCurrent(); tries++) {
    await new Promise((resolve) => setTimeout(resolve, 25));
    found = find();
  }
  return found;
}

function storedCredentials(): Credentials | null {
  try {
    const token =
      localStorage.getItem(tokenKey) ?? localStorage.getItem("modern-kodi.remote-token");
    if (token) {
      localStorage.setItem(tokenKey, token);
      localStorage.removeItem("modern-kodi.remote-token");
    }
    const installationId = localStorage.getItem(installationKey);
    return token && installationId ? { origin: location.origin, token, installationId } : null;
  } catch {
    return null;
  }
}

function dispatchTvRoute(key: "home" | "info") {
  const dispatch = (remaining: number) => {
    const portals =
      '[role="dialog"], [role="alertdialog"], [role="listbox"], [role="menu"], [data-slot="popover-content"]';
    const open = [...document.querySelectorAll<HTMLElement>(portals)].some(
      (element) => !element.matches("[data-closed]") && element.getClientRects().length > 0,
    );
    if (open && remaining > 0) {
      applyTvNavigation("back");
      requestAnimationFrame(() => dispatch(remaining - 1));
    } else window.dispatchEvent(new Event(`couch-${key}`));
  };
  dispatch(3);
}

type SessionBag = Omit<ReturnType<typeof useSession>, "clock">;

export type SessionGateValue = SessionBag & {
  queryClient: QueryClient;
  nativeHost: boolean;
  localHost: boolean;
  tvPresentation: boolean;
  credentials: Credentials | null;
  setCredentials: (credentials: Credentials | null) => void;
  host: ConnectionInfo | null;
  retryHost: () => void;
  booting: boolean;
  run: (action: Action, targetDeviceId?: string) => Promise<boolean>;
  queue: <T>(title: string, work: () => Promise<T>) => Promise<T>;
  offerUndo: (
    text: string,
    undo: () => Promise<unknown>,
    about?: About,
    limits?: UndoLimits,
  ) => void;
  // Pairing origin for a new remote, and the code from a scanned pairing link.
  pairingOrigin: string;
  linkedPairingCode: string;
  savePairing: (credentials: Required<Credentials>) => void;
  unpair: () => void;
  // `quality` is what to ask for where Play goes, `own` what somebody chose for this Device's screen.
  videoQualityPreference: ReturnType<typeof useVideoQualityPreference> & { own: VideoQuality };
  screenWakeLock: ReturnType<typeof useScreenWakeLock>;
  remoteControlEnabled: boolean;
  playerTarget?: { id: string; status: string };
  // The request to choose where a shared source plays that was last closed. It outlives the player
  // surfaces, so moving between the now-playing bar and Now Playing does not reopen it.
  dismissedChooser: string | null;
  dismissChooser: (request: string) => void;
  // This window's own request after Play on a source's publisher, unless Core asks everyone (choosesHere).
  requestedChooser: string | null;
  // Opens the mixer for the playback this window views, as this window's own request.
  openMixer: () => void;
};

export function useSessionGate(): SessionGateValue {
  const value = useContext(SessionGateContext);
  if (!value) throw new Error("useSessionGate must be used inside SessionGate.");
  return value;
}

export function useOptionalSessionGate(): SessionGateValue | null {
  return useContext(SessionGateContext);
}

export function SessionGate({ children }: PropsWithChildren) {
  const device = usePlaybackDevice();
  // In Full mode this page is this computer's Core and connects as its host.
  const localHost = nativeHost && device?.mode === "local";
  const [credentials, setCredentials] = useState<Credentials | null>(() =>
    localHost ? null : storedCredentials(),
  );
  const [host, setHost] = useState<ConnectionInfo | null>(null);
  const [hostAttempt, setHostAttempt] = useState(0);
  const [booting, setBooting] = useState(localHost);
  const [linkedPairingCode, setLinkedPairingCode] = useState(() =>
    nativeHost ? "" : pairingCodeFromHash(location.hash),
  );
  const ownQuality = useVideoQualityPreference();
  const [dismissedChooser, setDismissedChooser] = useState<string | null>(null);
  const [requestedChooser, setRequestedChooser] = useState<string | null>(null);
  const chooserRequests = useRef(0);
  // Closing the mixer answers this window's request too.
  const dismissChooser = useCallback((request: string) => {
    setDismissedChooser(request);
    setRequestedChooser(null);
  }, []);

  useEffect(() => {
    if (linkedPairingCode)
      history.replaceState(history.state, "", location.pathname + location.search);
  }, []);

  function handleNavigation(key: NavigationKey) {
    if (!tvPresentation || wakeTvRest()) return;
    document.documentElement.setAttribute("data-keyboard", "");
    if (key !== "home" && key !== "info") {
      requestAnimationFrame(() => applyTvNavigation(key));
      return;
    }
    dispatchTvRoute(key);
  }
  // A controller's key applies at once, in the frame that read it while Couch had focus, never after it lost focus.
  // It is the TV's own input, not a phone's Remote.
  useGamepadNavigation((key) => {
    if (wakeTvRest()) return;
    document.documentElement.setAttribute("data-keyboard", "");
    applyTvNavigation(key, false);
  });

  // Session snapshots invalidate Query directly without re-rendering SessionGate when only
  // domain versions changed (for example periodic playback progress saves).
  const revisions = useRef<{ client: QueryClient; versions: SessionState["versions"] } | null>(
    null,
  );
  const latestVersions = useRef<SessionState["versions"]>(undefined);
  const activeQueryClient = useRef<QueryClient | null>(null);
  const handleVersions = useCallback((versions: SessionState["versions"]) => {
    latestVersions.current = versions;
    const client = activeQueryClient.current;
    const previous = revisions.current;
    if (!client || !previous || previous.client !== client) return;
    for (const domain of domains) {
      if (versions?.[domain] !== previous.versions?.[domain]) outdate(client, domain);
    }
    revisions.current = { client, versions };
  }, []);

  const {
    clock,
    readObservation,
    state,
    status,
    details,
    identity,
    playerStatus,
    pairingRequired,
    reachable,
    connected,
    command,
    reconnect,
    startLive,
    endLive,
    liveAudioInputs,
    liveSharing,
    localLiveSourceId,
  } = useSession(credentials, handleNavigation, handleVersions);
  useEffect(() => setLinkedPairingCode((code) => linkedCodeAfter(code, status)), [status]);
  const screenWakeLock = useScreenWakeLock(
    !nativeHost && connected && playingOnDevice(state?.playbacks, deviceId()),
  );
  const place = state?.playsOn?.deviceId ?? deviceId();
  const quality = qualityOn(state?.devices, place, deviceId(), ownQuality.quality);
  const videoQualityPreference = useMemo(
    () => ({ ...ownQuality, own: ownQuality.quality, quality }),
    [ownQuality, quality],
  );
  const qualities = useRef(videoQualityPreference);
  qualities.current = videoQualityPreference;
  // Core takes 1080p for a screen that said nothing, so most of them say nothing.
  const toldQuality = useRef<VideoQuality>("auto");
  useEffect(() => {
    if (!connected) toldQuality.current = "auto";
    else if (toldQuality.current !== ownQuality.quality) {
      toldQuality.current = ownQuality.quality;
      // An older Couch doesn't know it, and plays 1080p here.
      void command({ type: "screenQuality", quality: ownQuality.quality }).catch(() => {});
    }
  }, [connected, ownQuality.quality]);
  const localName = useLocalDeviceName();
  const ownName = state?.devices?.find((device) => device.id === deviceId())?.name;
  useEffect(() => {
    if (!connected || !credentials || !ownName) return;
    // The host's name is this app's installation name: reread it after an administrator renames it.
    // Elsewhere an unnamed device adopts its pairing name; a named one gives the Couch its name.
    const unsaved = (reason: unknown) => failed("Couldn't save this device's name", reason);
    if (localHost) void loadLocalDeviceName().catch(unsaved);
    else if (!localName) void saveLocalDeviceName(ownName).catch(unsaved);
    else if (localName !== ownName)
      void apiSend(credentials, `/api/devices/${deviceId()}/name`, { name: localName }).catch(
        unsaved,
      );
  }, [connected, credentials, ownName, localName, localHost]);
  // A cache belongs to one authenticated connection/authority, never to storage.
  // The new provider is selected during render, before old responses can become
  // visible under new credentials. Cleanup cancels the retired queries; its
  // detached client cannot populate the replacement client even if I/O ignores abort.
  // Local/loopback reachability comes from the session, not the browser's offline
  // indicator. Disconnected reads are disabled/cancelled below, never queued for replay.
  const cacheOwner = [
    credentials?.origin,
    credentials?.token,
    credentials?.installationId,
    details?.installationId,
    pairingRequired,
    identity?.authority,
    identity?.device?.id,
  ] as const;
  const cacheRef = useRef<{ owner: typeof cacheOwner; id: number; client: QueryClient } | null>(
    null,
  );
  if (
    !cacheRef.current ||
    cacheRef.current.owner.some((value, index) => value !== cacheOwner[index])
  )
    cacheRef.current = {
      owner: cacheOwner,
      id: ++cacheSequence,
      client: createQueries(),
    };
  const cache = cacheRef.current;
  const queryClient = cache.client;
  activeQueryClient.current = queryClient;
  useLayoutEffect(() => () => queryClient.clear(), [queryClient]);
  const remoteControlEnabled = details?.remoteControlEnabled === true;

  // The first snapshot after a reconnect or cache replacement outdates everything,
  // including revisions reset by a server restart; subsequent version bumps run in handleVersions.
  useEffect(() => {
    if (!connected || !state) {
      revisions.current = null;
      // Pairing requests must run before there is an authenticated session.
      if (!pairingRequired) void queryClient.cancelQueries();
      return;
    }
    const previous = revisions.current;
    if (!previous || previous.client !== queryClient) {
      outdate(queryClient);
      revisions.current = { client: queryClient, versions: latestVersions.current };
    }
  }, [connected, !!state, queryClient, pairingRequired]);

  useInterfaceSize(state?.appearance);

  useEffect(() => {
    if (localHost)
      return couchApp!.onAddresses((urls) =>
        setHost((current) => (current ? { ...current, urls } : current)),
      );
  }, [localHost]);

  useEffect(() => {
    document.body.classList.toggle("native-host", nativeHost);
    document.body.classList.toggle("tv-presentation", tvPresentation);
    if (!localHost) return;
    let disposed = false;
    setBooting(true);
    void couchApp!
      .connection()
      .then((info) => {
        if (disposed) return;
        setHost(info);
        setCredentials({ origin: info.origin, token: info.token });
      })
      .catch((reason) => {
        if (!disposed) failed("Couch didn't start", reason);
      })
      .finally(() => {
        if (!disposed) setBooting(false);
      });
    return () => {
      disposed = true;
    };
  }, [localHost, hostAttempt, setCredentials]);

  const currentCredentials = useRef(credentials);
  const commandAttempt = useRef(0);
  currentCredentials.current = credentials;

  useEffect(() => {
    dismissAll();
    setRequestedChooser(null);
    return dismissAll;
  }, [credentials?.origin, credentials?.token, credentials?.installationId]);
  // A request belongs to the playback it was made for; viewing another one retires it.
  useEffect(
    () =>
      setRequestedChooser((request) =>
        request?.startsWith(`${state?.playback}:`) ? request : null,
      ),
    [state?.playback],
  );

  const offerUndo = useCallback(
    (text: string, undo: () => Promise<unknown>, about?: About, limits?: UndoLimits) => {
      const owner = currentCredentials.current;
      const isCurrent = () => !!owner && owner === currentCredentials.current;
      undoable(text, undoPress(undo, isCurrent, about, limits?.repeats), about, limits);
    },
    [],
  );

  // Every entry this tab has seen: what it queues next is none of these.
  const seen = useRef(new Set<string>());
  useEffect(() => {
    for (const { id } of state?.queue ?? []) seen.current.add(id);
  }, [state?.queue]);
  // Confirm the requesting action, including REST callers, under its original connection.
  const queue = useCallback(
    async <T,>(
      title: string | undefined,
      work: () => Promise<T>,
      attempt = ++commandAttempt.current,
    ) => {
      const owner = currentCredentials.current;
      const before = readObservation(),
        known = new Set(seen.current);
      const result = await work();
      if (
        result !== false &&
        result !== null &&
        owner &&
        owner === currentCredentials.current &&
        attempt === commandAttempt.current &&
        before
      ) {
        const isCurrent = () =>
          owner === currentCredentials.current && attempt === commandAttempt.current;
        // Its own entries: meanwhile somebody else may have queued too. The answer can come before their snapshot.
        const own = () => {
          const now = readObservation();
          return now
            ? justQueued(
                before,
                now,
                known,
                (by) => by.deviceId === deviceId() && (by.tab ?? thisTab) === thisTab,
              )
            : [];
        };
        const added = await untilFound(own, isCurrent);
        if (!isCurrent()) return result;
        // Somebody here has gone on to another device meanwhile, where it isn't.
        if (!added.length && readObservation()?.controlling !== before.controlling) return result;
        const about =
          added.length === 1
            ? added[0]
            : title
              ? { title, thumbnail: added[0]?.thumbnail }
              : undefined;
        const entryIds = added.map(({ id }) => id);
        const undo = undoPress(
          () => command({ type: "unqueue", entryIds }),
          () => owner === currentCredentials.current,
          about,
          true,
        );
        queued(
          about,
          entryIds.length ? undo : undefined,
          queuedStands(entryIds, readObservation()?.playback),
        );
      }
      return result;
    },
    [command, readObservation],
  );

  const openMixer = useCallback(() => {
    const playback = readObservation()?.playback;
    if (playback) setRequestedChooser(`${playback}:here:${++chooserRequests.current}`);
  }, [readObservation]);

  const run = useCallback(
    async function send(asked: Action, targetDeviceId?: string, isAgain = false): Promise<boolean> {
      // A step of a volume that still moves: the last one says what there is to say.
      if (asked.type === "volume" && asked.moving)
        return command(asked, targetDeviceId).then(
          () => true,
          () => false,
        );
      const { quality: usual, own } = qualities.current;
      const action = forItsScreen(asked, { usual, own }, readObservation(), deviceId());
      const owner = currentCredentials.current;
      const current = () => owner === currentCredentials.current;
      const started = Date.now();
      const before = readObservation();
      const keeps = keepsUndo.has(action.type);
      // Stop and its Undo mean the same item, also when another controller advances the queue meanwhile.
      const pinned: Action =
        action.type === "stop"
          ? {
              type: "stop",
              playbackId: action.playbackId ?? before?.player.playbackId ?? undefined,
            }
          : action;
      const attempt = keeps ? commandAttempt.current : ++commandAttempt.current;
      dismiss("failed");
      let removal: SessionState["queueRemoval"];
      try {
        if (
          ((action.type === "enqueue" ||
            action.type === "enqueueProvider" ||
            action.type === "enqueueRadio" ||
            action.type === "enqueueWeb") &&
            !action.playNow) ||
          (action.type === "playLive" && action.playNow === false)
        ) {
          await queue(
            action.type === "enqueue"
              ? action.entry.title
              : "title" in action
                ? action.title
                : undefined,
            () => command(action, targetDeviceId),
            attempt,
          );
        } else {
          removal = await command(pinned, targetDeviceId);
          if (
            current() &&
            (((action.type === "enqueue" ||
              action.type === "enqueueProvider" ||
              action.type === "enqueueRadio" ||
              action.type === "enqueueWeb") &&
              action.playNow) ||
              (action.type === "playLive" && action.playNow !== false))
          ) {
            const named =
              "outputs" in action && action.outputs
                ? action.outputs
                : action.deviceId
                  ? [{ deviceId: action.deviceId }]
                  : undefined;
            // On the player its devices button says where it plays.
            if (named || location.pathname !== "/now") announcePlay(readObservation(), named);
          }
          // A TV resumes on itself.
          if (current() && !tvPresentation && resumesSomewhere(action, before))
            announcePlay(readObservation());
          const after = readObservation();
          if (current() && attempt === commandAttempt.current && choosesHere(action, before, after))
            setRequestedChooser(`${after!.playback}:here:${++chooserRequests.current}`);
        }
        if (before && current() && attempt === commandAttempt.current) {
          const undoable =
            action.type === "remove" ||
            action.type === "clearUpNext" ||
            (!!before.currentEntryId && action.type === "stop");
          const isLast = () => current() && attempt === commandAttempt.current;
          const [plan] = undoable
            ? await untilFound(() => {
                const after = readObservation();
                const found = after && undoPlan(action, before, emptied(before, after, removal));
                return found ? [found] : [];
              }, isLast)
            : [];
          if (plan && isLast())
            offerUndo(
              plan.text,
              () =>
                applyUndo(
                  plan,
                  // Only playing it again needs the TV a Remote controls; the rest says itself what it is about.
                  (action) => command(action, plan.resume ? targetDeviceId : undefined),
                  readObservation,
                ),
              plan.about,
              {
                stands: undoStands(plan, before.playback),
                until: started + undoMs,
                // Playing it again takes several steps.
                repeats: !plan.resume,
              },
            );
        }
        return current();
      } catch (reason) {
        if (isAgain && hadHappened(reason)) return current();
        const again = sameItem(pinned, before);
        if (current() && attempt === commandAttempt.current)
          failed(whatFailed(action), reason, {
            about: aboutAction(pinned, before),
            retry: canRepeat(again, reason, readObservation() ?? before)
              ? () => void send(again, targetDeviceId, true)
              : undefined,
          });
        return false;
      }
    },
    [command, offerUndo, queue, readObservation],
  );

  const savePairing = useCallback((value: Required<Credentials>) => {
    try {
      localStorage.setItem(tokenKey, value.token);
      localStorage.setItem(installationKey, value.installationId);
    } catch {
      /* Pairing still works for this tab. */
    }
    void shareOncePaired().catch((reason) => failed("Others can't play here yet", reason));
    setCredentials(value);
  }, []);

  const unpair = useCallback(() => {
    try {
      localStorage.removeItem(tokenKey);
      localStorage.removeItem(installationKey);
      localStorage.removeItem("modern-kodi.remote-token");
    } catch {
      /* Storage may be disabled. */
    }
    forgetConnection(location.origin);
    setCredentials(null);
  }, []);

  const retryHost = useCallback(() => setHostAttempt((attempt) => attempt + 1), []);
  const pairingOrigin = credentials?.origin ?? location.origin;
  const value = useMemo<SessionGateValue>(
    () => ({
      queryClient,
      nativeHost,
      localHost,
      tvPresentation,
      credentials,
      setCredentials,
      host,
      retryHost,
      booting,
      command,
      readObservation,
      state,
      status,
      details,
      identity,
      playerStatus,
      pairingRequired,
      reachable,
      connected,
      run,
      queue,
      offerUndo,
      reconnect,
      startLive,
      endLive,
      liveAudioInputs,
      liveSharing,
      localLiveSourceId,
      openMixer,
      pairingOrigin,
      linkedPairingCode,
      savePairing,
      unpair,
      videoQualityPreference,
      screenWakeLock,
      remoteControlEnabled,
      dismissedChooser,
      dismissChooser,
      requestedChooser,
    }),
    [
      queryClient,
      localHost,
      credentials,
      host,
      retryHost,
      booting,
      command,
      readObservation,
      state,
      status,
      details,
      identity,
      playerStatus,
      pairingRequired,
      reachable,
      connected,
      run,
      queue,
      offerUndo,
      reconnect,
      startLive,
      endLive,
      liveAudioInputs,
      liveSharing,
      localLiveSourceId,
      openMixer,
      pairingOrigin,
      linkedPairingCode,
      savePairing,
      unpair,
      videoQualityPreference,
      screenWakeLock,
      remoteControlEnabled,
      dismissedChooser,
      dismissChooser,
      requestedChooser,
    ],
  );
  return (
    <PlaybackClockContext.Provider value={clock}>
      <SessionGateContext.Provider value={value}>
        <QueryClientProvider key={cache.id} client={queryClient}>
          {children}
        </QueryClientProvider>
      </SessionGateContext.Provider>
    </PlaybackClockContext.Provider>
  );
}
