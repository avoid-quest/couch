import { type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from "react";

import { useLatest } from "@/latest";

import type { Action, ConnectionInfo } from "../../shared/protocol";
import type { VideoQuality } from "../../shared/providers";
import { useInterfaceSize } from "../interface-size";
import { playingOnDevice, useScreenWakeLock } from "../screen-wake-lock";
import { usePlaybackDevice } from "../sections/shell/PlaybackDevice";
import { dismissAll, failed, type UndoLimits } from "../toasts";
import { qualityOn, useVideoQualityPreference } from "../video-quality";
import { useChooser } from "./chooser";
import { useCommands } from "./commands";
import { forgetConnection } from "./connection";
import { createVersions, useCouchCache } from "./couch-cache";
import { deviceId, shareOncePaired } from "./device-id";
import { SessionGateContext } from "./gate-context";
import { useLocalHost } from "./local-host";
import { isNativeHost } from "./native-context";
import { linkedCodeAfter, pairingCodeFromHash } from "./pairing-link";
import { PlaybackClockContext } from "./playback-clock";
import { isTvPresentation } from "./presentation";
import { useSession, type Credentials } from "./session";
import {
  forgetPairing,
  storedCredentials,
  storePairing,
} from "./stored-pairing";
import { useToldName, useToldQuality } from "./told-to-core";
import { handleNavigation, useGamepads } from "./tv-keys";

const nativeHost = isNativeHost();
const tvPresentation = isTvPresentation();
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

const qualityWherePlayed = (state: SessionBag["state"], own: VideoQuality) =>
  qualityOn(
    state?.devices,
    state?.playsOn?.deviceId ?? deviceId(),
    deviceId(),
    own
  );

export function SessionGate({ children }: PropsWithChildren) {
  const device = usePlaybackDevice();
  const localHost = nativeHost && device?.mode === "local";
  const [credentials, setCredentials] = useState<Credentials | null>(() =>
    localHost ? null : storedCredentials()
  );
  const [linkedPairingCode, setLinkedPairingCode] = useState(() =>
    nativeHost ? "" : pairingCodeFromHash(location.hash)
  );
  const ownQuality = useVideoQualityPreference();

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- A pairing code leaves the address once it has been read.
  useEffect(() => {
    if (!nativeHost && pairingCodeFromHash(location.hash))
      history.replaceState(
        history.state,
        "",
        location.pathname + location.search
      );
  }, []);

  useGamepads();

  const versions = useRef(createVersions());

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
  } = useSession(credentials, handleNavigation, (next) =>
    versions.current.take(next)
  );
  const stillLinkedCode = linkedCodeAfter(linkedPairingCode, status);
  if (stillLinkedCode !== linkedPairingCode)
    setLinkedPairingCode(stillLinkedCode);
  const couch = JSON.stringify([
    credentials?.origin,
    credentials?.token,
    credentials?.installationId,
  ]);
  const { dismissedChooser, dismissChooser, requestedChooser, askWhere } =
    useChooser(couch, state?.playback);
  const screenWakeLock = useScreenWakeLock(
    !nativeHost && connected && playingOnDevice(state?.playbacks, deviceId())
  );
  const quality = qualityWherePlayed(state, ownQuality.quality);
  const videoQualityPreference = useMemo(
    () => ({ ...ownQuality, own: ownQuality.quality, quality }),
    [ownQuality, quality]
  );
  const qualities = useLatest(videoQualityPreference);
  useToldQuality({ connected, command, quality: ownQuality.quality });
  useToldName({ connected, credentials, localHost, devices: state?.devices });
  const remoteControlEnabled = details?.remoteControlEnabled === true;

  const cache = useCouchCache(versions, {
    credentials,
    details,
    identity,
    pairingRequired,
    isReady: connected && !!state,
  });
  const queryClient = cache.client;

  useInterfaceSize(state?.appearance);

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The styles of the whole page differ in the app and on a TV.
  useEffect(() => {
    document.body.classList.toggle("native-host", nativeHost);
    document.body.classList.toggle("tv-presentation", tvPresentation);
  }, []);

  const { host, retryHost, booting } = useLocalHost(localHost, setCredentials);

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- What one Couch said goes with it.
  useEffect(() => {
    dismissAll();
    return dismissAll;
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Another Couch has other things to say.
  }, [couch]);

  const { run, queue, offerUndo } = useCommands({
    credentials,
    command,
    readObservation,
    entries: state?.queue,
    qualities,
    askWhere,
  });

  const openMixer = useCallback(() => {
    const playback = readObservation()?.playback;
    if (playback) askWhere(playback);
  }, [readObservation, askWhere]);

  const savePairing = useCallback((value: Required<Credentials>) => {
    storePairing(value);
    void shareOncePaired().catch((reason: unknown) =>
      failed("Others can't play here yet", reason)
    );
    setCredentials(value);
  }, []);

  const unpair = useCallback(() => {
    forgetPairing();
    forgetConnection(location.origin);
    setCredentials(null);
  }, []);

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
