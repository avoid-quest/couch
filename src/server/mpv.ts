import { spawn, type ChildProcess } from "node:child_process";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

import type { CompressorSettings } from "@avoid.quest/media/effects";
import { Predicate } from "effect";

import { compressorFilter } from "../shared/compressor";
import { messageOf } from "../shared/message-of";
import type { PlaybackCommand, PlayerState } from "../shared/protocol";
import { toneFilter, type Tone } from "../shared/tone";
import { volumeFor } from "../shared/volume";
import { helper } from "./helpers";
import { logWarning } from "./log";

let nextSocketId = 0;
const mpvVolume = (volume: number) => volumeFor(3, volume);
const logMpv = (detail: string) => logWarning(`mpv: ${detail}`);

export function createMpv(report: (state: PlayerState) => void) {
  let child: ChildProcess | null = null;
  let generation = 0;
  let socket: Socket | null = null;
  let volume = 100;
  let compressor: CompressorSettings | undefined;
  let tone: Tone | undefined;
  let liveInput = false,
    filtersRejected = false,
    resuming = false;
  const audioFilter = () =>
    [
      ...(compressor?.enabled
        ? [`@couch-compressor:lavfi=[${compressorFilter(compressor)}]`]
        : []),
      ...(tone ? [`@couch-tone:lavfi=[${toneFilter(tone)}]`] : []),
    ].join(",");
  const applyFilters = () =>
    socket?.write(
      `${JSON.stringify({ command: ["af", "set", audioFilter()], request_id: 1 })}\n`
    );
  let state: PlayerState = {
    playbackId: null,
    status: "idle",
    position: 0,
    duration: null,
    volume,
    seekable: false,
    error: null,
  };
  let loaded = false,
    finished = false,
    paused = false,
    buffering = false,
    reportedAt = 0;
  const publish = (changes: Partial<PlayerState>, force = true) => {
    state = { ...state, ...changes, volume };
    state.buffering = state.status === "loading" && buffering;
    if (!force && performance.now() - reportedAt < 1000) return;
    reportedAt = performance.now();
    report(state);
  };
  const notStarted = (error: unknown) => {
    logMpv(messageOf(error));
    publish({
      status: "error",
      error: "This channel's player didn't start. Try again.",
    });
  };
  const status = () => {
    if (filtersRejected) return "error";
    if (!loaded) return "loading";
    if (paused) return "paused";
    return buffering ? "loading" : "playing";
  };
  const command = (...args: unknown[]) =>
    socket?.write(`${JSON.stringify({ command: args })}\n`);
  const quit = () => {
    generation++;
    const current = child;
    child = null;
    socket?.destroy();
    socket = null;
    current?.kill();
  };
  type Message = Record<string, unknown>;
  const resumed = ({ error }: Message, source: string) => {
    resuming = false;
    if (error !== "success") {
      loaded = false;
      publish({ status: "loading" });
      command("loadfile", source);
    }
    command("set_property", "pause", false);
  };
  const filtered = ({ error }: Message) => {
    const wereRejected = filtersRejected;
    filtersRejected = error !== "success";
    if (!filtersRejected && !wereRejected) return;
    publish({
      status: status(),
      error: filtersRejected
        ? "The compressor, Bass and Treble don't work with this channel. Turn them off and try again."
        : null,
    });
  };
  const ended = ({ reason, file_error: detail }: Message) => {
    finished = true;
    if (detail && typeof detail === "string") logMpv(detail);
    publish(
      reason === "eof"
        ? { status: "ended" }
        : {
            status: "error",
            error: "This channel can't play right now. Try again.",
          }
    );
  };
  const changed = ({ name, data }: Message) => {
    switch (name) {
      case "time-pos":
        if (typeof data === "number") publish({ position: data }, false);
        break;
      case "duration":
        publish({ duration: typeof data === "number" ? data : null });
        break;
      case "seekable":
        publish({ seekable: data === true });
        break;
      case "speed":
        if (typeof data === "number") publish({ speed: data });
        break;
      case "pause":
        paused = data === true;
        publish({ status: status() });
        break;
      case "paused-for-cache":
        buffering = data === true;
        publish({ status: status() });
        break;
      default:
    }
  };
  const attach = (
    process: ChildProcess,
    source: string,
    ipc: string,
    attempt = 0
  ) => {
    if (child !== process) return;
    const connection = connect(ipc);
    connection.once("error", () => {
      if (child !== process) return;
      if (attempt < 50)
        setTimeout(() => attach(process, source, ipc, attempt + 1), 100);
      else {
        quit();
        publish({
          status: "error",
          error: "This channel's player didn't start. Try again.",
        });
      }
    });
    connection.once("connect", () => {
      if (child !== process) {
        connection.destroy();
        return;
      }
      socket = connection;
      applyFilters();
      command("set_property", "volume", mpvVolume(volume));
      for (const [id, name] of [
        "time-pos",
        "duration",
        "pause",
        "paused-for-cache",
        "seekable",
        "speed",
      ].entries())
        command("observe_property", id, name);
      const messages = createInterface({ input: connection });
      messages.on("error", () => {
        if (child !== process || finished) return;
        quit();
        publish({
          status: "error",
          error: "This channel's player stopped. Try again.",
        });
      });
      messages.on("line", (line) => {
        let message: unknown;
        try {
          message = JSON.parse(line);
        } catch {
          return;
        }
        if (!Predicate.isObject(message) || child !== process || finished)
          return;
        if (message.request_id === 2 && resuming) resumed(message, source);
        if (message.request_id === 1 && message.error) filtered(message);
        if (message.event === "file-loaded") {
          loaded = true;
          publish({ status: status() });
        } else if (message.event === "end-file" && message.reason !== "stop")
          ended(message);
        else if (message.event === "property-change") changed(message);
      });
      command("loadfile", source);
    });
  };
  const launch = async (
    load: Extract<PlaybackCommand, { type: "load" }>,
    attempt: number,
    ipc: string,
    speed: number
  ) => {
    const isWanted = () =>
      generation === attempt && state.playbackId === load.playbackId;
    let path: string;
    try {
      path = await helper("mpv");
    } catch (error) {
      if (isWanted()) publish({ status: "error", error: messageOf(error) });
      return;
    }
    if (!isWanted()) return;
    let process: ChildProcess;
    try {
      process = spawn(
        path,
        [
          `--input-ipc-server=${ipc}`,
          "--no-config",
          "--no-terminal",
          "--no-input-default-bindings",
          ...(load.output?.picture === false
            ? ["--vid=no", "--force-window=no"]
            : ["--force-window=immediate", "--fullscreen"]),
          ...(load.output?.sound === false ? ["--aid=no"] : []),
          "--keep-open=no",
          "--idle=once",
          "--title=Couch",
          `--volume=${mpvVolume(volume)}`,
          `--speed=${speed}`,
          ...(audioFilter() ? [`--af=${audioFilter()}`] : []),
          ...(load.paused ? ["--pause"] : []),
          ...(load.startPosition ? [`--start=${load.startPosition}`] : []),
        ],
        { stdio: "ignore" }
      );
    } catch (error) {
      notStarted(error);
      return;
    }
    child = process;
    process.once("error", (error) => {
      if (child === process) notStarted(error);
    });
    process.once("exit", () => {
      if (child === process) {
        child = null;
        socket?.destroy();
        socket = null;
        if (!finished)
          publish({
            status: "error",
            error: "This channel's window was closed.",
          });
      }
    });
    attach(process, load.source, ipc);
  };
  const start = (message: Extract<PlaybackCommand, { type: "load" }>) => {
    quit();
    const attempt = generation;
    const name = `couch-mpv-${process.pid}-${++nextSocketId}`;
    const ipc =
      process.platform === "win32"
        ? `\\\\.\\pipe\\${name}`
        : join(tmpdir(), `${name}.sock`);
    liveInput = !!message.liveSourceId;
    compressor = liveInput ? undefined : message.compressor;
    tone = message.tone;
    filtersRejected = false;
    loaded = false;
    finished = false;
    paused = !!message.paused;
    buffering = false;
    const speed = message.preferences?.speed ?? 1;
    publish({
      playbackId: message.playbackId,
      status: "loading",
      position: message.startPosition ?? 0,
      duration: null,
      seekable: false,
      error: null,
      speed,
    });
    void launch(message, attempt, ipc, speed);
  };
  const pause = (isPaused: boolean) => {
    resuming =
      !isPaused && paused && !liveInput && loaded && state.duration === null;
    if (resuming)
      socket?.write(
        `${JSON.stringify({ command: ["get_property", "duration"], request_id: 2 })}\n`
      );
    else command("set_property", "pause", isPaused);
  };
  return {
    // oxlint-disable-next-line complexity -- a plain table: what mpv is told for each command
    send(message: PlaybackCommand) {
      if (
        message.type !== "load" &&
        "playbackId" in message &&
        message.playbackId !== state.playbackId
      )
        return;
      switch (message.type) {
        case "load":
          start(message);
          break;
        case "pause":
          pause(message.paused);
          break;
        case "audioPause":
          command("set_property", "pause", true);
          break;
        case "seek":
          command("seek", message.position, "absolute");
          break;
        case "speed":
          command("set_property", "speed", message.speed);
          break;
        case "compressor":
          if (!liveInput) {
            compressor = message.settings;
            applyFilters();
          }
          break;
        case "tone":
          tone = message.tone;
          applyFilters();
          break;
        case "volume":
          volume = message.volume;
          command("set_property", "volume", mpvVolume(volume));
          publish({});
          break;
        case "stop":
          quit();
          publish({
            playbackId: null,
            status: "idle",
            position: 0,
            duration: null,
            seekable: false,
            error: null,
          });
          break;
        case "addSubtitle":
        case "audioDelay":
        case "follow":
        case "fx":
        case "next":
        case "subtitleDelay":
        case "track":
          break;
      }
    },
    close: quit,
  };
}
