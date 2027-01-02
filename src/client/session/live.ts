import { holdAudioSession } from "@avoid.quest/media/playback";
import { SecureRandom } from "effect/crypto";
import { Hex } from "effect/encoding";

import {
  captureSampleRate,
  liveCaptureConstraints,
  nativeInputBufferFrames,
} from "../../shared/audio-settings";
import type {
  AudioInput,
  AudioCaptureFormat,
  LiveAudioAction,
} from "../../shared/capture";
import {
  defaultLiveFrameRate,
  type LiveFailedMessage,
  type LivePeer,
  type LiveSelection,
  type LiveSignalMessage,
  type LiveSource,
  type LiveUploadFailedMessage,
  type LiveVideoFrameRate,
  type LiveVideoQuality,
} from "../../shared/live-input";
import { present } from "../../shared/present";
import type {
  Action,
  PlaybackCommand,
  ServerMessage,
} from "../../shared/protocol";
import {
  readCaptureRatePreference,
  readNativeInputBufferPreference,
} from "../audio-settings";
import { fieldsOf } from "../fields-of";
import { ignore } from "../ignore";
import {
  canCaptureAudio,
  prepareCaptureAudio,
  SOUND_STOPPED,
  uploadCaptureAudio,
} from "./capture-audio";
import { deviceId, localDeviceName } from "./device-id";
import { routeOf, type LiveRoute } from "./live-route";
import { configureLiveVideo, preferLiveVideoCodec } from "./live-video";
import { paceLiveVideo } from "./live-video-pacer";
import { couchApp } from "./native-context";
import { attachStream, streamChanged } from "./renderer";

type Publication = {
  captureFormat?: AudioCaptureFormat;
  nativeAudioId?: string;
  nativeMuted?: boolean;
  source: LiveSource;
  capture: MediaStream;
  release?: () => void;
  stream: MediaStream;
  key: string;
  published: boolean;
  quality: LiveVideoQuality;
  frameRate: LiveVideoFrameRate;
  pictureWork?: Promise<void>;
  preview: MediaStream;
  surface?: LiveSelection["surface"];
  since: number;
  uploadId?: string;
  uploadFailed?: boolean;
  audioFrames?: Awaited<ReturnType<typeof prepareCaptureAudio>>;
  stopAudio?: () => void;
  recorder?: MediaRecorder;
  socket?: WebSocket;
};
type Peer = {
  connection: RTCPeerConnection;
  candidates: RTCIceCandidateInit[];
  work: Promise<void>;
  deviceId?: string;
};
export type LiveSharing = {
  captureFormat?: AudioCaptureFormat;
  source: LiveSource;
  stream: MediaStream;
  quality: LiveVideoQuality;
  frameRate: LiveVideoFrameRate;
  muted: boolean;
  surface?: LiveSelection["surface"];
  since: number;
  relay: boolean;
};
type VideoPacer = NonNullable<Awaited<ReturnType<typeof paceLiveVideo>>>;
type Receiver = {
  peerId: string;
  load: Extract<PlaybackCommand, { type: "load" }>;
  stream: MediaStream;
  peer?: Peer;
  pacers?: Set<VideoPacer>;
  pacerController?: AbortController;
  timeout?: ReturnType<typeof setTimeout>;
};
const stopTracks = (stream: MediaStream) => {
  for (const track of stream.getTracks()) track.stop();
};
const pictureConstraints = (
  quality: LiveVideoQuality,
  frameRate: LiveVideoFrameRate
): MediaTrackConstraints => ({
  ...(quality === "original"
    ? {}
    : {
        width: { max: quality === "720p" ? 1280 : 1920 },
        height: { max: quality === "720p" ? 720 : 1080 },
      }),
  frameRate: { ideal: frameRate, max: frameRate },
});
const captureError = (reason: unknown, kind: LiveSelection["kind"]) => {
  const name = reason instanceof DOMException ? reason.name : "";
  const what =
    kind === "microphone"
      ? "The microphone"
      : kind === "system-audio"
        ? "Sharing this computer's sound"
        : "Sharing the screen";
  if (name === "NotAllowedError")
    return new Error(
      kind === "microphone"
        ? `${what} wasn't allowed. Allow it, then try again.`
        : `${what} wasn't allowed. Choose a screen or window and allow it, then try again.`
    );
  if (name === "NotFoundError")
    return new Error(
      kind === "microphone"
        ? "No microphone or line-in found. Connect one, then try again."
        : "No screen or window was found to share."
    );
  if (name === "NotReadableError" || name === "AbortError")
    return new Error(`${what} couldn't start. Another app may be using it.`);
  return reason;
};

const errorOf = (reason: unknown) =>
  reason instanceof Error ? reason.message : "The devices couldn't connect.";
const nativeAudio = (action: LiveAudioAction) =>
  present(couchApp?.liveAudio, "The app's audio input")(action);

export function createLiveSession(options: {
  iceServers: RTCIceServer[];
  send: (
    message: LiveSignalMessage | LiveFailedMessage | LiveUploadFailedMessage
  ) => void;
  command: (action: Action) => Promise<void>;
  upload: (sourceId: string, key: string) => WebSocket;
  uploadUrl?: (sourceId: string, key: string, uploadId: string) => string;
  failed: (error: Error) => void;
  published: (source: LiveSource | null) => void;
}) {
  let generation = 0;
  let closed = false;
  let starting = false;
  let preparingNativeId: string | undefined;
  let publication: Publication | undefined;
  let receiver: Receiver | undefined;
  const publishers = new Map<string, Peer>();
  const waiting = new Map<string, LivePeer>();
  let negotiating = 0;
  let negotiationTimer: ReturnType<typeof setTimeout> | undefined;
  const setPicture = (
    choice: Partial<Pick<Publication, "quality" | "frameRate">>
  ) => {
    const current = publication;
    const track =
      current?.source.kind === "screen"
        ? current.stream.getVideoTracks()[0]
        : undefined;
    if (!current || !track) return Promise.resolve();
    return (current.pictureWork = (current.pictureWork ?? Promise.resolve())
      .catch(ignore)
      .then(async () => {
        if (publication !== current) return;
        const quality = choice.quality ?? current.quality,
          frameRate = choice.frameRate ?? current.frameRate;
        try {
          await track.applyConstraints(pictureConstraints(quality, frameRate));
          current.quality = quality;
          current.frameRate = frameRate;
          await Promise.all(
            [...publishers].map(([id, peer]) => {
              const work = peer.work.then(async () => {
                if (publication !== current || publishers.get(id) !== peer)
                  return;
                for (const sender of peer.connection.getSenders())
                  if (sender.track?.kind === "video")
                    // oxlint-disable-next-line no-await-in-loop -- One sender after another has its settings before the next step.
                    await configureLiveVideo(sender, quality, frameRate);
              });
              // oxlint-disable-next-line promise/no-nesting -- Those that come later wait for it, also when it failed.
              peer.work = work.catch(ignore);
              return work;
            })
          );
        } catch (cause) {
          throw new Error("Try a lower quality.", { cause });
        }
      }));
  };
  const closeReceiver = () => {
    const current = receiver;
    receiver = undefined;
    if (!current) return;
    clearTimeout(current.timeout);
    current.pacerController?.abort();
    for (const pacer of current.pacers ?? []) pacer.close();
    current.peer?.connection.close();
    stopTracks(current.stream);
  };
  const failReceiver = (current: Receiver, reason: unknown) => {
    if (receiver !== current) return;
    closeReceiver();
    options.send({
      type: "liveFailed",
      peerId: current.peerId,
      error: errorOf(reason),
    });
  };
  const failPublisher = (peerId: string, peer: Peer, reason: unknown) => {
    if (closed || publishers.get(peerId) !== peer) return;
    publishers.delete(peerId);
    peer.connection.close();
    options.send({ type: "liveFailed", peerId, error: errorOf(reason) });
  };
  const makePeer = (peerId: string): Peer => {
    const connection = new RTCPeerConnection({
      iceServers: options.iceServers,
    });
    const peer: Peer = { connection, candidates: [], work: Promise.resolve() };
    connection.onicecandidate = (event) => {
      if (
        !closed &&
        (receiver?.peer === peer || publishers.get(peerId) === peer)
      )
        options.send({
          type: "liveSignal",
          peerId,
          signal: {
            candidate: event.candidate
              ? {
                  ...event.candidate.toJSON(),
                  candidate: event.candidate.candidate,
                }
              : null,
          },
        });
    };
    return peer;
  };
  const receiveSignal = (message: LiveSignalMessage) => {
    const current = receiver?.peerId === message.peerId ? receiver : undefined;
    const peer = current?.peer ?? publishers.get(message.peerId);
    if (!peer) return;
    const active = () =>
      !closed &&
      (receiver?.peer === peer || publishers.get(message.peerId) === peer);
    peer.work = peer.work
      .then(async () => {
        if (!active()) return;
        const { description, candidate } = message.signal;
        if (description) {
          await peer.connection.setRemoteDescription(description);
          if (!active()) return;
          for (const queued of peer.candidates.splice(0)) {
            // oxlint-disable-next-line no-await-in-loop -- Candidates are added in the order in which they came.
            await peer.connection.addIceCandidate(queued);
            if (!active()) return;
          }
          if (description.type === "offer") {
            const answer = await peer.connection.createAnswer();
            if (!active()) return;
            await peer.connection.setLocalDescription(answer);
            if (active())
              options.send({
                type: "liveSignal",
                peerId: message.peerId,
                signal: {
                  description: {
                    type: "answer",
                    sdp: present(
                      peer.connection.localDescription,
                      "This device's answer"
                    ).sdp,
                  },
                },
              });
          }
        } else if (candidate) {
          if (peer.connection.remoteDescription)
            await peer.connection.addIceCandidate(candidate);
          else if (peer.candidates.length < 64) peer.candidates.push(candidate);
        }
      })
      .catch((reason: unknown) => {
        if (current) failReceiver(current, reason);
        else failPublisher(message.peerId, peer, reason);
      });
  };
  const startPublisher = async (target: LivePeer) => {
    const current = publication;
    if (!current || publishers.has(target.peerId)) return;
    let peer: Peer;
    try {
      peer = makePeer(target.peerId);
    } catch (reason) {
      options.send({
        type: "liveFailed",
        peerId: target.peerId,
        error: errorOf(reason),
      });
      return;
    }
    peer.deviceId = target.deviceId;
    publishers.set(target.peerId, peer);
    const active = () =>
      publication === current && publishers.get(target.peerId) === peer;
    await (peer.work = peer.work.then(async () => {
      try {
        for (const track of current.stream.getTracks())
          if (track.kind === "video" ? target.picture : target.sound) {
            const sender = peer.connection.addTrack(track, current.stream);
            if (track.kind === "video") {
              // oxlint-disable-next-line no-await-in-loop -- Each track has its settings before the offer is made.
              await configureLiveVideo(
                sender,
                current.quality,
                current.frameRate
              );
              if (!active()) return;
              // oxlint-disable-next-line no-await-in-loop -- Each track has its settings before the offer is made.
              await preferLiveVideoCodec(
                present(
                  peer.connection
                    .getTransceivers()
                    .find((item) => item.sender === sender),
                  "The picture's way to the device"
                ),
                current.quality,
                current.frameRate
              );
              if (!active()) return;
            }
          }
        const offer = await peer.connection.createOffer();
        if (!active()) return;
        await peer.connection.setLocalDescription(offer);
        if (active())
          options.send({
            type: "liveSignal",
            peerId: target.peerId,
            signal: {
              description: {
                type: "offer",
                sdp: present(
                  peer.connection.localDescription,
                  "This device's offer"
                ).sdp,
              },
            },
          });
      } catch (reason) {
        if (active()) failPublisher(target.peerId, peer, reason);
      }
    }));
  };
  const negotiate = () => {
    negotiationTimer = undefined;
    let started = 0;
    for (const [id, target] of waiting) {
      if (negotiating >= 4) break;
      waiting.delete(id);
      negotiating++;
      started++;
      // oxlint-disable-next-line no-loop-func -- They are counted together.
      void startPublisher(target).finally(() => {
        negotiating--;
      });
    }
    if (waiting.size || started) negotiationTimer = setTimeout(negotiate, 100);
  };
  const closePublication = () => {
    generation++;
    if (preparingNativeId) {
      void couchApp
        ?.liveAudio?.({ op: "stop", id: preparingNativeId })
        .catch(ignore);
      preparingNativeId = undefined;
    }
    const current = publication;
    publication = undefined;
    clearTimeout(negotiationTimer);
    negotiationTimer = undefined;
    waiting.clear();
    for (const peer of publishers.values()) peer.connection.close();
    publishers.clear();
    if (current?.nativeAudioId)
      void couchApp
        ?.liveAudio?.({ op: "stop", id: current.nativeAudioId })
        .catch(ignore);
    if (current) {
      stopUpload(current);
      void current.audioFrames?.cancel().catch(ignore);
      stopTracks(current.capture);
      current.release?.();
    }
    options.published(null);
  };
  const end = async () => {
    const sourceId = publication?.source.id;
    closePublication();
    if (sourceId) await options.command({ type: "endLive", sourceId });
  };
  const leaving = () => {
    void end().catch(ignore);
  };
  const unsubscribeWindowClosed = couchApp?.onWindowClosed?.(leaving);
  window.addEventListener("pagehide", leaving);
  const stopUpload = (current: Publication, error?: Error) => {
    const { recorder, socket } = current;
    current.recorder = current.socket = undefined;
    current.stopAudio?.();
    current.stopAudio = undefined;
    if (recorder) {
      // oxlint-disable-next-line unicorn/prefer-add-event-listener -- It was set like this, and here it goes.
      recorder.ondataavailable = recorder.onerror = null;
      if (recorder.state !== "inactive") recorder.stop();
    }
    if (socket) {
      // oxlint-disable-next-line unicorn/prefer-add-event-listener -- They were set like this, and here they go.
      socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
      socket.close();
    }
    if (error && publication === current && current.uploadId) {
      options.send({
        type: "liveUploadFailed",
        sourceId: current.source.id,
        uploadId: current.uploadId,
        error: "What's shared doesn't arrive here.",
      });
      options.failed(error);
      if (current.source.audioDelivery === "pcm") current.uploadFailed = true;
    }
  };
  const startUpload = (current: Publication) => {
    try {
      if (current.nativeAudioId) {
        if (!options.uploadUrl || !current.uploadId)
          throw new Error("Sharing stopped. Start it again.");
        const id = current.nativeAudioId,
          uploadId = current.uploadId;
        current.stopAudio = () => {
          void nativeAudio({ op: "stop-upload", id, uploadId }).catch(ignore);
        };
        void nativeAudio({
          op: "upload",
          id,
          uploadId,
          url: options.uploadUrl(current.source.id, current.key, uploadId),
        })
          .then((format) => {
            if (
              format &&
              publication === current &&
              current.uploadId === uploadId
            ) {
              if (current.captureFormat)
                Object.assign(current.captureFormat, format);
              else current.captureFormat = format;
            }
          })
          .catch((reason: unknown) => {
            if (publication === current && current.uploadId === uploadId)
              stopUpload(
                current,
                reason instanceof Error ? reason : new Error(SOUND_STOPPED)
              );
          });
        return;
      }
      if (current.source.audioDelivery === "pcm") {
        if (!current.audioFrames || !options.uploadUrl || !current.uploadId)
          throw new Error("Sharing stopped. Start it again.");
        const frames = current.audioFrames;
        current.audioFrames = undefined;
        const uploadId = current.uploadId;
        current.stopAudio = uploadCaptureAudio(
          frames,
          options.uploadUrl(current.source.id, current.key, uploadId),
          (reason) => {
            if (publication === current && current.uploadId === uploadId)
              stopUpload(current, reason);
          }
        );
        return;
      }
      if (typeof MediaRecorder === "undefined")
        throw new Error(
          "This browser can't share to some of these devices. Try the Couch app."
        );
      const types = current.source.video
        ? ["video/webm;codecs=vp8,opus", "video/webm", "video/mp4"]
        : ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];
      const mimeType = types.find((type) =>
        MediaRecorder.isTypeSupported(type)
      );
      if (!mimeType)
        throw new Error(
          "This browser can't share to some of these devices. Try the Couch app."
        );
      const recording = {
        mimeType,
        audioBitsPerSecond: 192_000,
        videoBitsPerSecond: 5_000_000,
        videoKeyFrameIntervalDuration: 1000,
      };
      const recorder = (current.recorder = new MediaRecorder(
        current.stream,
        recording
      ));
      const socket = (current.socket = options.upload(
        current.source.id,
        current.key
      ));
      const active = () => current.socket === socket;
      recorder.ondataavailable = (event) => {
        if (
          !event.data.size ||
          !active() ||
          socket.readyState !== WebSocket.OPEN
        )
          return;
        if (socket.bufferedAmount + event.data.size > 4 * 1024 * 1024) {
          stopUpload(
            current,
            new Error(
              "Some devices can't get what you share. This connection is too slow for them, so share at a lower quality."
            )
          );
          return;
        }
        for (let at = 0; at < event.data.size; at += 64 * 1024)
          socket.send(event.data.slice(at, at + 64 * 1024));
      };
      // oxlint-disable-next-line unicorn/prefer-add-event-listener -- The end of the upload takes it away again.
      recorder.onerror = () => {
        if (active())
          stopUpload(
            current,
            new Error(
              "Some devices can't get what you share. Share it again if they should."
            )
          );
      };
      // oxlint-disable-next-line unicorn/prefer-add-event-listener -- The end of the upload takes it away again.
      socket.onopen = () => {
        if (!active()) return;
        try {
          recorder.start(250);
        } catch {
          stopUpload(
            current,
            new Error(
              "Some devices can't get what you share. Share it again if they should."
            )
          );
        }
      };
      // oxlint-disable-next-line unicorn/prefer-add-event-listener -- The end of the upload takes it away again.
      socket.onmessage = (event: MessageEvent<string>) => {
        if (!active()) return;
        try {
          const message = fieldsOf(JSON.parse(event.data));
          if (message.type === "error")
            stopUpload(
              current,
              new Error(
                typeof message.error === "string"
                  ? message.error
                  : "Some devices can't get what you share. Share it again if they should."
              )
            );
        } catch {
          stopUpload(
            current,
            new Error(
              "Some devices can't get what you share. Share it again if they should."
            )
          );
        }
      };
      // oxlint-disable-next-line unicorn/prefer-add-event-listener -- The end of the upload takes it away again.
      socket.onerror = () => {
        if (active())
          stopUpload(
            current,
            new Error(
              "Some devices can't get what you share. Share it again if they should."
            )
          );
      };
      // oxlint-disable-next-line unicorn/prefer-add-event-listener -- The end of the upload takes it away again.
      socket.onclose = () => {
        if (active()) stopUpload(current);
      };
    } catch (reason) {
      stopUpload(
        current,
        reason instanceof Error
          ? reason
          : new Error(
              "Some devices can't get what you share. Share it again if they should."
            )
      );
    }
  };
  const unsubscribeAudioError = couchApp?.onLiveAudioError?.((failure) => {
    const current = publication;
    if (!current || current.nativeAudioId !== failure.id) return;
    if (failure.uploadId) {
      if (current.uploadId === failure.uploadId)
        stopUpload(current, new Error(failure.error));
    } else {
      void end().catch(ignore);
      options.failed(new Error(failure.error));
    }
  });
  return {
    receive(
      message: Extract<
        ServerMessage,
        { type: "livePeers" | "liveSignal" | "liveIceServers" }
      >
    ) {
      if (closed) return;
      if (message.type === "liveIceServers") {
        options.iceServers = message.iceServers;
        return;
      }
      if (message.type === "liveSignal") {
        receiveSignal(message);
        return;
      }
      if (message.sourceId !== publication?.source.id) return;
      const uploadId = message.upload ? message.uploadId : undefined;
      if (publication.uploadId !== uploadId) {
        stopUpload(publication);
        publication.uploadId = uploadId;
        if (uploadId) startUpload(publication);
      }
      const wanted = new Set(message.peers.map((peer) => peer.peerId));
      for (const [id, peer] of publishers)
        if (!wanted.has(id)) {
          publishers.delete(id);
          peer.connection.close();
        }
      for (const id of waiting.keys()) if (!wanted.has(id)) waiting.delete(id);
      for (const target of message.peers)
        if (!publishers.has(target.peerId)) waiting.set(target.peerId, target);
      if (negotiationTimer === undefined && waiting.size) negotiate();
    },
    play(command: PlaybackCommand): boolean {
      if (closed) return false;
      if (command.type === "stop") closeReceiver();
      if (command.type !== "load") return false;
      closeReceiver();
      if (!command.liveSourceId || !command.livePeerId || !command.liveOutput)
        return false;
      const stream = new MediaStream();
      const current: Receiver = {
        peerId: command.livePeerId,
        load: command,
        stream,
      };
      receiver = current;
      attachStream(command, stream);
      try {
        const peer = (current.peer = makePeer(current.peerId));
        peer.connection.ontrack = (event) => {
          if (receiver !== current) {
            event.track.stop();
            return;
          }
          const { picture, sound } = present(
            command.liveOutput,
            "What to show of Live"
          );
          if (
            !(event.track.kind === "video"
              ? picture
              : event.track.kind === "audio" && sound)
          ) {
            event.track.stop();
            return;
          }
          const original = event.track;
          const attach = (track: MediaStreamTrack) => {
            if (receiver !== current) {
              track.stop();
              return;
            }
            if (!stream.getTracks().includes(track)) stream.addTrack(track);
            streamChanged(command.playbackId, stream);
          };
          let paced: VideoPacer | undefined;
          const pending =
            original.kind === "video"
              ? paceLiveVideo(
                  original,
                  () => {
                    if (receiver !== current) return;
                    if (paced) {
                      stream.removeTrack(paced.track);
                      current.pacers?.delete(paced);
                    }
                    attach(original);
                  },
                  (current.pacerController ??= new AbortController()).signal
                )
              : undefined;
          if (pending)
            void pending.then(
              (pacer) => {
                if (receiver !== current) {
                  pacer?.close();
                  original.stop();
                  return;
                }
                if (!pacer || pacer.track.readyState === "ended") {
                  attach(original);
                  return;
                }
                paced = pacer;
                (current.pacers ??= new Set()).add(pacer);
                attach(pacer.track);
              },
              () => attach(original)
            );
          else attach(original);
        };
        peer.connection.onconnectionstatechange = () => {
          if (receiver !== current) return;
          if (peer.connection.connectionState === "connected")
            clearTimeout(current.timeout);
          if (peer.connection.connectionState === "failed")
            failReceiver(current, new Error("The devices couldn't connect."));
        };
        current.timeout = setTimeout(
          () =>
            failReceiver(current, new Error("The devices couldn't connect.")),
          10_000
        );
      } catch (reason) {
        failReceiver(current, reason);
      }
      return true;
    },
    // oxlint-disable-next-line complexity -- Its steps belong together, and their order is the point.
    async audioInputs(live = false): Promise<AudioInput[]> {
      if (closed || starting || publication)
        throw new Error("Stop sharing before choosing another audio input.");
      starting = true;
      const attempt = ++generation;
      const release = holdAudioSession("capture");
      let probe: MediaStream | undefined;
      try {
        await couchApp?.prepareCapture?.({ kind: "microphone" });
        if (closed || attempt !== generation)
          throw new Error("Input selection was canceled.");
        const native = live
          ? ((await couchApp?.nativeAudioInputs?.()) ?? [])
          : [];
        let inputs: MediaDeviceInfo[] = [];
        try {
          const known = await navigator.mediaDevices.enumerateDevices();
          if (
            attempt === generation &&
            !known.some((it) => it.kind === "audioinput" && it.label)
          )
            probe = await navigator.mediaDevices
              .getUserMedia({ audio: true, video: false })
              .catch((reason: unknown) => {
                throw captureError(reason, "microphone");
              });
          inputs = probe
            ? await navigator.mediaDevices.enumerateDevices()
            : known;
        } catch (error) {
          if (!native.length) throw error;
        }
        if (closed || attempt !== generation)
          throw new Error("Input selection was canceled.");
        return [
          ...native.map((input) => ({
            deviceId: `native:${input.uid}`,
            label: `${input.name} · Native`,
            nativeChannels: input.channels,
          })),
          ...inputs.filter(
            (input) => input.kind === "audioinput" && input.deviceId
          ),
        ];
      } finally {
        if (probe) stopTracks(probe);
        release();
        if (!closed) await couchApp?.prepareCapture?.(null).catch(ignore);
        starting = false;
      }
    },
    // oxlint-disable-next-line complexity -- Its steps belong together, and their order is the point.
    async start(selection: LiveSelection): Promise<LiveSource> {
      if (closed)
        throw new Error("Couch isn't connected. Try again when it's back.");
      if (publication)
        throw new Error(
          "This device already shares something. Stop that first."
        );
      if (starting) throw new Error("Capture is already starting.");
      if (!navigator.mediaDevices)
        throw new Error("Live capture needs a secure Couch connection.");
      starting = true;
      const attempt = ++generation;
      let capture: MediaStream | undefined,
        captureFormat: AudioCaptureFormat | undefined,
        release: (() => void) | undefined;
      const requestedRate =
        selection.intent === "live" && selection.kind === "microphone"
          ? captureSampleRate(readCaptureRatePreference())
          : undefined;
      const sourceId = SecureRandom.uuidV4Unsafe();
      const nativeAudioId =
        selection.intent === "live" &&
        selection.kind === "microphone" &&
        couchApp?.liveAudio
          ? sourceId
          : undefined;
      try {
        const sound =
          selection.kind !== "screen" || selection.includeAudio !== false;
        if (nativeAudioId) {
          if (!selection.audioDeviceId)
            throw new Error("Choose a microphone or line-in first.");
          preparingNativeId = nativeAudioId;
          captureFormat = await nativeAudio({
            op: "prepare",
            id: nativeAudioId,
            deviceId: selection.audioDeviceId,
            sampleRate: requestedRate,
            ...(selection.audioDeviceId.startsWith("native:")
              ? {
                  bufferFrames: nativeInputBufferFrames(
                    readNativeInputBufferPreference()
                  ),
                  channelMap: selection.nativeChannelMap,
                }
              : {}),
          });
          if (
            requestedRate !== undefined &&
            captureFormat?.sampleRate !== requestedRate
          )
            throw new Error(
              "This sample rate doesn't work here. Choose Automatic."
            );
        } else if (couchApp?.prepareCapture)
          await couchApp.prepareCapture({
            kind: selection.kind,
            sourceId: selection.sourceId,
            audio: sound,
          });
        if (closed || attempt !== generation)
          throw new Error("Capture was canceled.");
        const quality = selection.videoQuality ?? "1080p";
        const frameRate = selection.videoFrameRate ?? defaultLiveFrameRate;
        const audio =
          selection.intent === "live"
            ? liveCaptureConstraints(requestedRate)
            : {
                echoCancellation: false,
                noiseSuppression: false,
                autoGainControl: false,
                ...(selection.kind !== "screen"
                  ? {
                      channelCount: { ideal: 2 },
                      sampleRate: { ideal: 48_000 },
                    }
                  : {}),
              };
        const video: MediaTrackConstraints =
          selection.kind === "system-audio"
            ? {
                width: { max: 320 },
                height: { max: 180 },
                frameRate: { max: 1 },
              }
            : {
                ...pictureConstraints(quality, frameRate),
                ...(selection.surface
                  ? { displaySurface: selection.surface }
                  : {}),
              };
        if (selection.kind === "microphone")
          release = holdAudioSession("capture");
        capture = nativeAudioId
          ? new MediaStream()
          : await (
              selection.kind === "microphone"
                ? navigator.mediaDevices.getUserMedia({
                    audio: {
                      ...audio,
                      ...(selection.audioDeviceId
                        ? { deviceId: { exact: selection.audioDeviceId } }
                        : {}),
                    },
                    video: false,
                  })
                : navigator.mediaDevices.getDisplayMedia({
                    video,
                    audio: sound && audio,
                  })
            ).catch((reason: unknown) => {
              throw captureError(reason, selection.kind);
            });
        if (closed || attempt !== generation)
          throw new Error("Capture was canceled.");
        const audioTracks = capture.getAudioTracks(),
          videoTracks =
            selection.kind === "screen" ? capture.getVideoTracks() : [];
        if (
          !nativeAudioId &&
          selection.kind !== "screen" &&
          !audioTracks.length
        )
          throw new Error(
            "There's no sound in what you chose. Choose something else, or allow Couch to hear this computer."
          );
        if (selection.kind === "screen" && !videoTracks.length)
          throw new Error(
            "There's no picture in what you chose. Choose something else."
          );
        for (const track of videoTracks) track.contentHint = "detail";
        const [soundTrack] = audioTracks;
        let audioFrames:
          | Awaited<ReturnType<typeof prepareCaptureAudio>>
          | undefined;
        if (
          !videoTracks.length &&
          soundTrack &&
          canCaptureAudio() &&
          options.uploadUrl
        ) {
          try {
            audioFrames = await prepareCaptureAudio(
              soundTrack,
              selection.intent === "live",
              requestedRate,
              (value) => {
                captureFormat = value;
              }
            );
          } catch (error) {
            if (selection.intent === "live") throw error;
          }
        }
        if (closed || attempt !== generation) {
          await audioFrames?.cancel().catch(ignore);
          throw new Error("Capture was canceled.");
        }
        if (selection.intent === "live" && !audioFrames && !nativeAudioId)
          throw new Error(
            "Live audio needs timestamped stereo capture on the Couch computer."
          );
        const label =
          selection.kind === "microphone"
            ? "Audio input"
            : selection.kind === "system-audio"
              ? "System audio"
              : "Screen";
        const source: LiveSource = {
          id: sourceId,
          deviceId: deviceId(),
          name: `${localDeviceName() ?? "This device"} · ${label}`,
          kind: selection.kind,
          audio: !!nativeAudioId || !!audioTracks.length,
          video: !!videoTracks.length,
          intent: selection.intent,
          ...(selection.intent === "live"
            ? { metadata: selection.metadata }
            : {}),
          ...(audioFrames || nativeAudioId
            ? { audioDelivery: "pcm" as const }
            : {}),
        };
        const uploadToken = Hex.encode(
          crypto.getRandomValues(new Uint8Array(32))
        );
        const current: Publication = {
          captureFormat,
          nativeAudioId,
          nativeMuted: false,
          source,
          capture,
          release,
          audioFrames,
          stream: new MediaStream([...audioTracks, ...videoTracks]),
          key: uploadToken,
          published: false,
          quality,
          frameRate,
          preview: new MediaStream(videoTracks),
          surface: selection.surface,
          since: Date.now(),
        };
        publication = current;
        preparingNativeId = undefined;
        for (const track of capture.getTracks())
          track.addEventListener(
            "ended",
            // oxlint-disable-next-line no-loop-func -- `publication` is read when the track ends, on purpose.
            () => {
              if (publication === current) void end().catch(ignore);
            },
            { once: true }
          );
        await options.command({
          type: "publishLive",
          sourceId: source.id,
          uploadToken,
          kind: selection.kind,
          name: source.name,
          audio: source.audio,
          video: source.video,
          intent: source.intent,
          audioDelivery: source.audioDelivery,
          metadata: source.metadata,
        });
        if (closed || attempt !== generation || publication !== current)
          throw new Error("Capture was canceled.");
        current.published = true;
        options.published(source);
        return source;
      } catch (reason) {
        const sharedId =
          attempt === generation ? publication?.source.id : undefined;
        if (capture) stopTracks(capture);
        release?.();
        if (nativeAudioId)
          void nativeAudio({ op: "stop", id: nativeAudioId }).catch(ignore);
        if (attempt === generation) closePublication();
        if (sharedId && !closed)
          void options
            .command({ type: "endLive", sourceId: sharedId })
            .catch(ignore);
        throw reason;
      } finally {
        if (!closed) await couchApp?.prepareCapture?.(null).catch(ignore);
        starting = false;
      }
    },
    end,
    sharing(): LiveSharing | null {
      const current = publication?.published ? publication : undefined;
      if (!current) return null;
      return {
        captureFormat: current.captureFormat,
        source: current.source,
        quality: current.quality,
        frameRate: current.frameRate,
        stream: current.preview,
        surface: current.surface,
        since: current.since,
        relay: options.iceServers.some((server) =>
          [server.urls].flat().some((url) => /^turns?:/u.test(url))
        ),
        muted: current.nativeAudioId
          ? !!current.nativeMuted
          : current.source.kind === "microphone" &&
            current.stream.getAudioTracks().every((track) => !track.enabled),
      };
    },
    setQuality: (quality: LiveVideoQuality) => setPicture({ quality }),
    setFrameRate: (frameRate: LiveVideoFrameRate) => setPicture({ frameRate }),
    async setCaptureInput(
      action:
        | Omit<Extract<LiveAudioAction, { op: "buffer" }>, "id">
        | Omit<Extract<LiveAudioAction, { op: "channels" }>, "id">
    ) {
      const current = publication;
      if (!current?.nativeAudioId) return;
      try {
        const format = await nativeAudio({
          ...action,
          id: current.nativeAudioId,
        });
        if (format && publication === current) current.captureFormat = format;
      } catch (error) {
        if (publication !== current) return;
        void end().catch(ignore);
        options.failed(
          error instanceof Error
            ? error
            : new Error(
                "The microphone or line-in didn't start again. Start sharing again."
              )
        );
      }
    },
    setMuted(muted: boolean) {
      const current = publication;
      if (current?.nativeAudioId) {
        current.nativeMuted = muted;
        void nativeAudio({
          op: "mute",
          id: current.nativeAudioId,
          muted,
        }).catch((reason: unknown) => {
          if (publication !== current) return;
          // oxlint-disable-next-line promise/no-nesting -- It goes on by itself, and nothing waits for it.
          void end().catch(ignore);
          options.failed(
            reason instanceof Error
              ? reason
              : new Error(
                  "Sharing stopped. Couch couldn't mute the microphone."
                )
          );
        });
      } else if (current?.source.kind === "microphone")
        for (const track of current.stream.getAudioTracks())
          track.enabled = !muted;
    },
    async routes(): Promise<Record<string, LiveRoute>> {
      const routes: Record<string, LiveRoute> = {};
      await Promise.all(
        [...publishers.values()].map(async (peer) => {
          const route =
            peer.deviceId && peer.connection.connectionState === "connected"
              ? routeOf(
                  await peer.connection
                    .getStats()
                    .catch((): RTCStatsReport => new Map())
                )
              : undefined;
          if (route && peer.deviceId) routes[peer.deviceId] = route;
        })
      );
      return routes;
    },
    observe(sources: LiveSource[]) {
      const source = sources.find(
        (shared) => shared.id === publication?.source.id
      );
      if (source && publication) publication.source = source;
      if (publication?.published && !source) {
        if (!starting && !publication.uploadFailed)
          options.failed(new Error("Sharing stopped. Start it again."));
        closePublication();
      }
    },
    close() {
      closed = true;
      window.removeEventListener("pagehide", leaving);
      unsubscribeWindowClosed?.();
      unsubscribeAudioError?.();
      closeReceiver();
      closePublication();
      void couchApp?.prepareCapture?.(null).catch(ignore);
    },
  };
}
