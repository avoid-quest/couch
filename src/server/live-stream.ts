import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { WebSocket, type RawData } from "ws";

import { takeHelper } from "./helpers";

export type LiveRendition = "av" | "audio" | "video";
type Stream = {
  directory?: string;
  child?: ChildProcessWithoutNullStreams;
  exited?: Promise<void>;
  setup?: Promise<void>;
  release?: () => void;
  socket?: WebSocket;
  timer?: ReturnType<typeof setInterval>;
  lastData: number;
  startedAt: number;
  polling: boolean;
  available: boolean;
  ended: boolean;
  ready: Promise<void>;
  resolve: () => void;
  reject: (error: Error) => void;
};

const uploadLimit = 4 * 1024 * 1024;
const timeoutMs = 30_000;

export function createLiveStreams(options: {
  ffmpeg?: () => Promise<string>;
  failed?: (sourceId: string, error: string) => void;
}) {
  const streams = new Map<string, Stream>();
  const cleaning = new Set<Promise<void>>();
  let closed = false;

  const dispose = (
    stream: Stream,
    error = new Error("This isn't shared anymore.")
  ) => {
    if (stream.ended) return;
    stream.ended = true;
    clearInterval(stream.timer);
    stream.reject(error);
    stream.child?.kill("SIGKILL");
    stream.socket?.resume();
    stream.socket?.close(1000, "Input stopped");
    const cleanup = (async () => {
      await stream.setup?.catch(() => {});
      await stream.exited;
      stream.release?.();
      if (stream.directory)
        await rm(stream.directory, { recursive: true, force: true });
    })();
    cleaning.add(cleanup);
    void cleanup.finally(() => cleaning.delete(cleanup)).catch(() => {});
  };
  const fail = (sourceId: string, stream: Stream, message: string) => {
    if (stream.ended) return;
    if (stream.socket?.readyState === WebSocket.OPEN)
      stream.socket.send(JSON.stringify({ type: "error", error: message }));
    dispose(stream, new Error(message));
    if (streams.get(sourceId) === stream) streams.delete(sourceId);
    options.failed?.(sourceId, message);
  };

  return {
    async start(
      sourceId: string,
      source: { audio: boolean; video: boolean },
      position = () => 0
    ) {
      if (closed || streams.has(sourceId))
        throw new Error("This is already shared, or has stopped.");
      if (!source.audio && !source.video)
        throw new Error("Choose an input with sound or picture.");
      const pending = Promise.withResolvers<void>();
      const stream: Stream = {
        lastData: Date.now(),
        startedAt: Date.now(),
        polling: false,
        available: false,
        ended: false,
        ready: pending.promise,
        resolve: pending.resolve,
        reject: pending.reject,
      };
      void stream.ready.catch(() => {});
      streams.set(sourceId, stream);
      stream.setup = (async () => {
        stream.directory = await mkdtemp(join(tmpdir(), "couch-live-stream-"));
        const ffmpeg = options.ffmpeg
          ? { path: await options.ffmpeg(), release() {} }
          : await takeHelper("ffmpeg");
        stream.release = ffmpeg.release;
        if (stream.ended) throw new Error("This isn't shared anymore.");
        const renditions: LiveRendition[] = source.video
          ? ["av", "audio", "video"]
          : ["av", "audio"];
        await Promise.all(
          renditions.map((rendition) =>
            mkdir(join(stream.directory!, rendition))
          )
        );
        if (stream.ended) throw new Error("This isn't shared anymore.");
        const offset = position();
        const outputs = renditions
          .map(
            (rendition) =>
              `[f=hls${rendition === "av" ? "" : `:select=${rendition === "audio" ? "a" : "v"}`}:output_ts_offset=${offset}:avoid_negative_ts=disabled:hls_segment_options=avoid_negative_ts=disabled:hls_time=1:hls_list_size=8:hls_delete_threshold=2:hls_flags=delete_segments+independent_segments+temp_file:hls_segment_filename=${rendition}/segment-%09d.ts]${rendition}/stream.m3u8`
          )
          .join("|");
        const child = (stream.child = spawn(
          ffmpeg.path,
          [
            "-hide_banner",
            "-nostdin",
            "-nostats",
            "-loglevel",
            "error",
            "-protocol_whitelist",
            "pipe",
            "-probesize",
            "1000000",
            "-analyzeduration",
            "1000000",
            "-i",
            "pipe:0",
            ...(source.audio
              ? []
              : ["-re", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo"]),
            ...(source.video
              ? [
                  "-map",
                  "0:v:0",
                  "-c:v",
                  "libx264",
                  "-preset",
                  "veryfast",
                  "-tune",
                  "zerolatency",
                  "-pix_fmt",
                  "yuv420p",
                  "-vf",
                  "pad=ceil(iw/2)*2:ceil(ih/2)*2",
                  "-fps_mode",
                  "vfr",
                  "-enc_time_base",
                  "demux",
                  "-threads",
                  "2",
                  "-force_key_frames",
                  "expr:gte(t,n_forced*1)",
                  "-sc_threshold",
                  "0",
                ]
              : ["-vn"]),
            "-map",
            source.audio ? "0:a:0" : "1:a:0",
            "-c:a",
            "aac",
            "-ar",
            "48000",
            "-ac",
            "2",
            "-b:a",
            "160k",
            "-sn",
            "-dn",
            ...(source.audio ? [] : ["-shortest"]),
            "-avoid_negative_ts",
            "disabled",
            "-f",
            "tee",
            outputs,
          ],
          { cwd: stream.directory, stdio: ["pipe", "pipe", "pipe"] }
        ));
        stream.exited = new Promise((resolve) =>
          child.once("close", () => resolve())
        );
        child.stdout.resume();
        child.stderr.resume();
        child.stdin.on("error", () =>
          fail(
            sourceId,
            stream,
            "Couch can't play what this device sends. Share it again."
          )
        );
        child.on("error", () =>
          fail(sourceId, stream, "What's shared doesn't arrive here.")
        );
        child.on("close", () =>
          fail(sourceId, stream, "What's shared doesn't arrive here.")
        );
        child.stdin.on("drain", () => {
          if (!stream.ended) stream.socket?.resume();
        });
        await new Promise<void>((resolve, reject) => {
          child.once("spawn", resolve);
          child.once("error", reject);
        });
        if (stream.ended) throw new Error("This isn't shared anymore.");
        stream.startedAt = stream.lastData = Date.now();
        stream.timer = setInterval(() => {
          if (stream.ended) return;
          if (Date.now() - stream.lastData > timeoutMs)
            return fail(
              sourceId,
              stream,
              "The device stopped sending. Share it again."
            );
          if (!stream.available && Date.now() - stream.startedAt > timeoutMs)
            return fail(sourceId, stream, "What's shared doesn't arrive here.");
          if (stream.available || stream.polling) return;
          stream.polling = true;
          void Promise.all(
            renditions.map((rendition) =>
              readFile(
                join(stream.directory!, rendition, "stream.m3u8"),
                "utf8"
              )
            )
          )
            .then(
              (playlists) => {
                if (
                  stream.ended ||
                  !playlists.every((playlist) => playlist.includes("#EXTINF:"))
                )
                  return;
                stream.available = true;
                stream.resolve();
                if (stream.socket?.readyState === WebSocket.OPEN)
                  stream.socket.send(JSON.stringify({ type: "ready" }));
              },
              () => {}
            )
            .finally(() => {
              stream.polling = false;
            });
        }, 250);
        stream.timer.unref();
      })();
      try {
        await Promise.race([stream.setup, stream.ready]);
      } catch (error) {
        fail(sourceId, stream, "What's shared doesn't arrive here.");
        throw error;
      }
    },
    has: (sourceId: string) => streams.has(sourceId),
    available: (sourceId: string) => !!streams.get(sourceId)?.available,
    fail(sourceId: string, message: string) {
      const stream = streams.get(sourceId);
      if (stream) fail(sourceId, stream, message);
    },
    accept(sourceId: string, socket: WebSocket) {
      const stream = streams.get(sourceId);
      if (!stream?.child || stream.ended || stream.socket) return false;
      stream.socket = socket;
      stream.startedAt = stream.lastData = Date.now();
      socket.on("message", (raw: RawData, binary: boolean) => {
        if (stream.ended) return;
        if (!binary)
          return fail(
            sourceId,
            stream,
            "Couch can't play what this device sends. Share it again."
          );
        const data = Array.isArray(raw)
          ? Buffer.concat(raw)
          : Buffer.isBuffer(raw)
            ? raw
            : Buffer.from(raw);
        if (!data.length) return;
        const input = stream.child!.stdin;
        if (data.length + input.writableLength > uploadLimit)
          return fail(
            sourceId,
            stream,
            "This is too much for Couch. Share it at a lower quality."
          );
        stream.lastData = Date.now();
        if (!input.write(data)) socket.pause();
      });
      socket.once("close", () =>
        fail(sourceId, stream, "The device stopped sharing this input.")
      );
      socket.once("error", () =>
        fail(sourceId, stream, "What's shared doesn't arrive here.")
      );
      return true;
    },
    async ready(sourceId: string, signal?: AbortSignal) {
      const stream = streams.get(sourceId);
      if (!stream || stream.ended)
        throw new Error("This isn't shared anymore.");
      if (!signal) return stream.ready;
      signal.throwIfAborted();
      await new Promise<void>((resolve, reject) => {
        // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- passes on the reason of who canceled, as it is
        const abort = () => reject(signal.reason);
        signal.addEventListener("abort", abort, { once: true });
        void stream.ready
          .then(resolve, reject)
          .finally(() => signal.removeEventListener("abort", abort));
      });
    },
    async response(
      sourceId: string,
      file: string,
      rendition: LiveRendition = "av"
    ) {
      const stream = streams.get(sourceId);
      if (
        !stream?.directory ||
        stream.ended ||
        !["av", "audio", "video"].includes(rendition) ||
        !/^(?:stream\.m3u8|segment-\d{9,}\.ts)$/u.test(file)
      )
        return new Response(null, { status: 404 });
      const body = await readFile(
        join(stream.directory, rendition, file)
      ).catch(() => null);
      if (!body || stream.ended) return new Response(null, { status: 404 });
      return new Response(body, {
        headers: {
          "Content-Type": file.endsWith(".m3u8")
            ? "application/vnd.apple.mpegurl"
            : "video/mp2t",
          "Cache-Control": "no-store",
        },
      });
    },
    end(sourceId: string) {
      const stream = streams.get(sourceId);
      if (!stream) return;
      streams.delete(sourceId);
      dispose(stream);
    },
    async close() {
      closed = true;
      for (const stream of streams.values()) dispose(stream);
      streams.clear();
      await Promise.all(cleaning);
    },
  };
}
