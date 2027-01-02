import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { constVoid } from "effect/Function";

import { present } from "../shared/present";
import { takeHelper } from "./helpers";
import { serve, type Listener } from "./http";

type Repack = {
  token: string;
  directory?: string;
  child?: ChildProcess;
  ready?: Promise<string>;
  exited?: Promise<void>;
  stopped: boolean;
  listed?: boolean;
  waiting: number;
};

const sweepMs = 5_000;

export function createRepacks(
  wanted: (playbackId: string) => boolean,
  helper = takeHelper
) {
  const repacks = new Map<string, Repack>();
  let listener: Promise<Listener> | undefined;
  let closed = false;

  const stop = (playbackId: string) => {
    const repack = repacks.get(playbackId);
    if (!repack) return;
    repacks.delete(playbackId);
    repack.stopped = true;
    repack.child?.kill("SIGKILL");
  };
  const sweep = setInterval(() => {
    for (const playbackId of repacks.keys())
      if (!wanted(playbackId)) stop(playbackId);
  }, sweepMs);
  sweep.unref();

  const respond = async (request: Request) => {
    const [token = "", file = ""] = new URL(request.url).pathname
      .split("/")
      .slice(1);
    const repack = [...repacks.values()].find((item) => item.token === token);
    if (
      !repack?.directory ||
      !/^(?:stream\.m3u8|segment-\d{9,}\.ts)$/u.test(file)
    )
      return new Response(null, { status: 404 });
    const body = await readFile(join(repack.directory, file)).catch(() => null);
    if (!body) return new Response(null, { status: 404 });
    return new Response(body, {
      headers: {
        "Content-Type": file.endsWith(".m3u8")
          ? "application/vnd.apple.mpegurl"
          : "video/mp2t",
        "Cache-Control": "no-store",
      },
    });
  };
  const origin = async () => {
    listener ??= serve({
      hostname: "127.0.0.1",
      port: 0,
      maxRequestBodySize: 0,
      fetch: (request) =>
        request.method === "GET"
          ? respond(request)
          : Promise.resolve(new Response(null, { status: 405 })),
      websocket: {
        maxPayload: 0,
        open: constVoid,
        message: constVoid,
        close: constVoid,
      },
    });
    const { port } = await listener;
    return `http://127.0.0.1:${port}`;
  };

  const run = async (repack: Repack, source: string) => {
    const ffmpeg = await helper("ffmpeg");
    const directory = await mkdtemp(join(tmpdir(), "couch-ts-repack-")).catch(
      (error: unknown) => {
        ffmpeg.release();
        throw error;
      }
    );
    if (repack.stopped) {
      ffmpeg.release();
      await rm(directory, { recursive: true, force: true });
      throw new Error("This channel stopped.");
    }
    repack.directory = directory;
    const child = (repack.child = spawn(
      ffmpeg.path,
      [
        "-hide_banner",
        "-nostdin",
        "-nostats",
        "-loglevel",
        "error",
        "-protocol_whitelist",
        "http,https,tcp,tls",
        "-i",
        source,
        "-map",
        "0:v?",
        "-map",
        "0:a?",
        "-c",
        "copy",
        "-f",
        "hls",
        "-hls_flags",
        "delete_segments",
        "-hls_segment_filename",
        "segment-%09d.ts",
        "stream.m3u8",
      ],
      { cwd: directory, stdio: "ignore" }
    ));
    child.once("error", constVoid);
    const exited = Promise.withResolvers<void>();
    child.once("close", () => exited.resolve());
    repack.exited = exited.promise.then(async () => {
      ffmpeg.release();
      for (const [playbackId, item] of repacks)
        if (item === repack) repacks.delete(playbackId);
      repack.stopped = true;
      await rm(directory, { recursive: true, force: true });
    });
    while (!repack.stopped) {
      // oxlint-disable-next-line no-await-in-loop -- looks again until the first part is there
      const playlist = await readFile(
        join(directory, "stream.m3u8"),
        "utf8"
      ).catch(() => "");
      if (playlist.includes("#EXTINF:")) {
        repack.listed = true;
        // oxlint-disable-next-line no-await-in-loop -- asked once, as the loop ends here
        return `${await origin()}/${repack.token}/stream.m3u8`;
      }
      // oxlint-disable-next-line no-await-in-loop -- looks again until the first part is there
      await sleep(250);
    }
    throw new Error("This channel didn't start. Try again.");
  };

  return {
    async playlist(playbackId: string, source: string, signal: AbortSignal) {
      if (closed) throw new Error("Couch is closing.");
      let repack = repacks.get(playbackId);
      if (!repack) {
        const created: Repack = {
          token: randomBytes(16).toString("hex"),
          stopped: false,
          waiting: 0,
        };
        repack = created;
        repacks.set(playbackId, created);
        created.ready = run(created, source);
        created.ready.catch(() => {
          if (repacks.get(playbackId) === created) stop(playbackId);
        });
      }
      repack.waiting++;
      try {
        const ready = present(repack.ready, "This channel's playlist");
        const canceled = Promise.withResolvers<never>();
        const cancel = () => canceled.reject(signal.reason);
        if (signal.aborted) cancel();
        signal.addEventListener("abort", cancel, { once: true });
        return await Promise.race([ready, canceled.promise]);
      } finally {
        if (
          !--repack.waiting &&
          !repack.listed &&
          repacks.get(playbackId) === repack
        )
          stop(playbackId);
      }
    },
    async close() {
      closed = true;
      clearInterval(sweep);
      const exits = [...repacks.values()].map((repack) => repack.exited);
      for (const playbackId of [...repacks.keys()]) stop(playbackId);
      await Promise.all([...exits, listener?.then((server) => server.stop())]);
    },
  };
}
