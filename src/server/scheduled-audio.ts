import { createPublicMediaProxy } from "./public-media-proxy";
import { stripCrossOriginHeaders } from "./public-network";
import type { IncomingMessage } from "node:http";
import { spawn, type ChildProcess } from "node:child_process";
import type { Readable } from "node:stream";
import type { RawData, WebSocket } from "ws";
import {
  AudioCodec,
  Identity,
  PlaybackStateType,
  PlayerCommand,
  SENTINEL_RESOLVED,
  serverNowUs,
  SendspinSession,
  type SendspinSessionHooks,
} from "@sonn-audio/node-sendspin";
import type { AudioSelection, PlaybackCommand, PlayerState } from "../shared/protocol";
import { loopbackPeer } from "./lan-listener";
import { ffmpegErrorLog, logCrash, logPlaybackError, safePlaybackError } from "./playback-log";
import { useHelper } from "./helpers";
import { audioInput, pictureStartOf } from "./source-preparation";
import { opusDuration, oggPackets } from "./audio-packets";
import { createScheduledCapture, opusBitrate, toStereo, type Ffmpeg } from "./scheduled-capture";
import { createLiveLead, ownPlaceMs } from "./live-lead";
import { sendspinGroup } from "./sendspin-group";
import type { CaptureAudioPacket } from "./capture-audio";
import { compressorFilter } from "../shared/compressor";
import { liveTitle, type LiveSource } from "../shared/live-input";
import { sendspinVolume } from "../shared/volume";

// Synced sound (#644 Delivery). Every Device plays sound over Sendspin with the official JS player;
// Core runs the server. One FFmpeg per Playback decodes the source once and encodes it once per
// wire format, and fan-out writes the same chunks with the same timestamps to every speaker. Each
// player applies its own level and delay. Muted pictures follow the same clock (ticket 11).
// live: the clock is the source's own timestamps, so a picture that joins the stream anywhere
// lines up with the sound (the RaiPlay stall of #643).
export type SyncedLoad = Extract<PlaybackCommand, { type: "load" }> & {
  headers?: Record<string, string>;
  live?: boolean;
  captureIntent?: "relaxed" | "live";
  publicNetwork?: boolean;
  hasAudio?: boolean;
  duration?: number;
  audioSelection?: AudioSelection;
  credentialOrigin?: string;
  // It plays on one Device already, which was at startPosition at this time (ms): the group joins it at the same place.
  // A station has no place. It sends whoever connects the same sound to begin with: this is when that Device would begin
  // with it, had it connected as this load was sent.
  since?: number;
};
/** What a group is sent. next: what comes after its item, to have ready. Without a load: that comes no more. */
export type GroupCommand =
  | SyncedLoad
  | Exclude<PlaybackCommand, { type: "load" | "next" }>
  | { type: "next"; load?: SyncedLoad };
export type Member = { deviceId: string; level: number };
// A speaker's level plays as it does on a lone Device: the player's own curve gets the number for that gain.
const volumeCommand = (level: number) => ({
  player: { command: PlayerCommand.VOLUME, volume: sendspinVolume(level) },
});
// Every run encodes both wires, so a speaker that joins never restarts everyone's sound for its format.
const wires = ["opus", "pcm"] as const;
type Wire = (typeof wires)[number];
// offset and duration are microseconds of audio from where this FFmpeg started.
type Chunk = { offset: number; duration: number; data: Buffer };
type SentChunk = { at: number; end: number; data: Buffer };
// start: the position of the first sample, which a live run learns from FFmpeg (the source's timestamp).
// sent: released chunks that have not played yet, at their play times, so a speaker that joins late gets them too.
// cursors: each speaker's startup deadline and last transmitted chunk; skipped warmup is never buffered.
type Run = {
  child?: ChildProcess;
  dispose?: () => void;
  fixed?: boolean;
  // A relaxed capture's send-ahead, which only rises; Live audio keeps its own.
  captureLead?: number;
  live?: ReturnType<typeof createLiveLead>;
  // Its sound is stamped with a time still to come, so it plays before its input side is measured.
  senderTimed?: boolean;
  timelineOnly?: boolean;
  // An endless URL stream (Twitch, Live TV; not Live audio, which captures) keeps the source's time:
  // a gap is silence on every speaker while the clock and its pictures run on, and audio that
  // arrives after its time is dropped instead of moving everyone's timeline.
  sourceTimed?: boolean;
  start: number;
  anchored: boolean;
  speed: number;
  queues: Record<Wire, Chunk[]>;
  sent: Record<Wire, SentChunk[]>;
  // A captured source: how long after its capture the latest listener on a wire, if any, plays a sound.
  playsUs?: Partial<Record<Wire, number>>;
  cursors: Map<SendspinSession, { start: number; since: number; sent?: SentChunk }>;
  pipes: Partial<Record<Wire, Readable>>;
  base?: number;
  // When its first sample would be due beside the Device that plays it already; and when the group is first heard.
  joins?: number;
  catchUpUntil?: number;
  // When it starts even if its source isn't ahead, or a speaker isn't there yet.
  waitsUntil?: number;
  opens?: number;
  // A buffered source can resume after a gap. Earlier sound keeps its original play times.
  clock?: { at: number; offset: number }[];
  released: number;
  decodedEnd?: number;
  // From when on its speakers have the sound of what comes next, once they do; false once that was taken back. That
  // one's: what it lent them, by the number of chunks, and when its first sample plays.
  followed?: number | false;
  lent?: Record<Wire, number> & { base: number };
  exit?: number | null;
  timer: ReturnType<typeof setInterval>;
};

// How long after Core has the first of it relaxed sound is heard at the latest: a source that only arrives in real time
// then has a second in hand for a busy moment. Live has none.
const reserveUs = 1_000_000;
// With this much of a file decoded, a group starts at what its speakers need instead. FFmpeg gives nearly two seconds at
// once from any source, those it read to know what it is.
const aheadToStartUs = 2_000_000;
// What comes next has its turn this long before its first sample, which its speakers have by then: a page throws away the
// picture it has ready once the last one ends, up to 66 ms before that, and over Wi-Fi the load can take 200 ms to it.
const turnUs = 400_000;
// What a speaker that hasn't declared its need counts with: the SDK's own buffer.
const undeclaredMs = 250;
// Chunks go out this far ahead of their play time, within each player's buffer_capacity: Sendspin prefers
// filling buffered streams near capacity, and sendspin-js sizes it for 30 s. Players schedule what they
// hold, so a page whose timers stall or a radio that dozes (a locked Android phone) keeps playing.
const sendUs = 30_000_000;
// A speaker that starts gets this much beyond its own lead, then fillRate seconds more each second until it's sendUs
// ahead. All of it at once fills a weak Wi-Fi: a seek and the clock sync wait behind it on the same connection. With
// 50 speakers and little processor, 4 made their clocks worse than no pace at all, 1 and 2 didn't.
const startUs = 3_000_000;
// Its first round gets only this much, so that no speaker's first packet waits behind seconds of the others'.
const firstUs = 500_000;
const fillRate = 2;
const aheadUs = 8_000_000; // Decoded audio that may wait in Core before FFmpeg is held back.
const pcmBytes = 19_200; // 100 ms of 48 kHz 16-bit stereo.
const emptyMetadata = {
  title: null,
  artist: null,
  album_artist: null,
  album: null,
  artwork_url: null,
  year: null,
  track: null,
  progress: null,
};
// A speaker whose socket holds more than this unsent has stopped reading (a frozen tab, a dozing radio).
// It gets nothing more until it drains; what it missed expires from sent, so it resumes at audio that can still play.
const backlogBytes = 64 * 1024;
// One held-back check is ordinary back-pressure; a speaker that took no new sound in most of the last
// five seconds while some waited for it (its socket backed up, or its declared capacity full) is stalled.
const stallSeconds = 5;
// A Sendspin client starts a burst of clock-sync requests at least every 10 s (messaging.md "Clock
// Synchronization"). One that sent Core nothing for longer is frozen (a paused or suspended tab),
// even while its browser still drains its socket; such a second counts toward stalled too.
const quietUs = 10_000_000;
// Takes back what a player has from this time on (Sendspin stream/clear with from_timestamp). The SDK has no call for it
// yet, and its own clear would take the sound before that, too.
const clearFrom = (session: SendspinSession, fromUs: number) =>
  (session as unknown as { sendJson(message: object): void }).sendJson({
    type: "stream/clear",
    payload: {
      server_transmitted: serverNowUs(),
      roles: ["player"],
      from_timestamp: Math.floor(fromUs),
    },
  });
// A player with an output delay plays that much ahead of the stamps.
const ownDelayUs = (session: SendspinSession) =>
  (session.getPlayerTiming().staticDelayMs ?? 0) * 1000;
const wireFormat = (wire: Wire) => ({
  codec: wire === "opus" ? AudioCodec.OPUS : AudioCodec.PCM,
  sampleRate: 48_000,
  channels: 2,
  bitDepth: 16,
});
const wireIn = (format: ReturnType<SendspinSession["getPlayerPreferredFormat"]>) => {
  if (format?.sampleRate !== 48_000 || format.channels !== 2) return;
  if (format.codec === AudioCodec.OPUS) return "opus";
  if (format.codec === AudioCodec.PCM && format.bitDepth === 16) return "pcm";
};
// The wires a player offers, preferred first. Outputs prefer Opus (#644 Fan-out), Live listeners on Automatic PCM
// where Core is near (sendspin.ts). Firefox's player offers only FLAC and PCM, so PCM is the second wire.
const offered = (session: SendspinSession) =>
  session.getPlayerSupportedFormats().flatMap(
    (format): Wire | Wire[] =>
      wireIn({
        codec: format.codec as AudioCodec,
        sampleRate: format.sample_rate,
        channels: format.channels,
        bitDepth: format.bit_depth,
      }) ?? [],
  );
// What a session is sent: what its stream says. Nothing while that's a format Core doesn't send.
const wireOf = (session: SendspinSession) => wireIn(session.getStreamFormat());
// PCM listeners one Live source serves before those who also take Opus get it. PCM takes about four times
// Opus's bandwidth: with fifty listeners, ten on PCM delayed nobody, twenty made every Opus listener later.
const pcmCrowd = 10;
// Public media reaches this decoder only through Core's signed loopback relay, which checks every
// upstream request itself; its playlists are read directly, as FFmpeg's proxy allows.
const coreRelay = (url: string) => {
  const parsed = URL.parse(url);
  return (
    parsed?.protocol === "http:" &&
    ["127.0.0.1", "[::1]"].includes(parsed.hostname) &&
    parsed.pathname.startsWith("/api/relay/")
  );
};
// An endless stream's samples follow its timestamps: a forward jump of up to three minutes from
// the previous frame (the longest Twitch ad break, whose audio FFmpeg's HLS reader drops) becomes
// that much silence. Any other jump (an encoder restart, a misread wraparound) continues the samples.
const sourceTime =
  "asetpts=if(isnan(PREV_INPTS)\\,0\\,PREV_OUTPTS+if(between(PTS-PREV_INPTS-NB_SAMPLES/SR/TB\\,0\\,180/TB)\\,PTS-PREV_INPTS\\,NB_SAMPLES/SR/TB))";
const tempo = (speed: number) =>
  speed < 0.5
    ? `atempo=0.5,atempo=${speed / 0.5}`
    : speed > 2
      ? `atempo=2,atempo=${speed / 2}`
      : `atempo=${speed}`;

export function createScheduledAudio(options: {
  serverId?: string;
  privateKey?: string;
  name: string;
  admit: (clientId: string, loopback: boolean) => boolean;
  changed: () => void;
  ffmpeg?: Ffmpeg;
  childStarted?: (child: ChildProcess) => void;
  sourceFailed?: (id: string, error: string) => void;
  logError?: (id: string, source: string | undefined, message: string) => void;
  savedDelay?: (clientId: string) => number | undefined;
  saveDelay?: (clientId: string, delay: number) => void;
}) {
  const security = {
    identity: options.privateKey
      ? Identity.fromPrivateB64u(options.privateKey)
      : Identity.generate(),
    pskProvider: () => SENTINEL_RESOLVED,
  };
  const sockets = new Set<WebSocket>();
  const socketOf = new Map<SendspinSession, WebSocket>();
  const receiverErrors = new Map<string, { group: string; error: string }>();
  // Each speaker's sends: whether this second held sound back and sent some, or found it quiet,
  // and whether each of the last few seconds held back without sending any or was quiet.
  const backlogs = new Map<
    string,
    { second: number; held: boolean; sent: boolean; quiet: boolean; seconds: boolean[] }
  >();
  // When Core last received anything on each speaker's socket.
  const heard = new WeakMap<WebSocket, number>();
  const stalled = (clientId: string) =>
    (backlogs.get(clientId)?.seconds.filter(Boolean).length ?? 0) > stallSeconds / 2;
  const took = (
    clientId: string,
    check: { held: boolean; sent: boolean; quiet: boolean },
    nowUs: number,
  ) => {
    const second = Math.floor(nowUs / 1e6),
      backlog = backlogs.get(clientId) ?? {
        second,
        held: false,
        sent: false,
        quiet: false,
        seconds: [],
      };
    backlogs.set(clientId, backlog);
    if (second !== backlog.second) {
      const before = stalled(clientId);
      const stalling = (backlog.held && !backlog.sent) || backlog.quiet;
      backlog.seconds = [...backlog.seconds, stalling].slice(-stallSeconds);
      backlog.second = second;
      backlog.held = backlog.sent = backlog.quiet = false;
      if (stalled(clientId) !== before) options.changed();
    }
    backlog.held ||= check.held;
    backlog.sent ||= check.sent;
    backlog.quiet ||= check.quiet;
  };
  const forgetBacklog = (clientId: string) => {
    const before = stalled(clientId);
    backlogs.delete(clientId);
    if (before) options.changed();
  };
  const sources = new Map<
    string,
    {
      capture: ReturnType<typeof createScheduledCapture>;
      details?: LiveSource;
      // Who listens to it Live, in every group.
      listeners: Set<SendspinSession>;
    }
  >();
  const sessions = new Map<string, SendspinSession>();
  const identified = new Set<SendspinSession>();
  const delays = new Map<string, number>();
  const groups = new Set<{
    joined: (clientId: string) => void;
    formatChanged: (session: SendspinSession) => void;
    sourceChanged: (id: string) => void;
    started: (clientId: string) => boolean;
    close: () => void;
  }>();
  const children = new Set<ChildProcess>();
  const childStarted = (child: ChildProcess) => {
    children.add(child);
    child.once("close", () => children.delete(child));
    options.childStarted?.(child);
  };
  const select = (clientId: string) => {
    const candidates = [...identified].filter((session) => session.getClientId() === clientId);
    const next = candidates.at(-1),
      previous = sessions.get(clientId);
    if (next === previous) return false;
    // A connection that closed or was replaced listens no more.
    if (previous) for (const { listeners } of sources.values()) listeners.delete(previous);
    if (next) sessions.set(clientId, next);
    else sessions.delete(clientId);
    return true;
  };
  // Sendspin bounds output delay and min buffer to 5 s.
  const timingLimitMs = 5000;
  const validTiming = (ms: number) => Number.isInteger(ms) && ms >= 0 && ms <= timingLimitMs;
  // A failed handler retires its connection, so the device reconnects into a clean session.
  const retire = (socket: WebSocket | undefined, error: unknown) => {
    logCrash("Sendspin session", error);
    socket?.terminate();
  };
  // The SDK contains errors thrown by its hooks without reporting them.
  const contained =
    <Rest extends unknown[]>(hook: (session: SendspinSession, ...rest: Rest) => void) =>
    (session: SendspinSession, ...rest: Rest) => {
      try {
        hook(session, ...rest);
      } catch (error) {
        retire(socketOf.get(session), error);
      }
    };
  // What a listener is told: an error there ends only its connection.
  const tell = (clientId: string, action: (session: SendspinSession) => void) => {
    const session = sessions.get(clientId);
    if (session) contained(action)(session);
  };
  const hooks: SendspinSessionHooks = {
    onFormatChanged: contained((session) => {
      for (const group of groups) group.formatChanged(session);
    }),
    onIdentified: contained((session) => {
      const clientId = session.getClientId()!;
      identified.add(session);
      if (select(clientId)) {
        for (const group of groups) group.joined(clientId);
        options.changed();
      }
    }),
    onPlayerState: contained((_session, update) => {
      // The SDK exposes declarations unchanged. Reject invalid timing before it can
      // poison a shared capture timeline.
      if (
        [update.minBufferMs, update.staticDelayMs].some(
          (value) => value !== undefined && !validTiming(value),
        )
      )
        throw new Error("Invalid Sendspin player timing.");
      const clientId = _session.getClientId()!;
      if (sessions.get(clientId) !== _session) return;
      const delayChanged =
        update.staticDelayMs !== undefined && delays.get(clientId) !== update.staticDelayMs;
      if (delayChanged) {
        delays.set(clientId, update.staticDelayMs!);
        options.saveDelay?.(clientId, update.staticDelayMs!);
      }
      if (delayChanged) options.changed();
    }),
    onDisconnected: contained((session) => {
      const clientId = session.getClientId()!;
      identified.delete(session);
      if (select(clientId)) {
        for (const group of groups) group.joined(clientId);
        options.changed();
      }
    }),
  };

  // One item for a Playback's speakers. giveUp: it comes next, so it's decoded and nobody hears of it until its
  // turn. Called if it can't play. before: the run it can go on behind (see lend).
  function item(
    id: string,
    observe: (state: PlayerState) => void,
    logError?: (source: string | undefined, error: string) => void,
    giveUp?: () => void,
    before?: (aheadUs: number) => Run | undefined,
  ) {
    const groupId = sendspinGroup(id);
    let members: Member[] = [];
    let screens: string[] = [];
    // Couch caps startup hints at the same five seconds as its other timing
    // declarations. Live capture needs only its ongoing buffer.
    const playerLead = (session: SendspinSession | undefined, minimum: number) => {
      const timing = session?.getPlayerTiming();
      // The SDK stores declarations before the validation hook can reject them.
      const declared = (value?: number) => (value !== undefined && validTiming(value) ? value : 0);
      const startup =
        load?.captureIntent === "live"
          ? 0
          : declared(Math.min(timing?.requiredLeadTimeMs ?? 0, timingLimitMs));
      return (
        Math.max(minimum, declared(timing?.minBufferMs), startup) + declared(timing?.staticDelayMs)
      );
    };
    // How far ahead of its time a group's sound has to leave: what the speaker that needs the most declared (ms).
    // Screens declare nothing: with no speaker they get the whole reserve.
    const sendAhead = () => {
      if (!members.length) return reserveUs / 1000;
      return Math.max(
        ...members.map(({ deviceId }) => {
          const session = sessions.get(deviceId),
            { minBufferMs, requiredLeadTimeMs } = session?.getPlayerTiming() ?? {};
          return playerLead(session, minBufferMs || requiredLeadTimeMs ? 0 : undeclaredMs);
        }),
      );
    };
    // The same for sound of which none is decoded ahead: it waits the reserve out.
    const waitAhead = () => Math.max(reserveUs / 1000, sendAhead());
    let load: SyncedLoad | undefined;
    let input: ReturnType<typeof audioInput> | undefined;
    let run: Run | undefined;
    let generation = 0;
    let reportedAt = 0;
    const clearReceiverError = (clientId: string) => {
      if (receiverErrors.get(clientId)?.group === id) {
        receiverErrors.delete(clientId);
        options.changed();
      }
    };
    const idle = (): PlayerState => ({
      playbackId: null,
      status: "idle",
      position: 0,
      duration: null,
      volume: 100,
      seekable: false,
      error: null,
    });
    let state = idle();
    const listening = (clientId: string) => {
      const session = sessions.get(clientId);
      return session && members.some((member) => member.deviceId === clientId)
        ? session
        : undefined;
    };
    const report = () => {
      if (giveUp) return;
      reportedAt = Date.now();
      const volume = members[0]?.level ?? 100;
      observe(
        (state = {
          ...state,
          volume,
          ...(run?.base !== undefined && state.status !== "ended" ? { position: position() } : {}),
        }),
      );
      for (const screen of screens) tell(screen, (session) => session.sendMetadata(metadata()));
    };
    // Where the sound is on the Sendspin clock (Sendspin metadata progress): pictures follow it.
    // None until a live source has given its first timestamp. Sound that has its time but isn't heard yet is told as
    // far before its place as it's early, so that they start with it.
    const timeline = () => {
      if (!load || (run ? !run.anchored : load.live && !load.radio && !state.position)) return null;
      const speed = run?.speed ?? 1,
        early = run?.joins === undefined && run?.base !== undefined ? run.base - serverNowUs() : 0,
        isDue = state.status === "loading" && early > 0,
        // Ended, it still plays until what comes next has its turn: a page told to stop would drop the picture it has ready.
        isPlaying =
          state.status === "playing" || isDue || (state.status === "ended" && !!run?.followed);
      return {
        track_progress: Math.round((position() - (isDue ? (early / 1e6) * speed : 0)) * 1000),
        track_duration: Math.round((state.duration ?? 0) * 1000),
        playback_speed: isPlaying ? Math.round(speed * 1000) : 0,
      };
    };
    const metadata = () => {
      const source = sources.get(load?.liveSourceId ?? "")?.details;
      return source?.intent === "live"
        ? {
            ...emptyMetadata,
            title: liveTitle(source),
            artist: source.metadata?.description ?? null,
            progress:
              source.startedAt === undefined
                ? null
                : {
                    track_progress: Math.max(0, Date.now() - source.startedAt),
                    track_duration: 0,
                    playback_speed: 1000,
                  },
          }
        : { ...emptyMetadata, progress: timeline() };
    };
    // A screen learns its group, so it never follows another Playback's clock.
    const watch = (clientId: string) =>
      tell(clientId, (session) => {
        session.sendGroupUpdate(
          run?.base !== undefined ? PlaybackStateType.PLAYING : PlaybackStateType.STOPPED,
          groupId,
          options.name,
        );
        session.sendMetadata(metadata());
      });
    const soundClock = (current: Run, now: number) => {
      const points = current.clock;
      while (points && points.length > 1 && points[1]!.at <= now) points.shift();
      const point = points?.[0];
      const elapsed = point
        ? point.offset + Math.max(0, now - point.at)
        : Math.max(0, now - current.base!);
      const next = points?.[1];
      return {
        elapsed: Math.min(elapsed, next?.offset ?? Infinity),
        buffering: !!next && elapsed >= next.offset,
      };
    };
    // The Device that plays the item already goes on from state.position while its source is prepared for the group.
    let playedSince: number | undefined;
    const playedOn = () =>
      state.position +
      (playedSince === undefined ? 0 : ((Date.now() - playedSince) / 1000) * (state.speed ?? 1));
    const position = () => {
      if (!run) return Math.min(state.duration ?? Infinity, playedOn());
      const now = serverNowUs();
      // Before the group starts, Pause and speed changes act where the first room is playing.
      if (run.joins !== undefined && (run.base === undefined || now < run.joins))
        return Math.min(
          state.duration ?? Infinity,
          run.start + ((now - run.joins) / 1e6) * run.speed,
        );
      if (run.base === undefined) return playedOn();
      const { elapsed } = soundClock(run, now);
      const heard = run.sourceTimed
        ? elapsed
        : Math.min(elapsed, run.released, run.decodedEnd ?? Infinity);
      return Math.min(state.duration ?? Infinity, run.start + (heard / 1e6) * run.speed);
    };
    const endOf = (current: Run) =>
      Math.min(
        state.duration ?? Infinity,
        current.start + (current.decodedEnd! / 1e6) * current.speed,
      );
    const liveListeners = () =>
      load?.captureIntent === "live" ? sources.get(load.liveSourceId ?? "")?.listeners : undefined;
    // The wire a session starts on: the one its player asks for (Sendspin client/state), else its first offer. But
    // a Live listener that offers PCM first and Opus too gets Opus once pcmCrowd of the source's have PCM. One that
    // listens already, as when the input starts again, goes on with its stream's.
    const firstWire = (session: SendspinSession) => {
      const listeners = liveListeners(),
        [first, ...others] = offered(session),
        kept = listeners?.has(session) ? wireOf(session) : undefined;
      if (kept) return kept;
      const onPcm = [...(listeners ?? [])].filter((other) => wireOf(other) === "pcm").length;
      const crowded = onPcm >= pcmCrowd && first === "pcm" && others.includes("opus");
      return wireIn(session.getPlayerPreferredFormat()) ?? (crowded ? "opus" : first);
    };
    const begin = (clientId: string, notBefore?: number, asked?: Wire) => {
      const session = listening(clientId);
      const member = members.find((member) => member.deviceId === clientId);
      if (!member) return;
      // A session that ended or was replaced ends its Live step: a reloaded page starts with no late
      // steps, so Core places it afresh too. A player that only reconnected declares the steps it kept.
      for (const previous of run?.cursors.keys() ?? [])
        if (previous.getClientId() === clientId && previous !== session) {
          run!.cursors.delete(previous);
          run!.live?.left(clientId);
          contained(() => previous.sendStreamClear())(previous);
        }
      if (!session || !run || run.timelineOnly || run.base === undefined) return;
      const wire = asked ?? firstWire(session);
      if (!wire) {
        receiverErrors.set(clientId, {
          group: id,
          error: "This output supports neither 48 kHz stereo Opus nor PCM.",
        });
        options.changed();
        return;
      }
      clearReceiverError(clientId);
      if (run.cursors.has(session)) return;
      liveListeners()?.add(session);
      contained(() => {
        session.sendStreamStart(wireFormat(wire));
        session.sendGroupUpdate(PlaybackStateType.PLAYING, groupId, options.name);
        session.sendMetadata(metadata());
      })(session);
      // Live already has a common capture-derived lead. Adding a receiver-local
      // deadline would discard different prefixes after capture's encoding delay.
      const warmup = load?.captureIntent === "live" ? 0 : playerLead(session, 0) * 1000;
      run.cursors.set(session, {
        // A relaxed receiver warms up against existing timestamps; skipped sound
        // never consumes its buffer or moves the other receivers' programme.
        start: notBefore ?? serverNowUs() + warmup,
        since: serverNowUs(),
      });
    };
    const each = (action: (session: SendspinSession) => void) => {
      if (giveUp) return;
      for (const member of members) {
        const session = listening(member.deviceId);
        if (session) contained(action)(session);
      }
    };
    // Ends FFmpeg. Speakers drop what they buffered: a paused or seeking Playback goes quiet at once.
    // A pause ends the player stream and keeps the cover (Sendspin stream/end); Play starts a new one.
    // "stay": what comes next plays on in the same streams.
    const halt = (how: "clear" | "pause" | "end" | "stay" = "clear") => {
      generation++;
      playedSince = undefined;
      if (!run) return;
      clearInterval(run.timer);
      run.child?.kill("SIGKILL");
      run.dispose?.();
      run = undefined;
      if (how === "stay") return;
      each((session) => {
        liveListeners()?.delete(session);
        if (how === "end") {
          session.sendStreamEnd();
          session.sendGroupUpdate(PlaybackStateType.STOPPED, groupId, options.name);
        } else if (how === "pause") session.endPlaybackStreams();
        else session.sendStreamClear();
      });
    };
    // Plays the timeline with no decoder: a picture-only item, or a live one whose pictures can't
    // follow its timestamps.
    const timelineOnly = (
      current: SyncedLoad,
      start = state.position,
      base = serverNowUs() + reserveUs,
      joins?: number,
    ) => {
      const next: Run = {
        timelineOnly: true,
        start,
        joins,
        anchored: true,
        speed: state.speed ?? 1,
        queues: { opus: [], pcm: [] },
        sent: { opus: [], pcm: [] },
        cursors: new Map(),
        pipes: {},
        base,
        released: Infinity,
        timer: setInterval(() => tick(next), 50),
      };
      run = next;
      state = {
        ...state,
        // A recording still in progress (a Twitch VOD of a running stream) has no end yet.
        duration: current.live ? null : (current.duration ?? state.duration),
        seekable: !current.live,
        timeline: {
          mapping: current.live ? "unavailable" : "media",
          ...(current.live
            ? { error: "This picture-only broadcast has no source timestamp mapping." }
            : {}),
        },
      };
      report();
    };
    const fail = (message: string) => {
      if (giveUp) return giveUp();
      if (logError) logError(load?.audioSource ?? load?.source, message);
      else if (options.logError) options.logError(id, load?.audioSource ?? load?.source, message);
      else logPlaybackError(id, "Synced", load?.audioSource ?? load?.source, message);
      // A decoder that runs only for its pictures' clock (no speaker) costs them only that clock,
      // whatever failed (a stream with no sound, a link): they play on the plain timeline.
      if (load && !members.length && !load.liveSourceId && !run?.timelineOnly) {
        halt();
        timelineOnly(load);
        return;
      }
      halt("end");
      state = { ...state, status: "error", buffering: false, error: message };
      report();
    };
    // An error of its own ends this group, not the sound of every other.
    const broke = (error: unknown) => {
      logCrash("Synced sound", error);
      fail("The sound stopped. Try again.");
    };
    const restart = async () => {
      const at = position();
      halt();
      state = { ...state, position: at };
      await start();
    };
    const start = async (since?: number) => {
      const current = load!,
        attempt = ++generation;
      playedSince = since;
      // Where the Device that plays it already will be once a group that starts now is heard.
      const joining = (aheadMs: number) =>
        playedOn() + (since === undefined ? 0 : (aheadMs / 1000) * (state.speed ?? 1));
      // The item has no sound track at all, which only its decoder could tell: its pictures play on the plain timeline.
      const startSilent = () => {
        if (giveUp) return giveUp();
        halt();
        load = { ...current, hasAudio: false };
        state = { ...state, tracks: [] };
        void start(since);
      };
      // A decoder that runs again (a speaker joined a picture-only run) gives back its timestamps.
      state = { ...state, status: "loading", buffering: false, error: null, timeline: undefined };
      const signal = AbortSignal.timeout(15_000);
      const inputUrl = current.audioSource ?? current.source;
      const credentialOrigin = current.credentialOrigin ?? current.source;
      let proxy: Awaited<ReturnType<typeof createPublicMediaProxy>> | undefined;
      let ffmpeg: ReturnType<typeof useHelper> | undefined;
      try {
        const headers = new Headers(current.headers);
        if (
          /^https?:/.test(inputUrl) &&
          new URL(inputUrl).origin !== new URL(credentialOrigin).origin
        )
          stripCrossOriginHeaders(headers);
        // An endless stream's decoder runs with no speaker too: its timestamps are the clock its
        // pictures follow. Raw MPEG-TS screens can't map them, so those keep the plain timeline.
        const clock = !!current.live && !current.radio && !current.mpegts;
        if (((!members.length && !clock) || current.hasAudio === false) && !current.liveSourceId) {
          // A picture already playing has no sound to buffer. Advancing by the lead could skip its end.
          if (since !== undefined) timelineOnly(current, joining(0), serverNowUs());
          else timelineOnly(current);
          return;
        }
        if (current.liveSourceId && sources.has(current.liveSourceId)) {
          const { capture: source, details } = sources.get(current.liveSourceId)!;
          const live = current.captureIntent === "live";
          // Sender-timed AirPlay plays at its capture times, the sender's, as Live does: a speaker
          // that joins doesn't move it, and each plays at its own step.
          const log = (line: string) =>
            console.log(
              `${new Date().toISOString()} ${id.slice(0, 8)} ${line}`.replace(
                /[\p{Cc}\u2028\u2029]/gu,
                " ",
              ),
            );
          const next: Run = {
            fixed: true,
            live: live || details?.senderTimed ? createLiveLead(log) : undefined,
            senderTimed: details?.senderTimed,
            playsUs: {},
            start: 0,
            anchored: true,
            speed: 1,
            queues: { opus: [], pcm: [] },
            sent: { opus: [], pcm: [] },
            cursors: new Map(),
            pipes: {},
            released: 0,
            timer: setInterval(() => tick(next), 50),
          };
          if (!next.live) next.captureLead = waitAhead();
          run = next;
          next.dispose = source.subscribe(
            (event) => {
              if (run !== next) return;
              if (event.type === "error") {
                fail(event.error);
                return;
              }
              if (event.type === "reset") {
                next.queues = { opus: [], pcm: [] };
                next.sent = { opus: [], pcm: [] };
                next.cursors.clear();
                next.base = undefined;
                next.released = 0;
                next.live?.restart(event.longerUs);
                if (!next.live) next.captureLead = waitAhead();
                each((session) => session.sendStreamClear());
                report();
                return;
              }
              next.live?.arrived(event.wire, event.at, serverNowUs());
              if (!next.live) next.captureLead = Math.max(next.captureLead!, waitAhead());
              const at = event.at + (next.live ? 0 : next.captureLead!) * 1000;
              if (next.base === undefined) {
                next.base = at;
                for (const member of members) begin(member.deviceId);
              }
              next.queues[event.wire].push({
                offset: at - next.base,
                duration: event.duration,
                data: event.data,
              });
              // It goes out as it arrives, to the listeners on its wire; the timer only keeps status.
              tick(next, event.wire);
            },
            (wire) => next.playsUs![wire] ?? -Infinity,
          );
          report();
          return;
        }
        input ??= audioInput(
          inputUrl,
          Object.fromEntries(headers),
          signal,
          !!current.publicNetwork && !coreRelay(inputUrl),
          true,
          undefined,
          {
            audioSelection: current.audioSelection,
            audioTrack: current.audioTrack,
            audioLanguage: current.preferences?.audioLanguage,
          },
        );
        ffmpeg = options.ffmpeg
          ? options
              .ffmpeg()
              .then((selected) =>
                typeof selected === "string" ? { path: selected, release() {} } : selected,
              )
          : useHelper("ffmpeg");
        const [{ source, hls, audioStream = 0, audioSelection, pictureStart }, executable] =
          await Promise.all([input, ffmpeg]).catch((error) => {
            input = undefined;
            throw error;
          });
        if (current.publicNetwork || coreRelay(source)) {
          proxy = await createPublicMediaProxy(
            new AbortController().signal,
            coreRelay(source) ? source : current.source,
          );
          void proxy.failure.then((error) => {
            if (attempt === generation) fail(safePlaybackError(error.message));
          });
        }
        if (attempt !== generation) {
          await proxy?.close();
          return;
        }
        if (audioSelection)
          state = {
            ...state,
            tracks: [
              {
                ...audioSelection,
                id: `audio-${audioSelection.index}`,
                kind: "audio",
                selected: true,
              },
            ],
          };
        if (/^https?:/.test(source) && new URL(source).origin !== new URL(credentialOrigin).origin)
          stripCrossOriginHeaders(headers);
        // Read through a master, the selected media playlist says where its picture starts.
        const segmentsBack =
          pictureStart ??
          (hls && current.live && !current.radio && source !== inputUrl
            ? await pictureStartOf(
                source,
                Object.fromEntries(headers),
                signal,
                !!current.publicNetwork && !coreRelay(source),
              )
            : undefined);
        if (attempt !== generation) {
          await proxy?.close();
          return;
        }
        const speed = state.speed ?? 1,
          live = !!current.live && !current.radio,
          // The Device that plays it goes on until then, so a source that only arrives in real time gets the time to have
          // its reserve in hand.
          ahead = waitAhead();
        const joins =
          since !== undefined && current.duration ? serverNowUs() + ahead * 1000 : undefined;
        const start = joins === undefined ? state.position : joining(ahead);
        // It is over before the group would be heard: the Device that plays it goes on to the end.
        if (joins !== undefined && start >= current.duration!) {
          await proxy?.close();
          if (attempt === generation) timelineOnly(current, start, joins, joins);
          return;
        }
        const seek =
          joins !== undefined ||
          (start > 0 &&
            !current.radio &&
            !live &&
            (state.duration !== null || !!current.startPosition));
        // A live run keeps the source's timestamps and prints its first one with ashowinfo.
        const compressed = current.compressor?.enabled && !current.liveSourceId;
        // Sound that starts in the middle of a wave clicks. A player's own fade can't cure that in Opus, which starts
        // with 6.5 ms of the encoder's silence.
        const begins = seek || current.radio ? ["afade=t=in:d=0.005"] : [];
        const graph = `[0:a:${audioStream}]${[...(live ? ["ashowinfo", sourceTime] : []), ...(speed === 1 ? [] : [tempo(speed)]), live ? "aresample=48000:async=1" : "aresample=48000", ...begins, toStereo, ...(compressed ? [compressorFilter(current.compressor!)] : []), `asplit=${wires.length}`].join(",")}${wires.map((wire) => `[${wire}]`).join("")}`;
        const shape = (wire: Wire) => [
          "-map",
          `[${wire}]`,
          "-vn",
          "-sn",
          "-dn",
          "-ar",
          "48000",
          "-ac",
          "2",
        ];
        // A read timeout makes FFmpeg end partial files or skip HLS segments. Let reads
        // buffer until they resume; halting this run kills the decoder and closes its proxy.
        const child = spawn(
          executable.path,
          [
            "-hide_banner",
            "-nostdin",
            "-nostats",
            "-loglevel",
            "info",
            "-protocol_whitelist",
            "http,https,tcp,tls,crypto,httpproxy",
            // Retry interrupted seekable HTTP responses at their byte offset, using FFmpeg's policy.
            "-reconnect",
            "1",
            ...(proxy
              ? [
                  "-http_proxy",
                  proxy.url,
                  "-format_whitelist",
                  "aac,ac3,aiff,ape,asf,flac,flv,hls,matroska,webm,mov,mp3,mpeg,mpegts,ogg,wav,wv",
                ]
              : []),
            ...([...headers].length
              ? ["-headers", [...headers].map(([name, value]) => `${name}: ${value}\r\n`).join("")]
              : []),
            // Start live HLS where its pictures start (FFmpeg's own default without a media
            // playlist), and anchor the clock on the first packet instead of probing ahead.
            ...(live && hls
              ? [
                  "-live_start_index",
                  String(-(segmentsBack ?? 3)),
                  "-probesize",
                  "32768",
                  "-analyzeduration",
                  "100000",
                ]
              : []),
            ...(live ? ["-copyts"] : []),
            ...(seek ? ["-ss", String(start)] : []),
            "-i",
            source,
            "-filter_complex",
            graph,
            ...shape("opus"),
            "-c:a",
            "libopus",
            "-b:a",
            opusBitrate,
            "-frame_duration",
            "60",
            "-f",
            "ogg",
            "-page_duration",
            "60000",
            "pipe:1",
            ...shape("pcm"),
            "-c:a",
            "pcm_s16le",
            "-f",
            "s16le",
            "pipe:3",
          ],
          {
            stdio: ["ignore", "pipe", "pipe", "pipe"],
            ...(proxy
              ? {
                  env: {
                    ...process.env,
                    http_proxy: proxy.url,
                    https_proxy: proxy.url,
                    HTTP_PROXY: proxy.url,
                    HTTPS_PROXY: proxy.url,
                    all_proxy: "",
                    ALL_PROXY: "",
                    no_proxy: "",
                    NO_PROXY: "",
                  },
                }
              : {}),
          },
        );
        // Before its pipes are used: without a free file handle it has none, and the error comes later.
        child.on("error", () => {
          if (attempt === generation) fail("Couch couldn't start FFmpeg.");
        });
        childStarted(child);
        child.once("close", executable.release);
        ffmpeg = undefined; // The child owns the lease until its process and pipes close.
        if (proxy) {
          const activeProxy = proxy;
          child.once("close", () => {
            void activeProxy.close();
          });
        }
        if (!child.stdout) return; // Without pipes it didn't start: the error says so.
        const next: Run = {
          child,
          start,
          joins,
          anchored: !live,
          sourceTimed: live,
          speed,
          queues: { opus: [], pcm: [] },
          sent: { opus: [], pcm: [] },
          cursors: new Map(),
          pipes: {},
          released: 0,
          timer: setInterval(() => tick(next), 20),
        };
        run = next;
        report();
        const diagnostic = ffmpegErrorLog();
        let partial = "";
        child.stderr!.setEncoding("utf8").on("data", (text: string) => {
          if (run !== next) return;
          diagnostic.write(text);
          const lines = (partial + text).split("\n");
          partial = lines.pop()!;
          for (const line of lines) {
            // Where the sound comes apart, or from a playlist's own choice, a missing track is a failure.
            if (
              !live &&
              !current.radio &&
              !current.audioSource &&
              source === inputUrl &&
              /Stream specifier '\S*a:0' in filtergraph description .* matches no streams/.test(
                line,
              )
            ) {
              startSilent();
              return;
            }
            // HLS can skip an inaccessible segment and still exit successfully.
            // Keep its retries and live catch-up, but never silently shorten a recording.
            if (
              !current.live &&
              !current.radio &&
              /Segment \d+ of playlist \d+ failed too many times, skipping/.test(line)
            ) {
              fail("Part of this programme couldn't be loaded. Try playing it again.");
              return;
            }
            if (line.includes("Parsed_ashowinfo")) {
              const first = !next.anchored && /\bn:\s*0\s.*?pts_time:(-?[\d.]+)/.exec(line);
              if (first) {
                next.start = Number(first[1]);
                next.anchored = true;
              }
              continue;
            }
            const duration = /Duration: (\d+):(\d\d):(\d\d(?:\.\d+)?)/.exec(line);
            // FFmpeg gives a growing playlist (EVENT) its length so far, which would stop the clock there.
            if (duration && state.duration === null && !live)
              state = {
                ...state,
                duration:
                  Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3]),
                seekable: !current.radio,
              };
          }
        });
        child.on("close", (code) => {
          if (run !== next) return;
          next.exit = code;
          if (code !== 0)
            fail(
              `The audio couldn't play here (${diagnostic.last() || `FFmpeg exited with ${code}`}).`,
            );
        });
        const queue = (wire: Wire, pipe: Readable, chunk: Chunk) => {
          // The group begins a lead after its first sound. The Device that plays the station didn't, so skip that much, less
          // what it is behind. Behind by more than the lead it hears the first chunk (100 ms) then: nobody waits longer.
          if (since !== undefined && current.radio)
            next.joins ??=
              serverNowUs() + Math.min(Math.max(since - Date.now(), 0), waitAhead() + 100) * 1000;
          // A slow connection can take longer than the lead to open. Give the decoder the reserve from its
          // first output to catch up, so a source that only arrives in real time can still play.
          if (next.joins !== undefined) next.catchUpUntil ??= serverNowUs() + waitAhead() * 1000;
          const list = next.queues[wire];
          list.push(chunk);
          if (list.at(-1)!.offset - list[0]!.offset > aheadUs) pipe.pause();
        };
        // A group that waits for its sound starts as soon as there is enough of it, not at the next tick.
        const decoded = () => {
          if (run === next && next.base === undefined) tick(next);
        };
        const opus = (next.pipes.opus = child.stdout!);
        let opusOffset = 0;
        const packets = oggPackets((packet) => {
          // OpusHead's pre-skip is the encoder's delay; timestamps drop it so every wire lines up.
          const magic = packet.toString("latin1", 0, 8);
          if (magic === "OpusHead") {
            opusOffset = (-packet.readUInt16LE(10) / 48_000) * 1e6;
            return;
          }
          if (magic === "OpusTags") return;
          const duration = opusDuration(packet);
          queue("opus", opus, { offset: opusOffset, duration, data: packet });
          opusOffset += duration;
        });
        opus.on("data", (data: Buffer) => {
          if (run !== next) return;
          try {
            packets(data);
            decoded();
          } catch (error) {
            fail(error instanceof Error ? error.message : "FFmpeg sent a broken Ogg stream.");
          }
        });
        const pcm = (next.pipes.pcm = child.stdio[3] as Readable);
        let pending: Buffer = Buffer.alloc(0),
          pcmOffset = 0;
        const flush = (data: Buffer) => {
          queue("pcm", pcm, { offset: pcmOffset, duration: (data.length / 192_000) * 1e6, data });
          pcmOffset += (data.length / 192_000) * 1e6;
        };
        pcm.on("data", (data: Buffer) => {
          pending = Buffer.concat([pending, data]);
          while (pending.length >= pcmBytes) {
            flush(pending.subarray(0, pcmBytes));
            pending = pending.subarray(pcmBytes);
          }
          decoded();
        });
        pcm.on("end", () => {
          if (pending.length >= 4)
            flush(pending.subarray(0, pending.length - (pending.length % 4)));
          // Opus pads its final frame; the PCM samples mark where the actual sound ends.
          next.decodedEnd = pcmOffset;
        });
      } catch (error) {
        await proxy?.close();
        if (attempt === generation)
          fail(
            error instanceof Error && error.name !== "TimeoutError"
              ? error.message
              : "The audio source didn't answer.",
          );
      } finally {
        await ffmpeg?.then(
          (using) => using.release(),
          () => {},
        );
      }
    };
    // The sound that waits on the wires somebody hears: when another wire gets its own says nothing about theirs.
    const heardLists = (current: Run) => {
      const used = new Set(
        members.flatMap(({ deviceId }) => {
          const session = listening(deviceId);
          return (session && wireOf(session)) ?? [];
        }),
      );
      return wires
        .filter((wire) => !used.size || used.has(wire))
        .map((wire) => current.queues[wire]);
    };
    const startOf = (list: Chunk[]) => list[0]?.offset ?? Infinity;
    const isAhead = (current: Run, lists: Chunk[][], neededUs = aheadToStartUs) =>
      current.exit !== undefined ||
      lists.every((list) => {
        const { offset, duration } = list.at(-1)!;
        return offset + duration - list[0]!.offset >= neededUs;
      });
    // What comes next plays right behind the last sample of the item before it: that one's run sends what is decoded of
    // it, on the same streams, as early as its speakers need a start. If it isn't ready by then, it waits for its turn.
    const lend = (current: Run) => {
      const last = !current.lent && before?.(sendAhead() * 1000),
        lists = Object.values(current.queues);
      if (!last || lists.some((list) => !list.length)) return;
      // Nothing more of it leaves before its turn.
      if (!isAhead(current, lists, Math.max(aheadToStartUs, sendAhead() * 1000 + reserveUs)))
        return;
      const first = Math.min(...lists.map(startOf)),
        base = last.base! + last.released - first,
        ended = Math.round(last.base! + last.decodedEnd!);
      // Opus fills its last packet with silence. PCM gets as much: the SDK's player takes a short gap for a clock that's
      // off, and plays on too early.
      const data = Buffer.alloc(Math.round((base - ended) * 0.048) * 4);
      last.sent.pcm.push({ at: ended, end: base, data });
      for (const wire of wires)
        for (const { offset, duration, data } of current.queues[wire])
          last.sent[wire].push({ at: base + offset, end: base + offset + duration, data });
      last.followed = base + first;
      current.lent = { base, opus: current.queues.opus.length, pcm: current.queues.pcm.length };
      // They get it at the pace of a start.
      for (const cursor of last.cursors.values()) cursor.since = serverNowUs();
    };
    // Sends every chunk that is due to every speaker on its wire: one write per speaker.
    // arrived: a captured chunk's wire, which only its own listeners wait for.
    const advance = (current: Run, arrived?: Wire) => {
      const now = serverNowUs();
      for (const session of current.cursors.keys())
        if (sessions.get(session.getClientId()!) !== session) current.cursors.delete(session);
        else if (!wireOf(session))
          // Its player asked for a format Core doesn't send while its stream was closed.
          contained(() => session.sendStreamStart(wireFormat(firstWire(session)!)))(session);
      if (current.timelineOnly) {
        const ended = state.duration !== null && position() >= state.duration;
        if (ended) {
          const at = position();
          // Before anybody hears of it: Core answers at once with what is ready, and that would be halted.
          halt("end");
          state = { ...state, position: at, status: "ended", buffering: false };
          return report();
        }
        const status = now >= current.base! ? "playing" : "loading";
        if (status !== state.status || Date.now() - reportedAt >= 1000) {
          state = { ...state, status, buffering: false };
          report();
        }
        return;
      }
      const joins =
        current.base === undefined &&
        current.catchUpUntil !== undefined &&
        now < current.catchUpUntil
          ? current.joins
          : undefined;
      // A station is never ahead of itself: it's sent at once, and what it has in hand is what it waits. A group that joins
      // a Device waits as long: it plays on meanwhile, and nobody knows yet whether the source is any faster.
      const waits = load?.live || current.joins !== undefined;
      const ahead = (waits ? waitAhead() : sendAhead()) * 1000;
      if (joins !== undefined) {
        const needed = now + ahead - joins;
        for (const wire of wires) {
          const list = current.queues[wire];
          while (list[0] && list[0].offset < needed) list.shift();
          // A long wait can put even the whole read-ahead buffer in the past.
          if (!list.length && current.pipes[wire]?.isPaused()) current.pipes[wire].resume();
        }
      }
      if (current.base === undefined) {
        if (giveUp) return lend(current);
        // Every speaker hears it from the first chunk on, whichever wire that comes on.
        const lists = heardLists(current),
          firsts = lists.map(startOf),
          first = Math.min(...firsts),
          last = Math.max(...firsts);
        // A join can seek past the sound or discard its last samples. The picture still has an end; a station is over.
        if (first === Infinity && current.exit === 0) {
          if (load?.radio) return fail("The radio stream disconnected.");
          if (load?.duration && !load.live) {
            halt();
            timelineOnly(load, current.start, current.joins ?? now);
            return;
          }
        }
        if (last === Infinity || !current.anchored) return;
        current.waitsUntil ??= now + reserveUs - ahead;
        // A page connects its speaker only once it's asked to play, and the Device that plays already goes on till then.
        const areThere = members.every(
          ({ deviceId }) => sessions.get(deviceId)?.isAvailable() !== undefined,
        );
        if (!(isAhead(current, lists) && areThere) && now < current.waitsUntil) return;
        // Chunk timestamps are shared by the group; each player adds its own delay.
        current.base = joins ?? now + ahead - first;
        current.opens = current.base + last;
        if (!current.fixed && !current.sourceTimed)
          current.clock = [{ at: current.base, offset: 0 }];
        // From any time on: the other wire's first chunk can still come, a little earlier than this one.
        for (const member of members) begin(member.deviceId, 0);
        if (run !== current) return;
        report();
      } else if (!current.fixed && !current.sourceTimed) {
        const ahead = waitAhead() * 1000,
          first = Math.min(...heardLists(current).map(startOf));
        if (current.base + first < now + ahead / 2) {
          // Only future sound moves. Pictures finish the sound already scheduled, wait through
          // the gap and resume when the recovered sound actually starts.
          const offset = Math.max(first, current.released);
          current.base = now + ahead - first;
          // PCM and Opus have different chunk boundaries; neither can rewind the shared clock.
          current.clock!.push({ at: current.base + offset, offset });
        }
      }
      // How much later than its capture the latest Live listener plays, and one that finds its place itself would.
      let latest = 0,
        own = 0;
      for (const wire of arrived ? [arrived] : wires) {
        const list = current.queues[wire],
          sent = current.sent[wire],
          ownUs = current.live ? (ownPlaceMs + (current.live.inputMs(wire) ?? 0)) * 1000 : 0;
        own = Math.max(own, ownUs);
        // Each Live listener gets the same chunks, stamped later by its own step. Couch's own declares a
        // buffer of 0 and finds its place itself (ownPlaceMs). A player that hasn't reported its state has
        // no need yet. One whose state declares no buffer at all (another Sendspin player) needs at least
        // Core's input side.
        const later = new Map<SendspinSession, number>(),
          places = new Set<SendspinSession>();
        for (const session of current.cursors.keys()) {
          if (wireOf(session) !== wire) continue;
          if (!current.live) {
            later.set(session, 0);
            continue;
          }
          const clientId = session.getClientId()!,
            available = session.isAvailable() !== undefined,
            undeclared = session.getPlayerTiming().minBufferMs === 0;
          if (undeclared && available) {
            places.add(session);
            later.set(session, ownUs);
            continue;
          }
          const ms = current.live.leadMs(
            clientId,
            wire,
            undeclared || !available ? undefined : playerLead(session, 0),
            session.getClientName() ?? clientId,
          );
          later.set(session, Math.round(ms * 1000));
        }
        // Its own output's delay is no concern of the stamps of one that finds its place itself.
        const delayUs = (session: SendspinSession) =>
          places.has(session) ? 0 : ownDelayUs(session);
        // Until the wire's input side is measured any other Live listener has no place, so it gets no chunk to play, not
        // even one whose capture time a clock measured a little ahead puts in the future.
        const unplaced =
          !!current.live && !current.senderTimed && current.live.inputMs(wire) === undefined;
        if (current.playsUs) {
          // The longest need in the group: relaxed speakers play by it from the encoder's next sound on, and a Live
          // listener that has no place yet hardly later.
          const longestUs = Math.max(current.captureLead ?? 0, waitAhead()) * 1000;
          current.playsUs[wire] = Math.max(
            ...[...later].map(
              ([session, lateUs]) =>
                (lateUs || current.senderTimed ? lateUs : longestUs) - delayUs(session),
            ),
          );
        }
        // Chunks stay until the latest listener on this wire has played them.
        const kept = Math.max(0, ...later.values());
        latest = Math.max(latest, kept);
        while (sent[0] && sent[0].end + kept <= now) sent.shift();
        while (list[0] && (current.fixed || current.base + list[0].offset - sendUs <= now)) {
          const chunk = list.shift()!,
            // A group that joins a station can begin at a fraction, which an older player's stamps can't hold.
            at = Math.round(current.base + chunk.offset);
          current.released = Math.max(current.released, chunk.offset + chunk.duration);
          if (current.sourceTimed && at + chunk.duration <= now) continue;
          sent.push({ at, end: at + chunk.duration, data: chunk.data });
        }
        // Output delay advances a player's playback, so its missed deadlines use that compensated
        // time. The SDK counts what each player holds (Sendspin Player Buffer Accounting).
        // Cursors already contain only this run's active members.
        for (const [session, cursor] of current.cursors) {
          try {
            const lateUs = later.get(session);
            if (lateUs === undefined) continue;
            // The SDK holds a player's stream until it may play (its first state, available) and
            // drops audio meanwhile, so nothing counts as sent before the stream is open. A stream it
            // ended (an unavailable player) took its held audio along, so that audio goes again.
            if (!session.getActiveStreams().includes("player")) {
              cursor.sent = undefined;
              cursor.since = now;
              session.sendStreamStart(wireFormat(wire));
              if (!session.getActiveStreams().includes("player")) continue;
            }
            const first = !cursor.sent;
            const socket = socketOf.get(session);
            const before = cursor.sent;
            let held = (socket?.bufferedAmount ?? 0) > backlogBytes;
            const until =
              now +
              playerLead(session, 0) * 1000 +
              (first ? firstUs : startUs) +
              (now - cursor.since) * fillRate;
            // What follows the last chunk it got, in order: measured capture times can step back a little.
            // One that has played already left the list, and everything in it follows.
            for (const chunk of unplaced && !places.has(session)
              ? []
              : sent.slice(cursor.sent ? sent.lastIndexOf(cursor.sent) + 1 : 0)) {
              if (chunk.at > until) break;
              if (chunk.at < cursor.start) continue;
              if (chunk.at + lateUs - delayUs(session) <= now) continue;
              if (
                session.timeUntilPlayerCapacityUs(
                  chunk.data.length + session.getAudioHeaderSize(),
                ) > 0 ||
                (socket?.bufferedAmount ?? 0) > backlogBytes
              ) {
                held = true;
                break;
              }
              session.sendPcmAudioFrame({
                data: chunk.data,
                timestampUs: chunk.at + (places.has(session) ? ownPlaceMs * 1000 : lateUs),
                durationUs: chunk.end - chunk.at,
              });
              cursor.sent = chunk;
            }
            // A speaker at level 0 is silent, so Chrome may run a hidden tab's timers once a minute
            // (intensive throttling) and space its bursts far apart: quiet doesn't count for it.
            const quiet =
              socket !== undefined &&
              members.find((member) => member.deviceId === session.getClientId())?.level !== 0 &&
              serverNowUs() - (heard.get(socket) ?? 0) > quietUs;
            took(session.getClientId()!, { held, sent: cursor.sent !== before, quiet }, now);
            // Its first sound in this run: it no longer joins.
            if (first && cursor.sent) options.changed();
          } catch (error) {
            retire(socketOf.get(session), error);
          }
        }
        if (
          current.pipes[wire]?.isPaused() &&
          (!list.length || list.at(-1)!.offset - list[0]!.offset < aheadUs / 2)
        )
          current.pipes[wire]!.resume();
      }
      // Ended, it only sends what comes next until that has its turn.
      if (arrived || state.status === "ended") return;
      // Waiting for the source: the speakers, Live listeners at their steps, have played everything they were sent. With
      // no Live listener there it waits as long as for one: sound comes once it's captured, so the last is always over.
      const drained =
        Object.values(current.queues).every((list) => !list.length) &&
        now + (current.followed ? turnUs : 0) >= current.base + current.released + (latest || own);
      const starving =
        (current.exit === undefined && drained) || soundClock(current, now).buffering;
      const status =
        now >= (current.opens ?? current.base) && (!starving || current.sourceTimed)
          ? "playing"
          : "loading";
      if (current.exit === 0 && drained) {
        // Its last moment plays on past the turn. Told of the place it has now, Core could think that it broke off.
        const at = current.followed ? endOf(current) : position();
        if (!current.followed) halt("end");
        state = { ...state, position: at, status: "ended", buffering: false };
        report();
      } else if (
        status !== state.status ||
        starving !== !!state.buffering ||
        Date.now() - reportedAt >= 1000
      ) {
        state = { ...state, status, buffering: starving };
        report();
      }
    };
    const tick = (current: Run, arrived?: Wire) => {
      try {
        advance(current, arrived);
      } catch (error) {
        broke(error);
      }
    };
    const pause = () => {
      const at = position();
      halt("pause");
      state = { ...state, position: at, status: "paused", buffering: false };
      report();
    };

    const synced = {
      broke,
      // Whether this speaker has been sent sound in the current run.
      started: (clientId: string) =>
        [...(run?.cursors ?? [])].some(
          ([session, cursor]) => session.getClientId() === clientId && !!cursor.sent,
        ),
      sourceChanged(sourceId: string) {
        if (load?.liveSourceId === sourceId) each((session) => session.sendMetadata(metadata()));
      },
      // A screen can learn a film's length before the decoder does, or be its only source.
      duration(playbackId: string, seconds: number) {
        if (
          load?.playbackId !== playbackId ||
          state.duration !== null ||
          !(seconds > 0) ||
          !Number.isFinite(seconds)
        )
          return;
        state = { ...state, duration: seconds, seekable: !load.live && !load.radio };
        report();
      },
      // The screens: Devices whose picture follows this group's clock.
      screens(next: string[]) {
        const added = next.filter((clientId) => !screens.includes(clientId));
        screens = next;
        if (giveUp) return;
        for (const clientId of added) watch(clientId);
      },
      // The speakers: Devices whose sound is in this Playback, each with its level.
      members(next: Member[]) {
        const before = members;
        members = next;
        if (giveUp) return;
        for (const member of before)
          if (!next.some((item) => item.deviceId === member.deviceId)) {
            clearReceiverError(member.deviceId);
            forgetBacklog(member.deviceId);
            tell(member.deviceId, (session) => session.sendMetadata(emptyMetadata));
            run?.live?.left(member.deviceId);
            liveListeners()?.delete(sessions.get(member.deviceId)!);
            for (const session of run?.cursors.keys() ?? [])
              if (session.getClientId() === member.deviceId) {
                run!.cursors.delete(session);
                contained(() => {
                  session.sendStreamEnd();
                  session.sendGroupUpdate(PlaybackStateType.STOPPED, groupId, options.name);
                })(session);
              }
            select(member.deviceId);
          }
        for (const member of next) {
          select(member.deviceId);
          const old = before.find((item) => item.deviceId === member.deviceId);
          tell(member.deviceId, (session) => {
            if (old?.level !== member.level) session.sendServerCommand(volumeCommand(member.level));
            if (!old) session.sendMetadata(metadata());
          });
          begin(member.deviceId);
        }
        options.changed();
        // Only a picture-only run needs a decoder when sound joins. Removing
        // speakers keeps the running clock and a live source's measured PTS.
        if (run?.timelineOnly && load?.hasAudio !== false && next.length) {
          void restart();
          return;
        }
        if (state.playbackId) report();
      },
      formatChanged(session: SendspinSession) {
        // An older connection's player isn't heard.
        if (sessions.get(session.getClientId()!) !== session) return;
        const start = run?.cursors.get(session)?.start;
        run?.cursors.delete(session);
        begin(session.getClientId()!, start, wireOf(session));
      },
      joined(clientId: string) {
        if (screens.includes(clientId)) watch(clientId);
        const member = members.find((item) => item.deviceId === clientId);
        if (!member) return;
        sessions.get(clientId)?.sendServerCommand(volumeCommand(member.level));
        sessions.get(clientId)?.sendMetadata(metadata());
        begin(clientId);
      },
      // Its run, while what comes next can still follow it without a gap: that has to leave in the next second. Not one
      // that breaks off, as Core may try it again.
      ending(aheadUs: number) {
        if (
          run?.exit !== 0 ||
          run.base === undefined ||
          run.followed !== undefined ||
          run.queues.opus.length ||
          run.queues.pcm.length
        )
          return;
        const spare = run.base + run.released - aheadUs - serverNowUs();
        return spare >= 0 && spare <= reserveUs && endOf(run) + 2 >= (state.duration ?? 0)
          ? run
          : undefined;
      },
      // What comes next is something else, or nothing: its speakers haven't heard any of it yet. Whatever does come waits
      // for its turn and a stream of its own: the Opus decoders still hold the end of what they decoded.
      takeBack() {
        const from = run?.followed;
        if (!run || !from) return;
        run.followed = false;
        for (const wire of wires) run.sent[wire] = run.sent[wire].filter(({ at }) => at < from);
        for (const [session, cursor] of run.cursors) {
          if (!cursor.sent || cursor.sent.at < from) continue;
          clearFrom(session, from);
          cursor.sent = run.sent[wireOf(session)!]?.at(-1);
        }
        if (state.status !== "ended") return;
        halt("end");
        report();
      },
      // Another item takes its place. Gives its run if that plays already.
      leave() {
        const last = state.status === "ended" && run?.followed ? run : undefined;
        halt(last ? "stay" : "clear");
        return last;
      },
      // Its turn has come.
      begin(last?: Run) {
        giveUp = undefined;
        if (run?.lent && last) {
          const { base } = run.lent;
          for (const wire of wires)
            for (const { offset, duration } of run.queues[wire].splice(0, run.lent[wire]))
              run.released = Math.max(run.released, offset + duration);
          run.base = base;
          run.clock = [{ at: base, offset: 0 }];
          run.sent = last.sent;
          run.cursors = last.cursors;
        }
        each((session) => session.sendMetadata(metadata()));
        report();
        if (run) tick(run);
      },
      send(command: Exclude<GroupCommand, { type: "next" }>) {
        if (
          command.type !== "load" &&
          command.type !== "stop" &&
          "playbackId" in command &&
          command.playbackId !== state.playbackId
        )
          return;
        switch (command.type) {
          case "load":
            halt();
            load = command;
            each((session) => session.sendMetadata(metadata()));
            input = undefined;
            state = {
              ...idle(),
              playbackId: command.playbackId,
              status: command.paused ? "paused" : "loading",
              position: command.startPosition ?? 0,
              speed: command.preferences?.speed ?? 1,
              tracks:
                load.hasAudio === false
                  ? []
                  : [
                      {
                        id: `audio-${load.audioSelection?.index ?? load.audioTrack ?? 0}`,
                        index: load.audioSelection?.index ?? load.audioTrack ?? 0,
                        kind: "audio",
                        label: load.audioSelection?.label ?? "Audio",
                        language: load.audioSelection?.language ?? "",
                        selected: true,
                      },
                    ],
            };
            for (const member of members) begin(member.deviceId);
            if (command.paused) report();
            else void start(load.since);
            break;
          case "pause":
            if (command.paused) pause();
            else if (state.status === "paused") void start();
            break;
          case "audioPause":
            pause();
            break;
          case "seek":
            halt();
            state = { ...state, position: command.position };
            if (state.status === "paused") report();
            else void start();
            break;
          case "speed": {
            const at = position(),
              paused = state.status === "paused";
            halt();
            state = { ...state, position: at, speed: command.speed };
            if (paused) report();
            else void start();
            break;
          }
          case "compressor":
            if (!load || load.liveSourceId) break;
            load = { ...load, compressor: command.settings };
            if (state.status === "playing" || state.status === "loading") void restart();
            break;
          case "stop":
            halt("end");
            load = undefined;
            each((session) => session.sendMetadata(emptyMetadata));
            state = idle();
            report();
            break;
        }
      },
      close() {
        halt("end");
        each((session) => session.sendMetadata(emptyMetadata));
        for (const member of members) clearReceiverError(member.deviceId);
      },
    };
    return synced;
  }

  // One Playback's speakers: its Sendspin group. It is the Playback's player while its outputs span Devices.
  function group(
    id: string,
    observe: (state: PlayerState) => void,
    logError?: (source: string | undefined, error: string) => void,
  ) {
    const heed = (state: PlayerState) => {
      // What comes next waits for somebody's word now.
      if (state.status === "error") drop();
      observe(state);
    };
    let playing = item(id, heed, logError),
      next: { playbackId: string; item: typeof playing } | undefined,
      members: Member[] = [],
      screens: string[] = [];
    const drop = () => {
      playing.takeBack();
      next?.item.close();
      next = undefined;
    };
    const synced = {
      broke: (error: unknown) => playing.broke(error),
      started: (clientId: string) => playing.started(clientId),
      sourceChanged: (sourceId: string) => playing.sourceChanged(sourceId),
      duration: (playbackId: string, seconds: number) => playing.duration(playbackId, seconds),
      formatChanged: (session: SendspinSession) => playing.formatChanged(session),
      joined: (clientId: string) => playing.joined(clientId),
      screens(ids: string[]) {
        screens = ids;
        next?.item.screens(ids);
        playing.screens(ids);
      },
      members(list: Member[]) {
        members = list;
        next?.item.members(list);
        playing.members(list);
      },
      send(command: GroupCommand) {
        if (command.type === "next") {
          drop();
          const { load } = command;
          if (!load || load.hasAudio === false || !members.length) return;
          next = {
            playbackId: load.playbackId,
            item: item(id, heed, logError, drop, (aheadUs) => playing.ending(aheadUs)),
          };
          next.item.members(members);
          next.item.screens(screens);
          next.item.send(load);
        } else if (command.type === "load" && command.playbackId === next?.playbackId) {
          const last = playing.leave();
          playing = next.item;
          next = undefined;
          playing.begin(last);
        } else {
          drop();
          playing.send(command);
        }
      },
      close() {
        drop();
        playing.close();
        groups.delete(synced);
      },
    };
    groups.add(synced);
    return synced;
  }

  return {
    // Couch authorizes the token and device ID; the SDK owns Noise and legacy plaintext.
    accept(socket: WebSocket, request: IncomingMessage, deviceId?: string) {
      sockets.add(socket);
      let session: SendspinSession | undefined;
      const pending: { data: RawData; binary: boolean }[] = [];
      let drain: ReturnType<typeof setInterval> | undefined;
      const timer = setTimeout(() => socket.terminate(), 10_000);
      socket.once("close", () => {
        clearTimeout(timer);
        clearInterval(drain);
        pending.length = 0;
        sockets.delete(socket);
        if (session) {
          socketOf.delete(session);
          session.destroy();
        }
      });
      socket.on("error", () => socket.terminate());
      const dispatch = (data: RawData, binary: boolean) => {
        if (socket.readyState !== 1) return;
        try {
          if (!session) {
            const hello = !binary && JSON.parse(String(data));
            const clientId = hello?.payload?.client_id;
            if (
              !["client/hello", "client/init"].includes(hello?.type) ||
              typeof clientId !== "string" ||
              (deviceId !== undefined && clientId !== deviceId) ||
              !options.admit(clientId, loopbackPeer(request.socket.remoteAddress ?? ""))
            )
              return socket.terminate();
            session = new SendspinSession(
              socket,
              request,
              undefined,
              undefined,
              {
                ...hooks,
                onIdentified: (session, request) => {
                  clearTimeout(timer);
                  hooks.onIdentified?.(session, request);
                },
              },
              security,
              { serverId: options.serverId ?? options.name, name: options.name },
            );
            socketOf.set(session, socket);
          }
          // Public dispatch APIs need an application exception boundary: an SDK
          // parser/handler failure must retire this connection, never the worker.
          if (binary) session.handleBinary(data as Buffer);
          else session.handleText(String(data));
        } catch (error) {
          retire(socket, error);
        }
      };
      socket.on("message", (data, binary) => {
        heard.set(socket, serverNowUs());
        if (socket.readyState !== 1) return;
        if (socket.bufferedAmount <= backlogBytes && !pending.length) return dispatch(data, binary);
        // Pause requests while replies cannot drain. Keep their order: dropping a Noise frame loses its nonce.
        pending.push({ data, binary });
        socket.pause();
        drain ??= setInterval(() => {
          while (
            socket.readyState === 1 &&
            socket.bufferedAmount <= backlogBytes &&
            pending.length
          ) {
            const next = pending.shift()!;
            dispatch(next.data, next.binary);
          }
          if (!pending.length) {
            clearInterval(drain);
            drain = undefined;
            socket.resume();
          }
        }, 25);
      });
    },
    group,
    // A speaker's own delay, which its player applies and keeps (Sendspin static delay). Core saves its last
    // report, so it shows across disconnects and restarts until the speaker reports again.
    delay: (clientId: string) =>
      delays.get(clientId) ??
      options.savedDelay?.(clientId) ??
      (sessions.has(clientId) ? 0 : undefined),
    connected: (clientId: string) => sessions.has(clientId),
    setDelay(clientId: string, delay: number) {
      tell(clientId, (session) =>
        session.sendServerCommand({
          player: { command: PlayerCommand.SET_STATIC_DELAY, static_delay_ms: delay },
        }),
      );
    },
    drop(clientId: string) {
      for (const [session, socket] of socketOf)
        if (session.getClientId() === clientId) socket.terminate();
    },
    status: () => ({
      clients: [...sessions.keys()],
      delays: [...delays],
      receivers: [...receiverErrors].map(
        ([clientId, value]) => [clientId, value.error, value.group] as const,
      ),
      stalled: [...sessions.keys()].filter(stalled),
      started: [...sessions.keys()].filter((clientId) =>
        [...groups].some((group) => group.started(clientId)),
      ),
    }),
    registerSource(id: string, details?: LiveSource) {
      if (sources.has(id)) return;
      sources.set(id, {
        details,
        listeners: new Set(),
        capture: createScheduledCapture(
          options.ffmpeg ?? (() => useHelper("ffmpeg")),
          (error) => {
            options.sourceFailed?.(id, error);
            options.changed();
          },
          childStarted,
          details?.intent !== "live",
        ),
      });
    },
    updateSource(details: LiveSource) {
      const source = sources.get(details.id);
      if (!source) return;
      source.details = details;
      for (const group of groups) group.sourceChanged(details.id);
    },
    writeSource(id: string, packet: CaptureAudioPacket) {
      return sources.get(id)?.capture.write(packet) ?? false;
    },
    failSource(id: string, error: string) {
      sources.get(id)?.capture.fail(error);
    },
    endSource(id: string) {
      sources.get(id)?.capture.close();
      sources.delete(id);
    },
    close() {
      for (const group of groups) group.close();
      for (const source of sources.values()) source.capture.close();
      sources.clear();
      for (const socket of sockets) socket.terminate();
      return Promise.all(
        [...children].map(
          (child) => new Promise<void>((resolve) => child.once("close", () => resolve())),
        ),
      ).then(() => {});
    },
  };
}
