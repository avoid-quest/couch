import { spawn, type ChildProcess } from "node:child_process";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { PlaybackCommand, PlayerState } from "../shared/protocol";
import { helper } from "./helpers";
import type { CompressorSettings } from "@avoid.quest/media/effects";
import { compressorFilter } from "../shared/compressor";
import { toneFilter, type Tone } from "../shared/tone";
import { volumeFor } from "../shared/volume";

let nextSocketId = 0;
// mpv's volume v plays at gain (v/100)^3 (player/audio.c audio_get_gain).
const mpvVolume = (volume: number) => volumeFor(3, volume);
/** What a person reads names no error of mpv's: the log keeps it. */
const logMpv = (detail: string) => console.warn(`${new Date().toISOString()} mpv: ${detail}`);

// Channels Chromium can't decode (MPEG-2 video, AC-3/E-AC-3 or MP2 audio) play in a
// downloaded mpv on the Device that runs Core, driven over its JSON IPC (#644 ticket 1).
// Only Couch drives it, so mpv's own key bindings (arrows seek, q quits) are off.
// https://mpv.io/manual/stable/#json-ipc
export function createMpv(report: (state: PlayerState) => void) {
  let child: ChildProcess | null = null;
  let generation = 0;
  let socket: Socket | null = null;
  let volume = 100;
  let compressor: CompressorSettings | undefined;
  let tone: Tone | undefined;
  let liveInput = false,
    filtersRejected = false,
    // Play waits for mpv to say whether what it plays has an end (pause).
    resuming = false;
  const audioFilter = () =>
    [
      ...(compressor?.enabled ? [`@couch-compressor:lavfi=[${compressorFilter(compressor)}]`] : []),
      ...(tone ? [`@couch-tone:lavfi=[${toneFilter(tone)}]`] : []),
    ].join(",");
  const applyFilters = () =>
    socket?.write(`${JSON.stringify({ command: ["af", "set", audioFilter()], request_id: 1 })}\n`);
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
  const status = () => {
    if (filtersRejected) return "error";
    if (!loaded) return "loading";
    if (paused) return "paused";
    return buffering ? "loading" : "playing";
  };
  const command = (...args: unknown[]) => socket?.write(`${JSON.stringify({ command: args })}\n`);
  const quit = () => {
    generation++;
    const current = child;
    child = null;
    socket?.destroy();
    socket = null;
    current?.kill();
  };
  const attach = (process: ChildProcess, source: string, ipc: string, attempt = 0) => {
    if (child !== process) return;
    const connection = connect(ipc);
    connection.once("error", () => {
      if (child !== process) return;
      if (attempt < 50) setTimeout(() => attach(process, source, ipc, attempt + 1), 100);
      else {
        quit();
        publish({ status: "error", error: "This channel's player didn't start. Try again." });
      }
    });
    connection.once("connect", () => {
      if (child !== process) {
        connection.destroy();
        return;
      }
      socket = connection;
      applyFilters();
      // The volume may have changed since the launch: it's set again before the file loads.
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
        publish({ status: "error", error: "This channel's player stopped. Try again." });
      });
      messages.on("line", (line) => {
        let message: {
          event?: string;
          name?: string;
          data?: unknown;
          reason?: string;
          file_error?: string;
          request_id?: number;
          error?: string;
        };
        try {
          message = JSON.parse(line);
        } catch {
          return;
        }
        if (child !== process || finished) return;
        if (message.request_id === 2 && resuming) {
          resuming = false;
          // No duration: a live channel, which loads again at its live edge.
          if (message.error !== "success") {
            loaded = false;
            publish({ status: "loading" });
            command("loadfile", source);
          }
          command("set_property", "pause", false);
        }
        if (message.request_id === 1 && message.error) {
          const previouslyRejected = filtersRejected;
          filtersRejected = message.error !== "success";
          if (filtersRejected || previouslyRejected)
            publish({
              status: status(),
              error: filtersRejected
                ? "The compressor, Bass and Treble don't work with this channel. Turn them off and try again."
                : null,
            });
        }
        if (message.event === "file-loaded") {
          loaded = true;
          publish({ status: status() });
        } else if (message.event === "end-file" && message.reason !== "stop") {
          finished = true;
          if (message.file_error) logMpv(message.file_error);
          publish(
            message.reason === "eof"
              ? { status: "ended" }
              : {
                  status: "error",
                  error: "This channel can't play right now. Try again.",
                },
          );
        } else if (message.event === "property-change") {
          const { name, data } = message;
          if (name === "time-pos" && typeof data === "number") publish({ position: data }, false);
          else if (name === "duration")
            publish({ duration: typeof data === "number" ? data : null });
          else if (name === "seekable") publish({ seekable: data === true });
          else if (name === "speed" && typeof data === "number") publish({ speed: data });
          else if (name === "pause") {
            paused = data === true;
            publish({ status: status() });
          } else if (name === "paused-for-cache") {
            buffering = data === true;
            publish({ status: status() });
          }
        }
      });
      // Fast files can finish loading before the IPC socket exists. Start only
      // after subscribing, so file-loaded and end-file cannot be missed.
      command("loadfile", source);
    });
  };
  return {
    send(message: PlaybackCommand) {
      if (
        message.type !== "load" &&
        "playbackId" in message &&
        message.playbackId !== state.playbackId
      )
        return;
      switch (message.type) {
        case "load": {
          quit();
          const attempt = generation;
          // A retiring process can still own its socket until it exits.
          const name = `couch-mpv-${process.pid}-${++nextSocketId}`;
          const ipc =
            process.platform === "win32" ? `\\\\.\\pipe\\${name}` : join(tmpdir(), `${name}.sock`);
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
          const { playbackId } = message;
          void helper("mpv").then(
            (path) => {
              if (generation !== attempt || state.playbackId !== playbackId) return;
              const process = spawn(
                path,
                [
                  `--input-ipc-server=${ipc}`,
                  "--no-config",
                  "--no-terminal",
                  "--no-input-default-bindings",
                  ...(message.output?.picture === false
                    ? ["--vid=no", "--force-window=no"]
                    : ["--force-window=immediate", "--fullscreen"]),
                  ...(message.output?.sound === false ? ["--aid=no"] : []),
                  "--keep-open=no",
                  "--idle=once",
                  "--title=Couch",
                  `--volume=${mpvVolume(volume)}`,
                  `--speed=${speed}`,
                  ...(audioFilter() ? [`--af=${audioFilter()}`] : []),
                  ...(message.paused ? ["--pause"] : []),
                  ...(message.startPosition ? [`--start=${message.startPosition}`] : []),
                ],
                { stdio: "ignore" },
              );
              child = process;
              process.once("error", (error) => {
                if (child !== process) return;
                logMpv(error.message);
                publish({
                  status: "error",
                  error: "This channel's player didn't start. Try again.",
                });
              });
              process.once("exit", () => {
                if (child === process) {
                  child = null;
                  socket?.destroy();
                  socket = null;
                  if (!finished)
                    publish({ status: "error", error: "This channel's window was closed." });
                }
              });
              attach(process, message.source, ipc);
            },
            (error: Error) => {
              if (generation === attempt && state.playbackId === playbackId)
                publish({ status: "error", error: error.message });
            },
          );
          break;
        }
        case "pause":
          // A paused live channel resumes at its live edge, as the browser's player does (renderer.ts): it loads
          // again. One already playing carries on. Without a duration yet, mpv is asked whether there is one, since
          // a file's can still be on its way.
          resuming = !message.paused && paused && !liveInput && loaded && state.duration === null;
          if (resuming)
            socket?.write(
              `${JSON.stringify({ command: ["get_property", "duration"], request_id: 2 })}\n`,
            );
          else command("set_property", "pause", message.paused);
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
      }
    },
    close: quit,
  };
}
