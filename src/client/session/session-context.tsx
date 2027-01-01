import { type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from "react";

import { useLatest } from "@/latest";
import { useStateFor } from "@/state-for";

import type {
  Action,
  ConnectionInfo,
  Domain,
  NavigationKey,
  SessionState,
} from "../../shared/protocol";
import type { VideoQuality } from "../../shared/providers";
import { undoMs } from "../../shared/undo";
import { apiSend, thisTab } from "../api/client";
import { ignore } from "../ignore";
import { useInterfaceSize } from "../interface-size";
import { applyTvNavigation } from "../navigation";
import { playingOnDevice, useScreenWakeLock } from "../screen-wake-lock";
import { usePlaybackDevice } from "../sections/shell/PlaybackDevice";
import {
  dismiss,
  dismissAll,
  failed,
  undoable,
  type UndoLimits,
} from "../toasts";
import { wakeTvRest } from "../tv-rest";
import { until } from "../until";
import {
  forItsScreen,
  qualityOn,
  useVideoQualityPreference,
} from "../video-quality";
import { forgetConnection } from "./connection";
import {
  deviceId,
  loadLocalDeviceName,
  saveLocalDeviceName,
  shareOncePaired,
  useLocalDeviceName,
} from "./device-id";
import { SessionGateContext } from "./gate-context";
import { couchApp, isNativeHost } from "./native-context";
import { linkedCodeAfter, pairingCodeFromHash } from "./pairing-link";
import { PlaybackClockContext } from "./playback-clock";
import { isTvPresentation } from "./presentation";
import { createQueries, outdate } from "./queries";
import { useSession, type Credentials } from "./session";
import {
  applyUndo,
  emptied,
  justQueued,
  queuedStands,
  undoPlan,
  undoStands,
} from "./undo";
import {
  canRepeat,
  hadHappened,
  undoPress,
  sameItem,
  whatFailed,
} from "./what-failed";
import { choosesHere } from "./where-it-plays";

const tokenKey = "couch.remote-token";
const installationKey = "couch.remote-installation-id";
const nativeHost = isNativeHost();
const tvPresentation = isTvPresentation();
let cacheSequence = 0;
const createCache = () => ({ id: ++cacheSequence, client: createQueries() });
const loadGamepad = () => import("../gamepad");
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

const queues = (action: Action) =>
  action.type === "playLive"
    ? action.playNow === false
    : ["enqueue", "enqueueProvider", "enqueueRadio", "enqueueWeb"].includes(
        action.type
      ) && !("playNow" in action && action.playNow);

function untilFound<Found>(find: () => Found[], isCurrent: () => boolean) {
  let tries = 0;
  return until(() => {
    const found = find();
    return found.length || tries++ >= 20 || !isCurrent() ? found : undefined;
  }, 25);
}

function storedCredentials(): Credentials | null {
  try {
    const token =
      localStorage.getItem(tokenKey) ??
      localStorage.getItem("modern-kodi.remote-token");
    if (token) {
      localStorage.setItem(tokenKey, token);
      localStorage.removeItem("modern-kodi.remote-token");
    }
    const installationId = localStorage.getItem(installationKey);
    return token && installationId
      ? { origin: location.origin, token, installationId }
      : null;
  } catch {
    return null;
  }
}

function dispatchTvRoute(key: "home" | "info") {
  const dispatch = (remaining: number) => {
    const portals =
      '[role="dialog"], [role="alertdialog"], [role="listbox"], [role="menu"], [data-slot="popover-content"]';
    const open = [...document.querySelectorAll<HTMLElement>(portals)].some(
      (element) =>
        !element.matches("[data-closed]") && element.getClientRects().length > 0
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
  queue: <T>(work: () => Promise<T>) => Promise<T>;
  offerUndo: (
    text: string,
    undo: () => Promise<unknown>,
    limits?: UndoLimits
  ) => void;
  pairingOrigin: string;
  linkedPairingCode: string;
  savePairing: (credentials: Required<Credentials>) => void;
  unpair: () => void;
  videoQualityPreference: ReturnType<typeof useVideoQualityPreference> & {
    own: VideoQuality;
  };
  screenWakeLock: ReturnType<typeof useScreenWakeLock>;
  remoteControlEnabled: boolean;
  playerTarget?: { id: string; status: string };
  dismissedChooser: string | null;
  dismissChooser: (request: string) => void;
  requestedChooser: string | null;
  openMixer: () => void;
};

export function useSessionGate(): SessionGateValue {
  const value = useContext(SessionGateContext);
  if (!value)
    throw new Error("useSessionGate must be used inside SessionGate.");
  return value;
}

export function useOptionalSessionGate(): SessionGateValue | null {
  return useContext(SessionGateContext);
}

function handleNavigation(key: NavigationKey) {
  if (!tvPresentation || wakeTvRest()) return;
  document.documentElement.setAttribute("data-keyboard", "");
  if (key !== "home" && key !== "info") {
    requestAnimationFrame(() => applyTvNavigation(key));
    return;
  }
  dispatchTvRoute(key);
}

export function SessionGate({ children }: PropsWithChildren) {
  const device = usePlaybackDevice();
  const localHost = nativeHost && device?.mode === "local";
  const [credentials, setCredentials] = useState<Credentials | null>(() =>
    localHost ? null : storedCredentials()
  );
  const [host, setHost] = useState<ConnectionInfo | null>(null);
  const [hostAttempt, setHostAttempt] = useState(0);
  const [booting, setBooting] = useStateFor(
    `${localHost} ${hostAttempt}`,
    () => localHost
  );
  const [linkedPairingCode, setLinkedPairingCode] = useState(() =>
    nativeHost ? "" : pairingCodeFromHash(location.hash)
  );
  const ownQuality = useVideoQualityPreference();
  const [dismissedChooser, setDismissedChooser] = useState<string | null>(null);
  const chooserRequests = useRef(0);

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- A pairing code leaves the address once it has been read.
  useEffect(() => {
    if (!nativeHost && pairingCodeFromHash(location.hash))
      history.replaceState(
        history.state,
        "",
        location.pathname + location.search
      );
  }, []);

  const navigateByGamepad = useEffectEvent((key: NavigationKey) => {
    if (wakeTvRest()) return;
    document.documentElement.setAttribute("data-keyboard", "");
    applyTvNavigation(key, false);
  });
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- A TV listens to game controllers, also to one that is plugged in later.
  useEffect(() => {
    if (!isTvPresentation()) return;
    let stop: (() => void) | undefined;
    let isOver = false;
    const load = () =>
      void loadGamepad().then(
        ({ readGamepads }) => {
          if (!isOver) stop = readGamepads(navigateByGamepad);
        },
        () => {
          if (!isOver)
            window.addEventListener("gamepadconnected", load, { once: true });
        }
      );
    load();
    return () => {
      isOver = true;
      window.removeEventListener("gamepadconnected", load);
      stop?.();
    };
  }, []);

  const revisions = useRef<{
    client: QueryClient;
    versions: SessionState["versions"];
  } | null>(null);
  const latestVersions = useRef<SessionState["versions"]>(undefined);
  const activeClient = useRef<QueryClient>(null);
  const handleVersions = (versions: SessionState["versions"]) => {
    latestVersions.current = versions;
    const client = activeClient.current;
    const previous = revisions.current;
    if (!client || previous?.client !== client) return;
    for (const domain of domains) {
      if (versions?.[domain] !== previous.versions?.[domain])
        outdate(client, domain);
    }
    revisions.current = { client, versions };
  };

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
  const stillLinkedCode = linkedCodeAfter(linkedPairingCode, status);
  if (stillLinkedCode !== linkedPairingCode)
    setLinkedPairingCode(stillLinkedCode);
  const couch = JSON.stringify([
    credentials?.origin,
    credentials?.token,
    credentials?.installationId,
  ]);
  const playbackId = state?.playback;
  const [requestedChooser, setRequestedChooser] = useStateFor<string | null>(
    `${couch} ${playbackId}`,
    (request) => (request?.startsWith(`${playbackId}:`) ? request : null)
  );
  const dismissChooser = useCallback(
    (request: string) => {
      setDismissedChooser(request);
      setRequestedChooser(null);
    },
    [setRequestedChooser]
  );
  const screenWakeLock = useScreenWakeLock(
    !nativeHost && connected && playingOnDevice(state?.playbacks, deviceId())
  );
  const place = state?.playsOn?.deviceId ?? deviceId();
  const quality = qualityOn(
    state?.devices,
    place,
    deviceId(),
    ownQuality.quality
  );
  const videoQualityPreference = useMemo(
    () => ({ ...ownQuality, own: ownQuality.quality, quality }),
    [ownQuality, quality]
  );
  const qualities = useLatest(videoQualityPreference);
  const toldQuality = useRef<VideoQuality>("auto");
  const screenQuality = ownQuality.quality;
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Core tells the other devices which quality this screen takes.
  useEffect(() => {
    if (!connected) toldQuality.current = "auto";
    else if (toldQuality.current !== screenQuality) {
      toldQuality.current = screenQuality;
      void command({ type: "screenQuality", quality: screenQuality }).catch(
        ignore
      );
    }
  }, [connected, screenQuality, command]);
  const localName = useLocalDeviceName();
  const ownName = state?.devices?.find(
    (device) => device.id === deviceId()
  )?.name;
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Core and this device's storage know the same name.
  useEffect(() => {
    if (!connected || !credentials || !ownName) return;
    const unsaved = (reason: unknown) =>
      failed("Couldn't save this device's name", reason);
    if (localHost) void loadLocalDeviceName().catch(unsaved);
    else if (!localName) void saveLocalDeviceName(ownName).catch(unsaved);
    else if (localName !== ownName)
      void apiSend(credentials, `/api/devices/${deviceId()}/name`, {
        name: localName,
      }).catch(unsaved);
  }, [connected, credentials, ownName, localName, localHost]);
  const remoteControlEnabled = details?.remoteControlEnabled === true;

  const isReady = connected && !!state;
  const cacheOwner = JSON.stringify([
    credentials?.origin,
    credentials?.token,
    credentials?.installationId,
    details?.installationId,
    pairingRequired,
    identity?.authority,
    identity?.device?.id,
  ]);
  const [cache] = useStateFor(cacheOwner, createCache);
  const queryClient = cache.client;
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- What was read from one Couch, or as somebody else, goes with its cache.
  useLayoutEffect(() => {
    activeClient.current = queryClient;
    return () => queryClient.clear();
  }, [queryClient]);

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Core counts up a version for all that is read from it: after a pause everything is read again.
  useEffect(() => {
    if (!isReady) {
      revisions.current = null;
      if (!pairingRequired) void queryClient.cancelQueries();
      return;
    }
    const previous = revisions.current;
    if (!previous || previous.client !== queryClient) {
      outdate(queryClient);
      revisions.current = {
        client: queryClient,
        versions: latestVersions.current,
      };
    }
  }, [isReady, queryClient, pairingRequired]);

  useInterfaceSize(state?.appearance);

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The app says when this computer's addresses change.
  useEffect(() => {
    if (localHost)
      return couchApp?.onAddresses((urls) =>
        setHost((current) => (current ? { ...current, urls } : current))
      );
  }, [localHost]);

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The styles of the whole page differ in the app and on a TV.
  useEffect(() => {
    document.body.classList.toggle("native-host", nativeHost);
    document.body.classList.toggle("tv-presentation", tvPresentation);
  }, []);

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The app starts Core on this computer, and says where it is.
  useEffect(() => {
    if (!localHost || !couchApp) return;
    let disposed = false;
    void couchApp
      .connection()
      .then((info) => {
        if (disposed) return;
        setHost(info);
        setCredentials({ origin: info.origin, token: info.token });
      })
      .catch((reason: unknown) => {
        if (!disposed) failed("Couch didn't start", reason);
      })
      .finally(() => {
        if (!disposed) setBooting(false);
      });
    return () => {
      disposed = true;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Try again asks the app anew.
  }, [localHost, hostAttempt, setBooting]);

  const currentCredentials = useLatest(credentials);
  const commandAttempt = useRef(0);

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- What one Couch said goes with it.
  useEffect(() => {
    dismissAll();
    return dismissAll;
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Another Couch has other things to say.
  }, [couch]);

  const offerUndo = useCallback(
    (text: string, undo: () => Promise<unknown>, limits?: UndoLimits) => {
      const owner = currentCredentials.current;
      const isCurrent = () => !!owner && owner === currentCredentials.current;
      undoable(text, undoPress(undo, isCurrent, limits?.repeats), limits);
    },
    [currentCredentials]
  );

  const seen = useRef(new Set<string>());
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Core sends Up next as it is: what has been in it tells what somebody just added.
  useEffect(() => {
    for (const { id } of state?.queue ?? []) seen.current.add(id);
  }, [state?.queue]);
  const queue = useCallback(
    async <T,>(work: () => Promise<T>, ownAttempt?: number) => {
      const attempt = ownAttempt ?? ++commandAttempt.current;
      const owner = currentCredentials.current;
      const before = readObservation();
      const known = new Set(seen.current);
      const isCurrent = () =>
        owner === currentCredentials.current &&
        attempt === commandAttempt.current;
      const result = await work();
      if (
        result === false ||
        result === null ||
        !owner ||
        !before ||
        !isCurrent()
      )
        return result;
      const added = await untilFound(() => {
        const now = readObservation();
        return now
          ? justQueued(
              before,
              now,
              known,
              (by) =>
                by.deviceId === deviceId() && (by.tab ?? thisTab) === thisTab
            )
          : [];
      }, isCurrent);
      if (!isCurrent()) return result;
      const now = readObservation();
      if (added.length) {
        const entryIds = added.map(({ id }) => id);
        offerUndo("Queued", () => command({ type: "unqueue", entryIds }), {
          stands: queuedStands(entryIds, now?.playback),
          repeats: true,
        });
      }
      return result;
    },
    [command, offerUndo, readObservation, currentCredentials]
  );

  const openMixer = useCallback(() => {
    const playback = readObservation()?.playback;
    if (playback)
      setRequestedChooser(`${playback}:here:${++chooserRequests.current}`);
  }, [readObservation, setRequestedChooser]);

  const run = useCallback(
    async function send(
      asked: Action,
      targetDeviceId?: string,
      isAgain = false
    ): Promise<boolean> {
      if (asked.type === "volume" && asked.moving)
        return command(asked, targetDeviceId).then(
          () => true,
          () => false
        );
      const { quality: usual, own } = qualities.current;
      const action = forItsScreen(
        asked,
        { usual, own },
        readObservation(),
        deviceId()
      );
      const owner = currentCredentials.current;
      const current = () => owner === currentCredentials.current;
      const started = Date.now();
      const before = readObservation();
      const keeps = keepsUndo.has(action.type);
      const pinned: Action =
        action.type === "stop"
          ? {
              type: "stop",
              playbackId:
                action.playbackId ?? before?.player.playbackId ?? undefined,
            }
          : action;
      const attempt = keeps ? commandAttempt.current : ++commandAttempt.current;
      dismiss("failed");
      try {
        if (queues(action)) {
          await queue(() => command(action, targetDeviceId), attempt);
          return current();
        }
        const removal = await command(pinned, targetDeviceId);
        const after = readObservation();
        if (
          after &&
          current() &&
          attempt === commandAttempt.current &&
          choosesHere(action, before, after)
        )
          setRequestedChooser(
            `${after.playback}:here:${++chooserRequests.current}`
          );
        if (before && current() && attempt === commandAttempt.current) {
          const undoable =
            action.type === "remove" ||
            action.type === "clearUpNext" ||
            (!!before.currentEntryId && action.type === "stop");
          const isLast = () => current() && attempt === commandAttempt.current;
          const [plan] = undoable
            ? await untilFound(() => {
                const after = readObservation();
                const found =
                  after &&
                  undoPlan(action, before, emptied(before, after, removal));
                return found ? [found] : [];
              }, isLast)
            : [];
          if (plan && isLast())
            offerUndo(
              plan.text,
              () =>
                applyUndo(
                  plan,
                  (action) =>
                    command(action, plan.resume ? targetDeviceId : undefined),
                  readObservation
                ),
              {
                stands: undoStands(plan, before.playback),
                until: started + undoMs,
                repeats: !plan.resume,
              }
            );
        }
        return current();
      } catch (reason) {
        if (isAgain && hadHappened(reason)) return current();
        const again = sameItem(pinned, before);
        if (current() && attempt === commandAttempt.current)
          failed(whatFailed(action), reason, {
            retry: canRepeat(again, reason, readObservation() ?? before)
              ? () => void send(again, targetDeviceId, true)
              : undefined,
          });
        return false;
      }
    },
    [
      command,
      offerUndo,
      queue,
      readObservation,
      currentCredentials,
      qualities,
      setRequestedChooser,
    ]
  );

  const savePairing = useCallback((value: Required<Credentials>) => {
    try {
      localStorage.setItem(tokenKey, value.token);
      localStorage.setItem(installationKey, value.installationId);
    } catch {}
    void shareOncePaired().catch((reason: unknown) =>
      failed("Others can't play here yet", reason)
    );
    setCredentials(value);
  }, []);

  const unpair = useCallback(() => {
    try {
      localStorage.removeItem(tokenKey);
      localStorage.removeItem(installationKey);
      localStorage.removeItem("modern-kodi.remote-token");
    } catch {}
    forgetConnection(location.origin);
    setCredentials(null);
  }, []);

  const retryHost = useCallback(
    () => setHostAttempt((attempt) => attempt + 1),
    []
  );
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
    ]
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
