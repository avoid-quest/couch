import { Predicate } from "effect";
import { Hex } from "effect/encoding";
import { forgetCoreAnswers, thisTab } from "../api/client";
import { errorText } from "../error-text";
import { dismissPlaybackFeedback, endUndo, failed, notice } from "../toasts";
import { buildKey, loadedBuild } from "../../shared/build";
import {
  startTransition,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  aliveMessage,
  type Action,
  type ClientMessage,
  type NavigationKey,
  type PlayerMessage,
  type ServerMessage,
  type SessionState,
} from "../../shared/protocol";
import { connectAlive } from "./alive";
import type { ConnectionDetails, DeviceIdentity } from "../../shared/devices";
import { emptyPlaybackClock, type PlaybackClock } from "./playback-clock";
import { knownConnection, rememberConnection } from "./connection";
import { playsVp9 as probeVp9 } from "@avoid.quest/media/video";
import { hearLive, loseLive } from "./now-playing";
import { listen, liveToJoin, loadLive, preparePlayer, readyLive } from "./parts";
import { connectPlayer, connectSharing } from "./player-connection";
import { connectBehind } from "./behind";
import { createMessageReader, createSessionParts } from "../../shared/session-parts";
import {
  deviceId,
  loadLocalDeviceSharing,
  localDeviceSharing,
  subscribeDeviceIdentity,
} from "./device-id";
import type { DeviceSharing } from "../../shared/device-sharing";
import type { connectRemoteText } from "../remote-text";
import { couchApp } from "./native-context";
import { coreNow, setCoreTime } from "../core-clock";
import { isAndroid, isTvPresentation } from "./presentation";
import type { createLiveSession } from "./live";
import { replyDeadline } from "./reply-deadline";
import { createRetry } from "./retry";
import { Unanswered } from "./what-failed";
import { reloadAppShell } from "../register-sw";
import {
  heldOutOf,
  type LiveSelection,
  type LiveVideoFrameRate,
  type LiveVideoQuality,
} from "../../shared/live-input";

export type ClientPlayerState = Omit<SessionState["player"], "position" | "duration">;
export type ClientSessionState = Omit<SessionState, "player"> & { player: ClientPlayerState };

export type Credentials = { origin: string; token: string; installationId?: string };
export type ConnectionStatus =
  | "connecting"
  | "syncing"
  | "connected"
  | "reconnecting"
  | "server-unavailable"
  | "pairing-required"
  | "connection-rejected"
  | "build-mismatch";
type LiveSession = ReturnType<typeof createLiveSession>;
/** What Core says of an Up next that a command emptied. */
type Removal = SessionState["queueRemoval"];
type Pending = {
  resolve: (removal: Removal) => void;
  reject: (error: Error) => void;
  timer?: ReturnType<typeof setTimeout>;
};
const sameCredentials = (a: Credentials | null, b: Credentials | null) =>
  a?.origin === b?.origin && a?.token === b?.token && a?.installationId === b?.installationId;

// Versions trigger query invalidation without re-rendering SessionGate; positionAt lives on clock.
const ignoredSessionFields = new Set(["versions", "positionAt"]);

function sameRecord(
  a: Record<string, unknown>,
  b: Record<string, unknown>,
  skip?: ReadonlySet<string>,
): boolean {
  let aCount = 0;
  for (const key in a) {
    if (!Object.hasOwn(a, key) || skip?.has(key)) continue;
    aCount++;
    if (!Object.hasOwn(b, key) || !sameValue(a[key], b[key])) return false;
  }
  let bCount = 0;
  for (const key in b) {
    if (!Object.hasOwn(b, key) || skip?.has(key)) continue;
    bCount++;
  }
  return aCount === bCount;
}

function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!sameValue(a[i], b[i])) return false;
    return true;
  }
  if (Predicate.isObject(a) && Predicate.isObject(b)) return sameRecord(a, b);
  return false;
}

function sameSessionState(previous: ClientSessionState | null, next: ClientSessionState): boolean {
  if (!previous) return false;
  return (
    Predicate.isObject(previous) &&
    Predicate.isObject(next) &&
    sameRecord(previous, next, ignoredSessionFields)
  );
}

const sameClock = (a: PlaybackClock, b: PlaybackClock) =>
  a.playbackId === b.playbackId &&
  a.position === b.position &&
  a.duration === b.duration &&
  a.at === b.at &&
  a.rate === b.rate;

/** Play here is likely: its Play goes to this Device, or it shares its screen or speakers. */
const mayPlayHere = (state: SessionState) => {
  const { audio, video } = localDeviceSharing();
  return state.playsOn?.deviceId === deviceId() || audio || video;
};
// Chromium plays YouTube's VP9; other engines get H.264.
const playsVp9 = () => {
  const video = document.createElement("video");
  return probeVp9((type) => video.canPlayType(type));
};

// getRandomValues works in any context, secure or not.
export function createId() {
  return Hex.encode(crypto.getRandomValues(new Uint8Array(16)));
}

export function useSession(
  credentials: Credentials | null,
  onNavigation?: (key: NavigationKey) => void,
  onVersions?: (versions: SessionState["versions"]) => void,
) {
  const navigate = useEffectEvent((key: NavigationKey) => onNavigation?.(key));
  const reportVersions = useEffectEvent((versions: SessionState["versions"]) =>
    onVersions?.(versions),
  );
  const [connectionDetails, setConnectionDetails] = useState(knownConnection);
  const [owner, setOwner] = useState(credentials);
  const currentCredentials = useRef(credentials);
  currentCredentials.current = credentials;
  const [identity, setIdentity] = useState<DeviceIdentity | null>(null);
  const [credentialRejected, setCredentialRejected] = useState(false);
  const [state, setState] = useState<ClientSessionState | null>(null);
  const [devicesVersion, setDevicesVersion] = useState<number | undefined>(undefined);
  const observation = useRef<SessionState | null>(null);
  const [clock, setClock] = useState<PlaybackClock>(emptyPlaybackClock);
  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  const socket = useRef<WebSocket | null>(null);
  const socketCredentials = useRef<Credentials | null>(null);
  const ready = useRef(false);
  const pending = useRef(new Map<string, Pending>());
  // Only the effect that connects can try again.
  const retryNow = useRef<() => void>(undefined);
  const live = useRef<LiveSession | null>(null);
  const sharing = useRef<ReturnType<typeof connectSharing> | null>(null);
  const [localLiveSourceId, setLocalLiveSourceId] = useState<string | null>(null);

  const command = useCallback(
    (action: Action, targetDeviceId?: string) => {
      const connection = socket.current;
      if (
        !sameCredentials(credentials, currentCredentials.current) ||
        !sameCredentials(credentials, socketCredentials.current) ||
        !ready.current ||
        connection?.readyState !== WebSocket.OPEN
      ) {
        return Promise.reject(new Error("Couch isn't connected. Try again when it's back."));
      }
      return new Promise<Removal>((resolve, reject) => {
        const requestId = createId();
        const deadline = replyDeadline(action);
        const timer =
          deadline === undefined
            ? undefined
            : setTimeout(() => {
                pending.current.delete(requestId);
                reject(new Unanswered("Couch didn't answer. Look before you try again."));
              }, deadline);
        pending.current.set(requestId, { resolve, reject, timer });
        const message: ClientMessage = {
          type: "command",
          requestId,
          action,
          ...(targetDeviceId ? { targetDeviceId } : {}),
        };
        try {
          connection.send(JSON.stringify(message));
        } catch (error) {
          clearTimeout(timer);
          pending.current.delete(requestId);
          reject(error);
        }
      });
    },
    [credentials?.origin, credentials?.token, credentials?.installationId],
  );

  useEffect(() => {
    setState(null);
    setDevicesVersion(undefined);
    observation.current = null;
    setClock(emptyPlaybackClock);
    // Rechecking the same connection does not discard its browsing cache.
    // Replacement credentials must not expose the old identity while effects run.
    if (!sameCredentials(owner, credentials)) setIdentity(null);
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
    // The socket's URL carries the sharing it opened with; only a later change is sent.
    let advertised: DeviceSharing | undefined;
    const advertiseSharing = () => {
      const connection = socket.current,
        sharing = localDeviceSharing();
      if (
        connection?.readyState === WebSocket.OPEN &&
        sameCredentials(credentials, socketCredentials.current) &&
        (sharing.audio !== advertised?.audio || sharing.video !== advertised?.video)
      ) {
        advertised = sharing;
        connection.send(
          JSON.stringify({
            type: "command",
            requestId: createId(),
            action: { type: "sharing", sharing },
          } satisfies ClientMessage),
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
              : rendererStatus,
        )
        .catch(() => {});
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

    const rejectPending = () => {
      for (const request of pending.current.values()) {
        clearTimeout(request.timer);
        request.reject(new Unanswered("The connection was lost."));
      }
      pending.current.clear();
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
      rejectPending();
      void connect();
    };
    const connect = async () => {
      if (disposed) return;
      retry.clear();
      // The page may have moved to another network, farther from Core.
      forgetCoreAnswers();
      if (authenticate) setStatus(retry.isFirst ? "connecting" : "reconnecting");
      // A remembered pairing belongs to this origin. Advertised aliases are
      // address guidance, not permission to send a credential elsewhere.
      const origin = credentials?.origin ?? location.origin;
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(4_000)]);
        const response = await fetch(`${origin}/api/connection`, { signal, redirect: "error" });
        if (!response.ok) throw new Error("Server unavailable");
        const next = (await response.json()) as ConnectionDetails;
        if (disposed) return;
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
          const { token } = credentials;
          // A paired read: a refused pairing pairs again, and a rejected Device says so.
          const read = async (path: string) => {
            const response = await fetch(`${origin}${path}`, {
              headers: { Authorization: `Bearer ${token}` },
              signal,
            });
            // The other read may have found the pairing refused already.
            if (disposed || !authenticate) return;
            if (response.status === 401) {
              pairingRequired();
              return;
            }
            if (response.status === 403) {
              setStatus("connection-rejected");
              return;
            }
            if (!response.ok) throw new Error("Server unavailable");
            return response.json();
          };
          const asset = buildKey(loadedBuild);
          // Together: each round trip to Core holds back everything a phone waits for.
          const identified = read("/api/devices/me");
          // Another build reloads the app, whatever became of this one.
          identified.catch(() => {});
          const build = asset ? await read("/api/build") : null;
          if (build === undefined || disposed) return;
          if (asset) {
            const current = buildKey(build);
            if (current !== asset) {
              setStatus("build-mismatch");
              try {
                const key = `couch.asset-refresh:${origin}`;
                if (current && sessionStorage.getItem(key) !== current) {
                  sessionStorage.setItem(key, current);
                  await reloadAppShell();
                }
              } catch {
                /* Keep the refresh prompt when browser storage is unavailable. */
              }
              return;
            }
            try {
              sessionStorage.removeItem(`couch.asset-refresh:${origin}`);
            } catch {
              /* Storage is optional after the build matches. */
            }
          }
          const caller = await identified;
          if (caller === undefined || disposed) return;
          setIdentity(caller);
          setCredentialRejected(false);
        }
      } catch {
        if (!disposed) {
          setStatus("server-unavailable");
          retryLater();
        }
        return;
      }
      if (!authenticate || !credentials) {
        setStatus("pairing-required");
        retry.worked();
        retry.later(5_000);
        return;
      }
      await loadLocalDeviceSharing().catch(() => {});
      if (disposed) return;
      const url = new URL("/api/ws", origin);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      url.searchParams.set("token", credentials.token);
      url.searchParams.set("device", deviceId());
      advertised = localDeviceSharing();
      for (const capability of ["audio", "video"] as const)
        if (advertised[capability]) url.searchParams.set(capability, "1");
      url.searchParams.set("tab", thisTab);
      url.searchParams.set("edits", "1");
      if (playsVp9()) url.searchParams.set("vp9", "1");
      if (couchApp?.update) url.searchParams.set("updates", "1");
      if (isTvPresentation()) url.searchParams.set("tv", "1");
      const asset = buildKey(loadedBuild);
      if (asset) url.searchParams.set("build", asset);
      const connection = new WebSocket(url);
      const read = createMessageReader();
      const parts = createSessionParts();
      let baseline = false;
      // Core sends them as the socket opens, before anything else (hub.ts).
      let iceServers: RTCIceServer[] = [];
      socket.current = connection;
      socketCredentials.current = credentials;
      const isCurrent = () =>
        !disposed &&
        socket.current === connection &&
        sameCredentials(credentials, currentCredentials.current);
      // Retire the socket now, not only on effect cleanup or replacement.
      // Captured callbacks from a closed/revoked connection must stay stale.
      const lose = () => {
        socket.current = null;
        socketCredentials.current = null;
        clearTimeout(handshake);
        stopPlayback();
        ready.current = false;
        observation.current = null;
        setClock(emptyPlaybackClock);
        rejectPending();
      };
      handshake = setTimeout(() => connection.close(), 8_000);

      connection.onopen = () => {
        if (!isCurrent()) return;
        setStatus("syncing");
        advertiseSharing();
        if (isTvPresentation())
          void import("../remote-text")
            .then(({ connectRemoteText }) => {
              if (!isCurrent() || connection.readyState !== WebSocket.OPEN) return;
              textInput = connectRemoteText((field) => {
                if (isCurrent() && connection.readyState === WebSocket.OPEN)
                  connection.send(JSON.stringify({ type: "textFocus", field }));
              });
            })
            .catch(() => {});
        stopBehind = connectBehind((message) => {
          if (connection.readyState === WebSocket.OPEN) connection.send(JSON.stringify(message));
        });
        const uploadUrl = (sourceId: string, key: string, uploadId?: string) => {
          const upload = new URL("/api/live/upload", origin);
          upload.protocol = upload.protocol === "https:" ? "wss:" : "ws:";
          upload.searchParams.set("sourceId", sourceId);
          upload.searchParams.set("token", credentials.token);
          upload.searchParams.set("key", key);
          if (uploadId) upload.searchParams.set("uploadId", uploadId);
          return upload.href;
        };
        // Loads live sharing for this connection at its first use.
        const openLive = async () => {
          const { createLiveSession } = await loadLive();
          if (!isCurrent()) throw new Error("The connection was lost. Try again.");
          return (live.current ??= createLiveSession({
            iceServers,
            send: (message) => {
              if (isCurrent() && connection.readyState === WebSocket.OPEN)
                connection.send(JSON.stringify(message));
            },
            command: async (action) => void (await command(action)),
            upload: (sourceId, key) => new WebSocket(uploadUrl(sourceId, key)),
            uploadUrl,
            failed: (error) => {
              if (!isCurrent()) return;
              // "Some devices can't get this. Share it again.": what happened, then what to do. A cause alone ended it.
              const said = errorText(error);
              const [, what, then] = /^(.+?)\.\s+(.+)$/s.exec(said) ?? [];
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
        sharing.current = connectSharing({ live: () => live.current, openLive });
        player = connectPlayer({
          report: (state) => {
            rendererStatus = state.status;
            reportPlayback();
            if (connection.readyState === WebSocket.OPEN)
              connection.send(JSON.stringify({ type: "player", state } satisfies PlayerMessage));
          },
          live: () => live.current,
          openLive,
        });
      };
      connection.onmessage = (event: MessageEvent<string>) => {
        if (!isCurrent()) return;
        alive?.heard();
        let message: ServerMessage;
        try {
          message = read(event.data);
        } catch {
          connection.close(4002, "Invalid response");
          return;
        }
        const whole = parts(message);
        if (whole) {
          // A result can precede its snapshot: retain confirmation for the destination it names.
          const previous = observation.current;
          // The first idle Queue creates a playback without replacing an item or destination.
          if (
            previous &&
            (previous.controlling !== whole.controlling ||
              (previous.playback !== null && previous.playback !== whole.playback) ||
              previous.currentEntryId !== whole.currentEntryId)
          )
            dismissPlaybackFeedback(whole.controlling);
          endUndo(whole);
          // This notice precedes the snapshot that closes the receiver. React may batch the two states.
          const activity = whole.activity;
          if (
            activity &&
            activity.id !== previous?.activity?.id &&
            ((activity.kind === "sharing-stopped" && activity.actor.deviceId !== deviceId()) ||
              (activity.target === deviceId() &&
                (activity.kind === "listener-removed" || activity.kind === "list-short")))
          )
            notice(activity.text);
          baseline = true;
          clearTimeout(handshake);
          retry.worked();
          ready.current = true;
          observation.current = whole;
          live.current?.observe(whole.liveSources ?? []);
          liveToJoin(
            !!whole.liveSources?.some(
              (source) =>
                source.intent === "live" && source.audio && heldOutOf(source) !== deviceId(),
            ),
          );
          if (mayPlayHere(whole)) preparePlayer();
          syncedStatus =
            whole.playbacks?.find((playback) =>
              playback.outputs.some((output) => output.deviceId === deviceId() && output.sound),
            )?.status ?? "idle";
          reportPlayback();
          reportVersions(whole.versions);
          const { position, duration, ...player } = whole.player;
          const nextState: ClientSessionState = { ...whole, player };
          const nextClock: PlaybackClock = {
            playbackId: player.playbackId,
            position,
            duration,
            at: whole.positionAt ?? coreNow(),
            rate: player.status === "playing" && !player.buffering ? (player.speed ?? 1) : 0,
          };
          // Drawn in one piece, a state holds up the load that follows it, and then the browser's request for the media.
          startTransition(() => {
            setDevicesVersion(whole.versions?.devices);
            setState((previous) => (sameSessionState(previous, nextState) ? previous : nextState));
            // The state's position is Core's anchor: where it was at positionAt, moving at its speed while it plays.
            setClock((previous) => (sameClock(previous, nextClock) ? previous : nextClock));
            setStatus("connected");
          });
          // The connection stays: the network may come back to it, and what plays goes on from what is loaded.
          alive ??= connectAlive({
            ask: () => connection.send(aliveMessage),
            silent: () => {
              loseLive();
              setStatus("reconnecting");
              retry.silent(() => {
                lose();
                // On a dead network its own end may never come, and nobody waits for it.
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
        } else if (message.type === "clock") {
          if (
            !(message.playbackId === null || typeof message.playbackId === "string") ||
            typeof message.position !== "number" ||
            !Number.isFinite(message.position) ||
            !(
              message.duration === null ||
              (typeof message.duration === "number" && Number.isFinite(message.duration))
            ) ||
            !Number.isFinite(message.at) ||
            !Number.isFinite(message.rate)
          ) {
            connection.close(4002, "Invalid response");
            return;
          }
          if (!baseline) return;
          const previous = observation.current;
          if (previous?.player.playbackId !== message.playbackId) return;
          observation.current = {
            ...previous,
            player: { ...previous.player, position: message.position, duration: message.duration },
          };
          const nextClock: PlaybackClock = {
            playbackId: message.playbackId,
            position: message.position,
            duration: message.duration,
            at: message.at,
            rate: message.rate,
          };
          setClock((previous) => (sameClock(previous, nextClock) ? previous : nextClock));
        } else if (message.type === "time") {
          if (typeof message.now !== "number" || !Number.isFinite(message.now)) {
            connection.close(4002, "Invalid response");
            return;
          }
          setCoreTime(message.now);
        } else if (message.type === "updates" && couchApp?.update) {
          const reply = (value: object) => {
            if (isCurrent() && connection.readyState === WebSocket.OPEN)
              connection.send(
                JSON.stringify({ type: "updates", requestId: message.requestId, ...value }),
              );
          };
          void couchApp.update(message.action).then(
            (state) => reply({ state }),
            (error: Error) => reply({ error: error.message }),
          );
        } else if (message.type === "player") {
          player?.play(message.command);
        } else if (message.type === "liveIceServers") {
          iceServers = message.iceServers;
          live.current?.receive(message);
        } else if (message.type === "livePeers" || message.type === "liveSignal") {
          player?.receive(message);
        } else if (message.type === "sendspin") {
          hearsLive = isAndroid() && message.listen && !!message.live;
          hearLive(hearsLive);
          listen(
            message.listen,
            message.watch,
            credentials,
            observation.current?.devices?.find((device) => device.id === deviceId())?.name ??
              "Couch",
            message.live,
            syncedStatus === "playing",
            message.tone,
          );
        } else if (message.type === "text") {
          void (textInput?.receive(message) ?? Promise.resolve(false)).then((ok) => {
            if (isCurrent() && connection.readyState === WebSocket.OPEN)
              connection.send(
                JSON.stringify({ type: "textResult", requestId: message.requestId, ok }),
              );
          });
        } else if (message.type === "navigation") {
          navigate(message.key);
        } else if (message.type === "result") {
          const request = pending.current.get(message.requestId);
          if (!request) return;
          clearTimeout(request.timer);
          pending.current.delete(message.requestId);
          if (message.ok) request.resolve(message.removal);
          else request.reject(new Error(message.error || "Couch couldn't do that."));
        }
      };
      connection.onerror = () => connection.close();
      connection.onclose = (event) => {
        if (!isCurrent()) return;
        lose();
        if (event.code === 4001) {
          pairingRequired();
          return;
        }
        loseLive();
        setStatus("reconnecting");
        retryLater();
      };
    };

    const wake = (event: Event) => {
      // Only advance a queued disconnected retry. Closing a healthy socket also
      // cancels its Controller's Bluetooth operation and pending commands.
      if (
        disposed ||
        !authenticate ||
        !credentials ||
        !sameCredentials(credentials, currentCredentials.current) ||
        document.visibilityState !== "visible"
      )
        return;
      if (event.type === "pageshow" && !(event as PageTransitionEvent).persisted) return;
      retry.waiting();
    };
    document.addEventListener("visibilitychange", wake);
    document.addEventListener("visibilitychange", readyLive);
    window.addEventListener("pageshow", wake);
    window.addEventListener("online", wake);
    retryNow.current = retry.now;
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
      rejectPending();
      stopPlayback();
      hearLive(false);
      socket.current?.close();
      socket.current = null;
      socketCredentials.current = null;
    };
  }, [credentials?.origin, credentials?.token, credentials?.installationId]);

  const current = sameCredentials(owner, credentials);
  const snapshot = current ? state : null;
  const connectionStatus: ConnectionStatus = current
    ? status
    : credentials
      ? "connecting"
      : "pairing-required";
  const origin = credentials?.origin ?? location.origin;
  const publicDetails = connectionDetails?.origin === origin ? connectionDetails.details : null;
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
    [publicDetails, installationName, player],
  );

  useEffect(() => {
    if (credentials && details) rememberConnection(origin, details);
  }, [origin, details, !!credentials]);

  useEffect(() => {
    // A new origin/installation must pass public discovery before sending its
    // credential, even in the render between replacement and effect cleanup.
    if (!current || status !== "connected" || !credentials) return;
    const controller = new AbortController();
    void (async () => {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(4_000)]);
      const discovery = await fetch(`${credentials.origin}/api/connection`, {
        signal,
        redirect: "error",
      });
      if (!discovery.ok) return;
      const next = (await discovery.json()) as ConnectionDetails;
      if (controller.signal.aborted || !sameCredentials(credentials, currentCredentials.current))
        return;
      setConnectionDetails({ origin: credentials.origin, details: next });
      if (credentials.installationId && next.installationId !== credentials.installationId) {
        socket.current?.close(4001, "Pair again");
        return;
      }
      const response = await fetch(`${credentials.origin}/api/devices/me`, {
        headers: { Authorization: `Bearer ${credentials.token}` },
        signal,
      });
      if (controller.signal.aborted) return;
      if (response.status === 401) {
        socket.current?.close(4001, "Pair again");
        return;
      }
      if (!response.ok) return;
      const caller = (await response.json()) as DeviceIdentity;
      if (!controller.signal.aborted && sameCredentials(credentials, currentCredentials.current))
        setIdentity(caller);
    })().catch(() => {});
    return () => controller.abort();
  }, [
    credentials?.origin,
    credentials?.token,
    credentials?.installationId,
    current,
    status,
    devicesVersion,
  ]);

  // Command/Undo readers see observations synchronously, before React commits a tick.
  const readObservation = useCallback(
    () =>
      sameCredentials(credentials, currentCredentials.current) &&
      sameCredentials(credentials, socketCredentials.current) &&
      ready.current
        ? observation.current
        : null,
    [credentials?.origin, credentials?.token, credentials?.installationId],
  );

  /** Tries now instead of later. What the page shows stays: it only waits for the same connection. */
  const reconnect = useCallback(() => retryNow.current?.(), []);

  const startLive = useCallback(async (selection: LiveSelection) => {
    if (!ready.current || !sharing.current)
      throw new Error("Couch isn't connected. Try again when it's back.");
    return sharing.current.start(selection);
  }, []);
  const liveAudioInputs = useCallback(async (native = false) => {
    if (!ready.current || !sharing.current)
      throw new Error("Couch isn't connected. Try again when it's back.");
    return sharing.current.audioInputs(native);
  }, []);
  const endLive = useCallback(() => sharing.current?.end() ?? Promise.resolve(), []);
  // What this device shares, and what changes while it does (sections/share).
  const liveSharing = useMemo(
    () => ({
      current: () => live.current?.sharing() ?? null,
      setQuality: (quality: LiveVideoQuality) =>
        live.current?.setQuality(quality) ?? Promise.resolve(),
      setFrameRate: (frameRate: LiveVideoFrameRate) =>
        live.current?.setFrameRate(frameRate) ?? Promise.resolve(),
      setMuted: (muted: boolean) => live.current?.setMuted(muted),
      setCaptureInput: (action: Parameters<LiveSession["setCaptureInput"]>[0]) =>
        live.current?.setCaptureInput(action) ?? Promise.resolve(),
      routes: () => live.current?.routes() ?? Promise.resolve({}),
    }),
    [],
  );

  return {
    clock: current && connectionStatus === "connected" ? clock : emptyPlaybackClock,
    readObservation,
    state: snapshot,
    status: connectionStatus,
    details,
    identity: current ? identity : null,
    playerStatus:
      connectionStatus === "connected"
        ? snapshot?.player.status
        : connectionStatus === "pairing-required"
          ? publicDetails?.player
          : undefined,
    pairingRequired: !credentials || (current && credentialRejected),
    reachable:
      connectionStatus === "connected" ||
      connectionStatus === "pairing-required" ||
      connectionStatus === "connection-rejected",
    connected: connectionStatus === "connected" && !!credentials,
    command,
    reconnect,
    startLive,
    endLive,
    liveAudioInputs,
    liveSharing,
    localLiveSourceId: current ? localLiveSourceId : null,
  };
}
