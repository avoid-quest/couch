import { isCompressorPatch } from "@avoid.quest/media/effects";
import { Predicate } from "effect";

import { isDeviceSharing } from "../shared/device-sharing";
import type {
  LiveFailedMessage,
  LiveSignalMessage,
  LiveUploadFailedMessage,
} from "../shared/live-input";
import type { MediaCollection } from "../shared/media";
import { oneOf } from "../shared/one-of";
import { isPlayOn, isPlayOutput, type PlayOutput } from "../shared/play-on";
import type {
  Action,
  BehindMessage,
  ClientMessage,
  MediaTrack,
  PlayerState,
  QueueEntry,
} from "../shared/protocol";
import {
  isProviderId,
  maxCollectionIndex,
  providerForUrl,
} from "../shared/providers";
import { MAX_TONE } from "../shared/tone";
import { isVideoQuality } from "../shared/video-quality";
import { parseFxSettings } from "./fx";
import { safePlaybackError } from "./playback-log";

const isId = (value: unknown): value is string =>
  typeof value === "string" && /^[\w-]{1,80}$/u.test(value);
const optionalId = (value: unknown) => value === undefined || isId(value);
const toneStep = (value: unknown) =>
  typeof value === "number" &&
  Number.isInteger(value) &&
  Math.abs(value) <= MAX_TONE;
const number = (value: unknown, max: number): value is number =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= 0 &&
  value <= max;
const liveMetadata = (value: unknown) =>
  Predicate.isObject(value) &&
  Object.entries(value).every(
    ([key, text]) =>
      ["title", "description"].includes(key) &&
      typeof text === "string" &&
      text.length <= 200 &&
      !/[\u0000-\u001f\u007f]/u.test(text)
  );
const mediaShape = oneOf(["atom", "playlist"]);
const videoQuality = (value: unknown) =>
  value === undefined || isVideoQuality(value);
const playOutput = (value: unknown): value is PlayOutput =>
  isPlayOutput(value) && isId(value.deviceId);
const playOutputs = (value: unknown): value is PlayOutput[] =>
  Array.isArray(value) && value.every(playOutput) && isPlayOn(value);
const playOptions = (value: Record<string, unknown>) =>
  (value.playNow === undefined || typeof value.playNow === "boolean") &&
  (value.fromStart === undefined ||
    (value.playNow === true && typeof value.fromStart === "boolean")) &&
  (value.placement === undefined ||
    (value.placement === "next" && value.playNow !== true)) &&
  (value.deviceId === undefined ||
    (value.playNow === true && isId(value.deviceId))) &&
  (value.outputs === undefined ||
    (value.playNow === true &&
      value.deviceId === undefined &&
      playOutputs(value.outputs)));
const httpUrl = (value: unknown): value is string => {
  if (
    typeof value !== "string" ||
    value.length > 4096 ||
    /[\u0000-\u0020\u007f]/u.test(value)
  )
    return false;
  try {
    const url = new URL(value);
    return (
      ["http:", "https:"].includes(url.protocol) &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
};
const collectionLink = (value: unknown, provider: unknown) =>
  Predicate.isObject(value) &&
  httpUrl(value.url) &&
  providerForUrl(value.url) === provider &&
  typeof value.title === "string" &&
  value.title.length > 0 &&
  value.title.length <= 300 &&
  !/[\u0000-\u001f\u007f]/u.test(value.title);

export const validProviderCollection = (
  value: unknown,
  provider: unknown
): value is MediaCollection =>
  Predicate.isObject(value) &&
  collectionLink(value, provider) &&
  (value.parent === undefined || collectionLink(value.parent, provider)) &&
  (value.index === undefined ||
    (number(value.index, maxCollectionIndex) && Number.isInteger(value.index)));

function validEntry(value: unknown): value is QueueEntry {
  if (
    !Predicate.isObject(value) ||
    value.liveSourceId !== undefined ||
    !isId(value.id) ||
    typeof value.title !== "string" ||
    value.title.length > 200 ||
    !value.title.trim() ||
    typeof value.source !== "string" ||
    value.source.length > 4096
  )
    return false;
  if (
    value.kind !== undefined &&
    (value.kind !== "radio" || !httpUrl(value.source))
  )
    return false;
  try {
    const url = new URL(
      value.source.startsWith("web:") ? value.source.slice(4) : value.source
    );
    if (url.username || url.password) return false;
    return ["http:", "https:"].includes(url.protocol);
  } catch {
    return false;
  }
}

function validAction(value: unknown): value is Action {
  if (!Predicate.isObject(value)) return false;
  switch (value.type) {
    case "publishLive":
      return (
        isId(value.sourceId) &&
        typeof value.uploadToken === "string" &&
        /^[a-f0-9]{64}$/u.test(value.uploadToken) &&
        typeof value.kind === "string" &&
        ["microphone", "system-audio", "screen"].includes(value.kind) &&
        typeof value.audio === "boolean" &&
        typeof value.video === "boolean" &&
        (value.intent === undefined ||
          value.intent === "relaxed" ||
          value.intent === "live") &&
        (value.audioDelivery === undefined ||
          (value.audioDelivery === "pcm" &&
            value.audio === true &&
            value.video === false)) &&
        (value.intent !== "live" ||
          (value.audioDelivery === "pcm" &&
            value.audio === true &&
            value.video === false)) &&
        (value.metadata === undefined ||
          (value.intent === "live" && liveMetadata(value.metadata))) &&
        (value.kind === "screen"
          ? value.video === true
          : value.audio === true && value.video === false) &&
        (value.name === undefined ||
          (typeof value.name === "string" &&
            value.name.trim().length > 0 &&
            value.name.length <= 200 &&
            !/[\u0000-\u001f\u007f]/u.test(value.name)))
      );
    case "endLive":
      return isId(value.sourceId);
    case "updateLiveMetadata":
      return isId(value.sourceId) && liveMetadata(value.metadata);
    case "leave":
    case "selectPlayback":
      return isId(value.playbackId);
    case "removeLiveListener":
      return isId(value.playbackId) && isId(value.deviceId);
    case "playLive":
      return (
        isId(value.sourceId) &&
        playOptions({
          ...value,
          playNow: value.playNow === undefined ? true : value.playNow,
        }) &&
        (value.picture === undefined || typeof value.picture === "boolean") &&
        (value.sound === undefined || typeof value.sound === "boolean")
      );
    case "saveGroup":
      return (
        Predicate.isObject(value.group) &&
        isId(value.group.id) &&
        (value.group.name === undefined ||
          typeof value.group.name === "string") &&
        (value.group.outputs === undefined ||
          (playOutputs(value.group.outputs) && value.group.outputs.length > 1))
      );
    case "removeGroup":
      return isId(value.id);
    case "askEveryDevice":
      return typeof value.enabled === "boolean";
    case "inSync":
      return typeof value.inSync === "boolean" && optionalId(value.playbackId);
    case "compressor":
      return isId(value.playbackId) && isCompressorPatch(value.settings);
    case "fx":
      return (
        isId(value.playbackId) && parseFxSettings(value.settings) !== undefined
      );
    case "control":
    case "playsOn":
      return value.deviceId === null || isId(value.deviceId);
    case "text":
      return (
        isId(value.deviceId) &&
        isId(value.token) &&
        typeof value.text === "string" &&
        value.text.length <= 4096 &&
        !/[\u0000-\u001f\u007f]/u.test(value.text) &&
        (value.submit === undefined || typeof value.submit === "boolean")
      );
    case "navigate":
      return (
        (value.deviceId === undefined || isId(value.deviceId)) &&
        typeof value.key === "string" &&
        [
          "up",
          "down",
          "left",
          "right",
          "select",
          "menu",
          "back",
          "home",
          "info",
        ].includes(value.key)
      );
    case "enqueue":
      return validEntry(value.entry) && playOptions(value);
    case "enqueueRadio":
      return isId(value.stationId) && isId(value.entryId) && playOptions(value);
    case "enqueueProvider":
      return (
        isProviderId(value.provider) &&
        mediaShape(value.shape) &&
        httpUrl(value.url) &&
        playOptions(value) &&
        (value.playbackId === undefined ||
          (isId(value.playbackId) &&
            value.deviceId === undefined &&
            value.outputs === undefined)) &&
        videoQuality(value.quality) &&
        (value.collection === undefined ||
          (validProviderCollection(value.collection, value.provider) &&
            providerForUrl(value.url) === value.provider)) &&
        (value.title === undefined ||
          (typeof value.title === "string" &&
            value.title.length <= 200 &&
            !/[\u0000-\u001f\u007f]/u.test(value.title))) &&
        (value.thumbnail === undefined || httpUrl(value.thumbnail))
      );
    case "enqueueWeb":
      return (
        isId(value.entryId) &&
        httpUrl(value.url) &&
        playOptions(value) &&
        (value.title === undefined ||
          (typeof value.title === "string" &&
            value.title.length <= 200 &&
            !/[\u0000-\u001f\u007f]/u.test(value.title))) &&
        (value.thumbnail === undefined || httpUrl(value.thumbnail)) &&
        videoQuality(value.quality)
      );
    case "remove":
      return isId(value.entryId);
    case "restoreRemoved":
      return isId(value.token);
    case "unqueue":
      return (
        Array.isArray(value.entryIds) &&
        value.entryIds.length > 0 &&
        value.entryIds.length <= 500 &&
        value.entryIds.every(isId)
      );
    case "clearUpNext":
      return true;
    case "play":
      return (
        isId(value.entryId) &&
        (value.fromStart === undefined || typeof value.fromStart === "boolean")
      );
    case "move":
      return (
        isId(value.entryId) &&
        (value.beforeEntryId === null || isId(value.beforeEntryId))
      );
    case "pause":
      return isId(value.playbackId) && typeof value.paused === "boolean";
    case "seek":
      return (
        isId(value.playbackId) &&
        (value.relative === undefined || typeof value.relative === "boolean") &&
        number(
          value.relative === true && typeof value.position === "number"
            ? Math.abs(value.position)
            : value.position,
          365 * 24 * 60 * 60
        )
      );
    case "mute":
      return (
        typeof value.muted === "boolean" &&
        (value.deviceId === undefined || isId(value.deviceId))
      );
    case "volume":
      return (
        number(value.volume, 100) &&
        (value.deviceId === undefined || isId(value.deviceId)) &&
        (value.moving === undefined || value.moving === true)
      );
    case "tone":
      return (
        isId(value.deviceId) && toneStep(value.bass) && toneStep(value.treble)
      );
    case "preferences":
      return (
        isId(value.profileId) &&
        Predicate.isObject(value.preferences) &&
        Object.keys(value.preferences).some((key) =>
          [
            "audioLanguage",
            "subtitleLanguage",
            "subtitles",
            "speed",
            "autoplay",
          ].includes(key)
        ) &&
        (value.preferences.autoplay === undefined ||
          typeof value.preferences.autoplay === "boolean") &&
        [
          value.preferences.audioLanguage,
          value.preferences.subtitleLanguage,
        ].every(
          (language) =>
            language === undefined ||
            (typeof language === "string" &&
              /^(?:[a-zA-Z]{2,3})?$/u.test(language))
        ) &&
        (value.preferences.subtitles === undefined ||
          (typeof value.preferences.subtitles === "string" &&
            ["auto", "off"].includes(value.preferences.subtitles))) &&
        (value.preferences.speed === undefined ||
          (number(value.preferences.speed, 4) &&
            value.preferences.speed >= 0.25))
      );
    case "savePlaybackDefault":
      return (
        isId(value.profileId) &&
        isId(value.playbackId) &&
        typeof value.setting === "string" &&
        ["audio", "subtitles", "speed"].includes(value.setting)
      );
    case "track":
      return (
        isId(value.playbackId) &&
        (value.kind === "audio" || value.kind === "subtitle") &&
        typeof value.index === "number" &&
        Number.isInteger(value.index) &&
        value.index >= (value.kind === "subtitle" ? -1 : 0) &&
        value.index <= 1024
      );
    case "holdSpeed":
      return isId(value.playbackId) && typeof value.held === "boolean";
    case "speed":
      return (
        isId(value.playbackId) && number(value.speed, 4) && value.speed >= 0.25
      );
    case "audioDelay":
    case "subtitleDelay":
      return (
        isId(value.playbackId) &&
        typeof value.delay === "number" &&
        Number.isFinite(value.delay) &&
        Math.abs(value.delay) <= 60
      );
    case "videoQuality":
      return isId(value.playbackId) && isVideoQuality(value.quality);
    case "next":
      return isId(value.playbackId);
    case "stop":
      return value.playbackId === undefined || isId(value.playbackId);
    case "undoStop":
      return isId(value.stoppedId);
    case "sharing":
      return isDeviceSharing(value.sharing);
    case "screenQuality":
      return value.quality !== undefined && videoQuality(value.quality);
    case "solo":
      return isId(value.deviceId) && optionalId(value.playbackId);
    case "arrange":
      return playOutputs(value.outputs) && optionalId(value.playbackId);
    case "allSpeakers":
      return number(value.level, 100) && Number.isInteger(value.level);
    case "output":
      return (
        isId(value.deviceId) &&
        optionalId(value.playbackId) &&
        (value.picture === undefined || typeof value.picture === "boolean") &&
        (value.level === undefined || number(value.level, 100)) &&
        (value.delay === undefined || number(value.delay, 5000)) &&
        (value.picture !== undefined ||
          value.level !== undefined ||
          value.delay !== undefined)
      );
    default:
      return false;
  }
}

type Description = NonNullable<LiveSignalMessage["signal"]["description"]>;
type Candidate = NonNullable<LiveSignalMessage["signal"]["candidate"]>;
const liveDescription = (value: unknown): value is Description =>
  Predicate.isObject(value) &&
  (value.type === "offer" || value.type === "answer") &&
  typeof value.sdp === "string" &&
  value.sdp.length <= 32_768;
const candidateText = (value: unknown) =>
  value === undefined ||
  value === null ||
  (typeof value === "string" && value.length <= 256);
const liveCandidate = (value: unknown): value is Candidate =>
  Predicate.isObject(value) &&
  typeof value.candidate === "string" &&
  value.candidate.length <= 4096 &&
  candidateText(value.sdpMid) &&
  (value.sdpMLineIndex === undefined ||
    value.sdpMLineIndex === null ||
    (number(value.sdpMLineIndex, 255) &&
      Number.isInteger(value.sdpMLineIndex))) &&
  candidateText(value.usernameFragment);

function liveSignal(value: unknown): LiveSignalMessage["signal"] | null {
  if (!Predicate.isObject(value)) return null;
  const { description, candidate } = value;
  if (description !== undefined)
    return candidate === undefined && liveDescription(description)
      ? { description: { type: description.type, sdp: description.sdp } }
      : null;
  if (candidate === null) return { candidate };
  if (!liveCandidate(candidate)) return null;
  const { sdpMid, sdpMLineIndex, usernameFragment } = candidate;
  return {
    candidate: {
      candidate: candidate.candidate,
      ...(sdpMid === undefined ? {} : { sdpMid }),
      ...(sdpMLineIndex === undefined ? {} : { sdpMLineIndex }),
      ...(usernameFragment === undefined ? {} : { usernameFragment }),
    },
  };
}

export function parseLiveSignal(message: string): LiveSignalMessage | null {
  let value: unknown;
  try {
    value = JSON.parse(message);
  } catch {
    return null;
  }
  if (
    !Predicate.isObject(value) ||
    value.type !== "liveSignal" ||
    !isId(value.peerId)
  )
    return null;
  const signal = liveSignal(value.signal);
  return signal && { type: "liveSignal", peerId: value.peerId, signal };
}

export function parseLiveFailed(message: string): LiveFailedMessage | null {
  let value: unknown;
  try {
    value = JSON.parse(message);
  } catch {
    return null;
  }
  if (
    !Predicate.isObject(value) ||
    value.type !== "liveFailed" ||
    !isId(value.peerId) ||
    typeof value.error !== "string"
  )
    return null;
  return {
    type: "liveFailed",
    peerId: value.peerId,
    error: safePlaybackError(value.error),
  };
}

export function parseLiveUploadFailed(
  message: string
): LiveUploadFailedMessage | null {
  let value: unknown;
  try {
    value = JSON.parse(message);
  } catch {
    return null;
  }
  if (
    !Predicate.isObject(value) ||
    value.type !== "liveUploadFailed" ||
    !isId(value.sourceId) ||
    !isId(value.uploadId) ||
    typeof value.error !== "string"
  )
    return null;
  return {
    type: "liveUploadFailed",
    sourceId: value.sourceId,
    uploadId: value.uploadId,
    error: safePlaybackError(value.error),
  };
}

export function parseBehind(message: string): BehindMessage | null {
  let value: unknown;
  try {
    value = JSON.parse(message);
  } catch {
    return null;
  }
  if (
    !Predicate.isObject(value) ||
    value.type !== "behind" ||
    typeof value.picture !== "boolean" ||
    typeof value.sound !== "boolean"
  )
    return null;
  return { type: "behind", picture: value.picture, sound: value.sound };
}

const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const playerStatus = oneOf([
  "idle",
  "loading",
  "playing",
  "paused",
  "ended",
  "error",
]);
const trackKind = oneOf(["video", "audio", "subtitle"]);
const playerTimeline = (
  value: unknown
): value is NonNullable<PlayerState["timeline"]> =>
  Predicate.isObject(value) &&
  oneOf(["hls", "media", "unavailable"])(value.mapping) &&
  (value.error === undefined || typeof value.error === "string");
const mediaTrack = (value: unknown): value is MediaTrack =>
  Predicate.isObject(value) &&
  isId(value.id) &&
  Number.isInteger(value.index) &&
  trackKind(value.kind) &&
  typeof value.label === "string" &&
  typeof value.language === "string" &&
  typeof value.selected === "boolean";
export function parsePlayer(message: string): PlayerState | null {
  let value: unknown;
  try {
    value = JSON.parse(message);
  } catch {
    return null;
  }
  if (
    !Predicate.isObject(value) ||
    value.type !== "player" ||
    !Predicate.isObject(value.state)
  )
    return null;
  const {
    playbackId,
    status,
    buffering,
    position,
    duration,
    volume,
    seekable,
    error,
    broken,
    cantMix,
    speed,
    tracks,
    audioDelay,
    subtitleDelay = 0,
    timeline,
  } = value.state;
  if (
    !(playbackId === null || isId(playbackId)) ||
    !playerStatus(status) ||
    typeof buffering !== "boolean" ||
    !finite(position) ||
    !(duration === null || finite(duration)) ||
    !finite(volume) ||
    typeof seekable !== "boolean" ||
    !(error === null || typeof error === "string") ||
    !finite(speed) ||
    (audioDelay !== undefined && !finite(audioDelay)) ||
    !finite(subtitleDelay) ||
    (tracks !== undefined &&
      (!Array.isArray(tracks) ||
        tracks.length > 64 ||
        !tracks.every(mediaTrack))) ||
    (timeline !== undefined && !playerTimeline(timeline))
  )
    return null;
  return {
    playbackId,
    status,
    buffering,
    position,
    duration,
    volume,
    seekable,
    error: error === null ? null : safePlaybackError(error),
    ...(broken === true ? { broken } : {}),
    ...(cantMix === true ? { cantMix } : {}),
    speed,
    tracks: tracks?.map(({ id, index, kind, label, language, selected }) => ({
      id,
      index,
      kind,
      label: label.slice(0, 120),
      language: language.slice(0, 35),
      selected,
    })),
    audioDelay,
    subtitleDelay,
    ...(timeline === undefined
      ? {}
      : {
          timeline: {
            mapping: timeline.mapping,
            ...(timeline.error === undefined
              ? {}
              : { error: safePlaybackError(timeline.error) }),
          },
        }),
  };
}

export function parseCommand(message: string): ClientMessage {
  let value: unknown;
  try {
    value = JSON.parse(message);
  } catch {
    throw new Error("Invalid JSON command.");
  }
  if (
    !Predicate.isObject(value) ||
    value.type !== "command" ||
    !isId(value.requestId) ||
    !validAction(value.action) ||
    !(value.targetDeviceId === undefined || isId(value.targetDeviceId))
  )
    throw new Error("Couch can't play this.");
  const guard =
    value.targetDeviceId === undefined
      ? {}
      : { targetDeviceId: value.targetDeviceId };
  if (value.action.type === "videoQuality") {
    const { playbackId, quality } = value.action;
    return {
      type: "command",
      requestId: value.requestId,
      ...guard,
      action: { type: "videoQuality", playbackId, quality },
    };
  }
  if (value.action.type === "fx") {
    const settings = parseFxSettings(value.action.settings);
    if (settings)
      return {
        type: "command",
        requestId: value.requestId,
        ...guard,
        action: { type: "fx", playbackId: value.action.playbackId, settings },
      };
  }
  if (value.action.type === "saveGroup") {
    const { id, name, outputs } = value.action.group;
    return {
      type: "command",
      requestId: value.requestId,
      ...guard,
      action: {
        type: "saveGroup",
        group: {
          id,
          name,
          outputs: outputs?.map(({ deviceId, picture, sound }) => ({
            deviceId,
            picture,
            sound,
          })),
        },
      },
    };
  }
  if (value.action.type === "navigate")
    return {
      type: "command",
      requestId: value.requestId,
      ...guard,
      action: {
        type: "navigate",
        key: value.action.key,
        ...(value.action.deviceId === undefined
          ? {}
          : { deviceId: value.action.deviceId }),
      },
    };
  if (value.action.type === "enqueueProvider") {
    const {
      provider,
      url,
      shape,
      title,
      thumbnail,
      playNow,
      fromStart,
      quality,
      placement,
      collection,
      deviceId,
      outputs,
      playbackId,
    } = value.action;
    return {
      type: "command",
      requestId: value.requestId,
      ...guard,
      action: {
        type: "enqueueProvider",
        provider,
        url,
        shape,
        ...(title === undefined ? {} : { title }),
        ...(thumbnail === undefined ? {} : { thumbnail }),
        ...(collection === undefined
          ? {}
          : {
              collection: {
                title: collection.title,
                url: collection.url,
                ...(collection.index === undefined
                  ? {}
                  : { index: collection.index }),
                ...(collection.parent
                  ? {
                      parent: {
                        title: collection.parent.title,
                        url: collection.parent.url,
                      },
                    }
                  : {}),
              },
            }),
        ...(playNow === undefined ? {} : { playNow }),
        ...(fromStart === undefined ? {} : { fromStart }),
        ...(quality === undefined ? {} : { quality }),
        ...(placement === undefined ? {} : { placement }),
        ...(deviceId === undefined ? {} : { deviceId }),
        ...(outputs === undefined ? {} : { outputs }),
        ...(playbackId === undefined ? {} : { playbackId }),
      },
    };
  }
  if (value.action.type === "enqueue") {
    const { id, title, source, kind } = value.action.entry;
    return {
      type: "command",
      requestId: value.requestId,
      ...guard,
      action: {
        type: "enqueue",
        entry: { id, title, source, ...(kind ? { kind, endless: true } : {}) },
        ...(value.action.playNow === undefined
          ? {}
          : { playNow: value.action.playNow }),
        ...(value.action.placement === undefined
          ? {}
          : { placement: value.action.placement }),
        ...(value.action.deviceId === undefined
          ? {}
          : { deviceId: value.action.deviceId }),
        ...(value.action.outputs === undefined
          ? {}
          : { outputs: value.action.outputs }),
      },
    };
  }
  if (value.action.type === "preferences") {
    const { audioLanguage, subtitleLanguage, subtitles, speed, autoplay } =
      value.action.preferences;
    return {
      type: "command",
      requestId: value.requestId,
      ...guard,
      action: {
        type: "preferences",
        profileId: value.action.profileId,
        preferences: {
          ...(audioLanguage === undefined
            ? {}
            : { audioLanguage: audioLanguage.toLowerCase() }),
          ...(subtitleLanguage === undefined
            ? {}
            : { subtitleLanguage: subtitleLanguage.toLowerCase() }),
          ...(subtitles === undefined ? {} : { subtitles }),
          ...(speed === undefined ? {} : { speed }),
          ...(autoplay === undefined ? {} : { autoplay }),
        },
      },
    };
  }
  if (value.action.type === "savePlaybackDefault") {
    const { profileId, playbackId, setting } = value.action;
    return {
      type: "command",
      requestId: value.requestId,
      ...guard,
      action: { type: "savePlaybackDefault", profileId, playbackId, setting },
    };
  }
  return {
    type: "command",
    requestId: value.requestId,
    ...guard,
    action: value.action,
  };
}
