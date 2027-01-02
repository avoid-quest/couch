import {
  startTransition,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react";

import { buildKey, loadedBuild } from "../../shared/build";
import type { DeviceSharing } from "../../shared/device-sharing";
import type { DeviceIdentity } from "../../shared/devices";
import { messageOf } from "../../shared/message-of";
import {
  aliveMessage,
  type Action,
  type ClientMessage,
  type NavigationKey,
  type PlayerMessage,
  type ServerMessage,
  type SessionState,
} from "../../shared/protocol";
import {
  createMessageReader,
  createSessionParts,
} from "../../shared/session-parts";
import { answerOf, forgetCoreAnswers } from "../api/client";
import { setCoreTime } from "../core-clock";
import { errorText } from "../error-text";
import { ignore } from "../ignore";
import { useLatest } from "../latest";
import { reloadAppShell } from "../register-sw";
import type { connectRemoteText } from "../remote-text";
import { endUndo, failed, notice } from "../toasts";
import { connectAlive } from "./alive";
import { connectBehind } from "./behind";
import {
  isConnectionDetails,
  knownConnection,
  rememberConnection,
} from "./connection";
import {
  deviceId,
  loadLocalDeviceSharing,
  localDeviceSharing,
  subscribeDeviceIdentity,
} from "./device-id";
import { useIdentityCheck } from "./identity-check";
import type { createLiveSession } from "./live";
import { couchApp } from "./native-context";
import { hearLive, loseLive } from "./now-playing";
import {
  listen,
  liveToJoin,
  loadLive,
  preparePlayer,
  readyLive,
} from "./parts";
import { emptyPlaybackClock, type PlaybackClock } from "./playback-clock";
import { connectPlayer, connectSharing } from "./player-connection";
import { isAndroid, isTvPresentation } from "./presentation";
import { createId, createRequests } from "./requests";
import { createRetry } from "./retry";
import { sameClock, sameCredentials, sameSessionState } from "./same-session";
import { useSharingHere } from "./sharing-here";
import { socketUrl, uploadUrls } from "./socket-url";
import {
  hasLiveToJoin,
  isClock,
  mayPlayHere,
  newsForHere,
  statusHeardHere,
  withoutClock,
} from "./whole-state";

export { createId } from "./requests";

export type ClientPlayerState = Omit<
  SessionState["player"],
  "position" | "duration"
>;
export type ClientSessionState = Omit<SessionState, "player"> & {
  player: ClientPlayerState;
};

export type Credentials = {
  origin: string;
  token: string;
  installationId?: string;
};
export type ConnectionStatus =
  | "connecting"
  | "syncing"
  | "connected"
  | "reconnecting"
  | "server-unavailable"
  | "pairing-required"
  | "connection-rejected"
  | "build-mismatch";
const answering = new Set<ConnectionStatus>([
  "connected",
  "pairing-required",
  "connection-rejected",
]);
type LiveSession = ReturnType<typeof createLiveSession>;
type Message<Type extends ServerMessage["type"]> = Extract<
  ServerMessage,
  { type: Type }
>;

const loadRemoteText = () => import("../remote-text");

function useSteadyCredentials(given: Credentials | null) {
  const isGiven = !!given;
  const { origin: couch = "", token = "", installationId } = given ?? {};
  return useMemo<Credentials | null>(
    () => (isGiven ? { origin: couch, token, installationId } : null),
    [isGiven, couch, token, installationId]
  );
}

export function useSession(
  given: Credentials | null,
  onNavigation?: (key: NavigationKey) => void,
  onVersions?: (versions: SessionState["versions"]) => void
) {
  const credentials = useSteadyCredentials(given);
  const navigate = useEffectEvent((key: NavigationKey) => onNavigation?.(key));
  const reportVersions = useEffectEvent((versions: SessionState["versions"]) =>
    onVersions?.(versions)
  );
  const [connectionDetails, setConnectionDetails] = useState(knownConnection);
  const [owner, setOwner] = useState(credentials);
  const currentCredentials = useLatest(credentials);
  const [identity, setIdentity] = useState<DeviceIdentity | null>(null);
  const [credentialRejected, setCredentialRejected] = useState(false);
  const [state, setState] = useState<ClientSessionState | null>(null);
  const [devicesVersion, setDevicesVersion] = useState<number | undefined>(
    undefined
  );
  const observation = useRef<SessionState | null>(null);
  const [clock, setClock] = useState<PlaybackClock>(emptyPlaybackClock);
  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  const socket = useRef<WebSocket | null>(null);
  const socketCredentials = useRef<Credentials | null>(null);
  const ready = useRef(false);
  const requests = useRef(createRequests());
  const retryNow = useRef<() => void>(undefined);
  const live = useRef<LiveSession | null>(null);
  const sharing = useRef<ReturnType<typeof connectSharing> | null>(null);
  const [localLiveSourceId, setLocalLiveSourceId] = useState<string | null>(
    null
  );

  const command = useCallback(
    (action: Action, targetDeviceId?: string) => {
      const connection = socket.current;
      if (
        !sameCredentials(credentials, currentCredentials.current) ||
        !sameCredentials(credentials, socketCredentials.current) ||
        !ready.current ||
        connection?.readyState !== WebSocket.OPEN
      ) {
        return Promise.reject(
          new Error("Couch isn't connected. Try again when it's back.")
        );
      }
      return requests.current.ask(connection, action, targetDeviceId);
    },
    [credentials, currentCredentials]
  );

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- This is the connection to Core: it opens with a Couch, and closes before another one.
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- Nothing of the last connection stays once another one opens.
    setState(null);
    setDevicesVersion(undefined);
    observation.current = null;
    setClock(emptyPlaybackClock);
    setIdentity(null);
    setOwner(credentials);
    setCredentialRejected(false);
    ready.current = false;
    let disposed = false;
    const controller = new AbortController();
    let authenticate = !!credentials;
    const retry = createRetry(() => void connect());
    let handshake: ReturnType<typeof setTimeout> | undefined;
    let textInput: ReturnType<typeof connectRemoteText> | undefined;
    let player: ReturnType<typeof connectPlayer> | undefined;
    let stopBehind: (() => void) | undefined;
    let alive: ReturnType<typeof connectAlive> | undefined;
    let hearsLive = false;
    let rendererStatus: SessionState["player"]["status"] = "idle";
    let syncedStatus: SessionState["player"]["status"] = "idle";
    let publishing = false;
    let advertised: DeviceSharing | undefined;
    const advertiseSharing = () => {
      const connection = socket.current,
        own = localDeviceSharing();
      if (
        connection?.readyState === WebSocket.OPEN &&
        sameCredentials(credentials, socketCredentials.current) &&
        (own.audio !== advertised?.audio || own.video !== advertised?.video)
      ) {
        advertised = own;
        connection.send(
          JSON.stringify({
            type: "command",
            requestId: createId(),
            action: { type: "sharing", sharing: own },
          } satisfies ClientMessage)
        );
      }
    };
    const unsubscribeIdentity = subscribeDeviceIdentity(advertiseSharing);
    const reportPlayback = () => {
      void couchApp
        ?.reportPlayback?.(
          publishing
            ? "playing"
            : ["loading", "playing", "paused"].includes(syncedStatus)
              ? syncedStatus
              : rendererStatus
        )
        .catch(ignore);
    };
    const stopPlayback = () => {
      textInput?.close();
      textInput = undefined;
      live.current?.close();
      live.current = sharing.current = null;
      publishing = false;
      setLocalLiveSourceId(null);
      player?.close();
      stopBehind?.();
      alive?.close();
      alive = undefined;
      liveToJoin(false);
      listen(false, false, credentials, "Couch");
      rendererStatus = syncedStatus = "idle";
      reportPlayback();
    };

    const retryLater = () => {
      retry.later();
    };
    const pairingRequired = () => {
      authenticate = false;
      ready.current = false;
      observation.current = null;
      setClock(emptyPlaybackClock);
      setState(null);
      setDevicesVersion(undefined);
      setIdentity(null);
      setCredentialRejected(true);
      hearLive(false);
      setStatus("pairing-required");
      requests.current.lose();
      void connect();
    };
    const open = (origin: string, bearer: string) => {
      advertised = localDeviceSharing();
      const connection = new WebSocket(socketUrl(origin, bearer, advertised));
      const read = createMessageReader();
      const uploadUrl = uploadUrls(origin, bearer);
      const parts = createSessionParts();
      let baseline = false;
      let iceServers: RTCIceServer[] = [];
      socket.current = connection;
      socketCredentials.current = credentials;
      const isCurrent = () =>
        !disposed &&
        socket.current === connection &&
        sameCredentials(credentials, currentCredentials.current);
      const lose = () => {
        socket.current = null;
        socketCredentials.current = null;
        clearTimeout(handshake);
        stopPlayback();
        ready.current = false;
        observation.current = null;
        setClock(emptyPlaybackClock);
        requests.current.lose();
      };
      const tell = (message: object) => {
        if (isCurrent() && connection.readyState === WebSocket.OPEN)
          connection.send(JSON.stringify(message));
      };
      handshake = setTimeout(() => connection.close(), 8_000);

      connection.addEventListener("open", () => {
        if (!isCurrent()) return;
        setStatus("syncing");
        advertiseSharing();
        if (isTvPresentation())
          void loadRemoteText()
            .then(({ connectRemoteText }) => {
              if (!isCurrent() || connection.readyState !== WebSocket.OPEN)
                return;
              textInput = connectRemoteText((field) =>
                tell({ type: "textFocus", field })
              );
            })
            .catch(ignore);
        stopBehind = connectBehind((message) => {
          if (connection.readyState === WebSocket.OPEN)
            connection.send(JSON.stringify(message));
        });
        const openLive = async () => {
          const { createLiveSession } = await loadLive();
          if (!isCurrent())
            throw new Error("The connection was lost. Try again.");
          return (live.current ??= createLiveSession({
            iceServers,
            send: tell,
            command: async (action) => {
              await command(action);
            },
            upload: (sourceId, key) => new WebSocket(uploadUrl(sourceId, key)),
            uploadUrl,
            failed: (error) => {
              if (!isCurrent()) return;
              const said = errorText(error);
              const { what, then } =
                /^(?<what>.+?)\.\s+(?<then>.+)$/su.exec(said)?.groups ?? {};
              failed(what ?? "Sharing stopped", then ?? said);
            },
            published: (source) => {
              if (isCurrent()) {
                publishing = !!source;
                setLocalLiveSourceId(source?.id ?? null);
                reportPlayback();
              }
            },
          }));
        };
        sharing.current = connectSharing({
          live: () => live.current,
          openLive,
        });
        player = connectPlayer({
          report: (playing) => {
            rendererStatus = playing.status;
            reportPlayback();
            if (connection.readyState === WebSocket.OPEN)
              connection.send(
                JSON.stringify({
                  type: "player",
                  state: playing,
                } satisfies PlayerMessage)
              );
          },
          live: () => live.current,
          openLive,
        });
      });
      const take = (whole: SessionState) => {
        const news = newsForHere(whole, observation.current);
        endUndo(whole);
        if (news) notice(news);
        baseline = true;
        clearTimeout(handshake);
        retry.worked();
        ready.current = true;
        observation.current = whole;
        live.current?.observe(whole.liveSources ?? []);
        liveToJoin(hasLiveToJoin(whole));
        if (mayPlayHere(whole)) preparePlayer();
        syncedStatus = statusHeardHere(whole);
        reportPlayback();
        reportVersions(whole.versions);
        const next = withoutClock(whole);
        startTransition(() => {
          setDevicesVersion(whole.versions?.devices);
          setState((shown) =>
            sameSessionState(shown, next.state) ? shown : next.state
          );
          setClock((shown) =>
            sameClock(shown, next.clock) ? shown : next.clock
          );
          setStatus("connected");
        });
        alive ??= connectAlive({
          ask: () => connection.send(aliveMessage),
          silent: () => {
            loseLive();
            setStatus("reconnecting");
            retry.silent(() => {
              lose();
              connection.close();
            });
          },
          back: () => {
            retry.back();
            hearLive(hearsLive);
            setStatus("connected");
          },
          hearsLive: () => hearsLive,
        });
      };
      const takeClock = (message: Message<"clock">) => {
        const { playbackId, position, duration, at, rate } = message;
        const previous = observation.current;
        if (!baseline || previous?.player.playbackId !== playbackId) return;
        observation.current = {
          ...previous,
          player: { ...previous.player, position, duration },
        };
        const next = { playbackId, position, duration, at, rate };
        setClock((shown) => (sameClock(shown, next) ? shown : next));
      };
      const updateApp = ({ type, requestId, action }: Message<"updates">) =>
        void couchApp?.update?.(action).then(
          (update) => tell({ type, requestId, state: update }),
          (reason: unknown) =>
            tell({ type, requestId, error: messageOf(reason) })
        );
      const hear = (wanted: Message<"sendspin">) => {
        hearsLive = isAndroid() && wanted.listen && !!wanted.live;
        hearLive(hearsLive);
        const own = observation.current?.devices?.find(
          (device) => device.id === deviceId()
        );
        listen(
          wanted.listen,
          wanted.watch,
          credentials,
          own?.name ?? "Couch",
          wanted.live,
          syncedStatus === "playing",
          wanted.tone
        );
      };
      const typeText = (message: Message<"text">) => {
        const ok = textInput?.receive(message) ?? false;
        tell({ type: "textResult", requestId: message.requestId, ok });
      };
      const refuse = () => connection.close(4002, "Invalid response");
      const follow = (message: ServerMessage) => {
        switch (message.type) {
          case "clock":
            if (isClock(message)) takeClock(message);
            else refuse();
            break;
          case "time":
            if (Number.isFinite(message.now)) setCoreTime(message.now);
            else refuse();
            break;
          case "updates":
            updateApp(message);
            break;
          case "player":
            player?.play(message.command);
            break;
          case "liveIceServers":
            iceServers = message.iceServers;
            live.current?.receive(message);
            break;
          case "livePeers":
          case "liveSignal":
            player?.receive(message);
            break;
          case "sendspin":
            hear(message);
            break;
          case "text":
            typeText(message);
            break;
          case "navigation":
            navigate(message.key);
            break;
          case "result":
            requests.current.answer(message);
            break;
          default:
        }
      };
      connection.addEventListener("message", (event: MessageEvent<string>) => {
        if (!isCurrent()) return;
        alive?.heard();
        let message: ServerMessage;
        try {
          message = read(event.data);
        } catch {
          refuse();
          return;
        }
        const whole = parts(message);
        if (whole) take(whole);
        else follow(message);
      });
      connection.addEventListener("error", () => connection.close());
      connection.addEventListener("close", (event) => {
        if (!isCurrent()) return;
        lose();
        if (event.code === 4001) {
          pairingRequired();
          return;
        }
        loseLive();
        setStatus("reconnecting");
        retryLater();
      });
    };
    // oxlint-disable-next-line complexity -- Each answer from Core decides the next step, and leaving can end it after any of them.
    const connect = async () => {
      if (disposed) return;
      retry.clear();
      forgetCoreAnswers();
      if (authenticate)
        setStatus(retry.isFirst ? "connecting" : "reconnecting");
      const origin = credentials?.origin ?? location.origin;
      const unavailable = () => {
        if (!disposed) {
          setStatus("server-unavailable");
          retryLater();
        }
      };
      try {
        const signal = AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(4_000),
        ]);
        const response = await fetch(`${origin}/api/connection`, {
          signal,
          redirect: "error",
        });
        if (!response.ok) return unavailable();
        const next: unknown = await response.json();
        if (disposed) return;
        if (!isConnectionDetails(next)) return unavailable();
        setConnectionDetails({ origin, details: next });
        if (
          authenticate &&
          credentials?.installationId &&
          next.installationId !== credentials.installationId
        ) {
          pairingRequired();
          return;
        }
        if (authenticate && credentials) {
          const { token: bearer } = credentials;
          const read = async <T>(path: string) => {
            const answer = await fetch(`${origin}${path}`, {
              headers: { Authorization: `Bearer ${bearer}` },
              signal,
            });
            if (disposed || !authenticate) return;
            if (answer.status === 401) {
              pairingRequired();
              return;
            }
            if (answer.status === 403) {
              setStatus("connection-rejected");
              return;
            }
            if (!answer.ok) throw new Error("Server unavailable");
            return answerOf<T>(answer);
          };
          const asset = buildKey(loadedBuild);
          const identified = read<DeviceIdentity>("/api/devices/me");
          identified.catch(ignore);
          const build = asset
            ? await read<typeof loadedBuild>("/api/build")
            : null;
          if (build === undefined || disposed) return;
          if (asset) {
            if (!build) return unavailable();
            const current = buildKey(build);
            if (current !== asset) {
              setStatus("build-mismatch");
              try {
                const key = `couch.asset-refresh:${origin}`;
                if (current && sessionStorage.getItem(key) !== current) {
                  sessionStorage.setItem(key, current);
                  await reloadAppShell();
                }
              } catch {}
              return;
            }
            try {
              sessionStorage.removeItem(`couch.asset-refresh:${origin}`);
            } catch {}
          }
          const caller = await identified;
          if (caller === undefined || disposed) return;
          setIdentity(caller);
          setCredentialRejected(false);
        }
      } catch {
        unavailable();
        return;
      }
      if (!authenticate || !credentials) {
        setStatus("pairing-required");
        retry.worked();
        retry.later(5_000);
        return;
      }
      await loadLocalDeviceSharing().catch(ignore);
      if (disposed) return;
      open(origin, credentials.token);
    };

    const wake = (event: Event) => {
      if (
        disposed ||
        !authenticate ||
        !credentials ||
        !sameCredentials(credentials, currentCredentials.current) ||
        document.visibilityState !== "visible"
      )
        return;
      if (event instanceof PageTransitionEvent && !event.persisted) return;
      retry.waiting();
    };
    document.addEventListener("visibilitychange", wake);
    document.addEventListener("visibilitychange", readyLive);
    window.addEventListener("pageshow", wake);
    window.addEventListener("online", wake);
    retryNow.current = () => retry.now();
    void connect();
    return () => {
      disposed = true;
      unsubscribeIdentity();
      document.removeEventListener("visibilitychange", wake);
      document.removeEventListener("visibilitychange", readyLive);
      window.removeEventListener("pageshow", wake);
      window.removeEventListener("online", wake);
      controller.abort();
      ready.current = false;
      retry.clear();
      retryNow.current = undefined;
      clearTimeout(handshake);
      requests.current.lose();
      stopPlayback();
      hearLive(false);
      socket.current?.close();
      socket.current = null;
      socketCredentials.current = null;
    };
  }, [credentials, command, currentCredentials]);

  const current = sameCredentials(owner, credentials);
  const snapshot = current ? state : null;
  const connectionStatus: ConnectionStatus = current
    ? status
    : credentials
      ? "connecting"
      : "pairing-required";
  const isGiven = !!credentials;
  const origin = credentials?.origin ?? location.origin;
  const publicDetails =
    connectionDetails?.origin === origin ? connectionDetails.details : null;
  const installationName = snapshot?.installationName;
  const player = snapshot?.player.status;
  const details = useMemo(
    () =>
      publicDetails
        ? {
            ...publicDetails,
            name: installationName ?? publicDetails.name,
            player: player ?? publicDetails.player,
          }
        : null,
    [publicDetails, installationName, player]
  );

  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The browser's storage knows this Couch at the next start, before it answers.
  useEffect(() => {
    if (isGiven && details) rememberConnection(origin, details);
  }, [origin, details, isGiven]);

  useIdentityCheck({
    credentials,
    currentCredentials,
    socket,
    isConnected: current && status === "connected",
    devicesVersion,
    setConnectionDetails,
    setIdentity,
  });

  const readObservation = useCallback(
    () =>
      sameCredentials(credentials, currentCredentials.current) &&
      sameCredentials(credentials, socketCredentials.current) &&
      ready.current
        ? observation.current
        : null,
    [credentials, currentCredentials]
  );

  const reconnect = useCallback(() => retryNow.current?.(), []);

  const sharingHere = useSharingHere({ ready, sharing, live });

  const isConnected = connectionStatus === "connected";
  return {
    clock: isConnected ? clock : emptyPlaybackClock,
    readObservation,
    state: snapshot,
    status: connectionStatus,
    details,
    identity: current ? identity : null,
    playerStatus: isConnected
      ? player
      : connectionStatus === "pairing-required"
        ? publicDetails?.player
        : undefined,
    pairingRequired: !credentials || (current && credentialRejected),
    reachable: answering.has(connectionStatus),
    connected: isConnected && !!credentials,
    command,
    reconnect,
    ...sharingHere,
    localLiveSourceId: current ? localLiveSourceId : null,
  };
}
