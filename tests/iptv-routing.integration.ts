import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  copyFileSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import WebSocket from "ws";

import { checkHelper, helper, startHelpers } from "../src/server/helpers";
import { createHub } from "../src/server/hub";
import { openStore } from "../src/server/store";
import type {
  Action,
  ServerMessage,
  SessionState,
} from "../src/shared/protocol";
import { toneFilter } from "../src/shared/tone";
import { executableName, nodeExecutables } from "./executable.fixture";
import { resultOk } from "./hub-authority.fixture";
import {
  urlOf,
  textIn,
  bodyOf,
  present,
  closed,
  listening,
  statusOf,
} from "./values.fixture";
import { withState, type WholeMessage } from "./whole-state.fixture";

async function until(predicate: () => boolean, timeout = 3_000) {
  const deadline = Date.now() + timeout;
  while (!predicate()) {
    assert.ok(Date.now() < deadline, "Expected routing result.");
    await sleep(5);
  }
}

const master = (...codecs: string[]) =>
  [
    "#EXTM3U",
    ...codecs.flatMap((list, index) => [
      `#EXT-X-STREAM-INF:BANDWIDTH=${index + 1}000000,CODECS="${list}"`,
      `${index}.m3u8`,
    ]),
  ].join("\n");

const nativeRecords = (path: string) =>
  existsSync(path)
    ? readFileSync(path, "utf8")
        .split("\n")
        .slice(0, -1)
        .filter((line) => line.trim())
        .map(
          (line) =>
            JSON.parse(line) as { pid: number; source: string; filter?: string }
        )
    : [];

async function fixture(raw = false) {
  const directory = mkdtempSync(
    join(process.env.COUCH_DATA_DIR ?? tmpdir(), "iptv-routing-")
  );
  const databasePath = join(directory, "couch.sqlite"),
    remoteId = "r".repeat(43),
    hostId = "t".repeat(43),
    hostToken = "h".repeat(64);
  const store = openStore(databasePath, true),
    token = store.pair(remoteId, "Remote fixture");
  store.close();
  const playlists: Record<string, string> = {
    HEVC: master("hvc1.1.6.L93.B0,mp4a.40.2"),
    H264: master("avc1.42c01e,mp4a.40.2"),
    Alternative: master("hvc1.1.6.L93.B0,mp4a.40.2", "avc1.42c01e,mp4a.40.2"),
    MPEG2: master("mp4v.61,mp4a.40.2"),
    AC3: master("avc1.42c01e,ac-3"),
    EAC3: master("avc1.42c01e,ec-3"),
    HEVC_AC3: master("hvc1.1.6.L93.B0,ac-3"),
  };
  const binary = join(directory, "bin"),
    nativeLog = join(directory, "mpv.jsonl"),
    readyLog = join(directory, "mpv-ready"),
    originalPath = process.env.PATH;
  mkdirSync(binary);
  const executables = nodeExecutables(binary, { workers: true });
  const ffmpegPath = join(binary, executableName("ffmpeg")),
    mpvPath = join(binary, executableName("mpv"));
  writeFileSync(join(binary, "package.json"), '{"type":"commonjs"}\n');
  writeFileSync(nativeLog, "");
  writeFileSync(
    mpvPath,
    `#!${process.execPath}\n${[
      'const { appendFileSync, rmSync } = require("node:fs"), { createServer } = require("node:net");',
      'if (process.argv.includes("--version")) { console.log("mpv 0.40.0"); process.exit(); }',
      'const ipc = process.argv.find(arg => arg.startsWith("--input-ipc-server=")).split("=")[1]; rmSync(ipc, {force:true});',
      `const server = createServer(socket => {
        let pending = "";
        socket.on("data", bytes => {
          const lines = (pending + String(bytes)).split("\\n");
          pending = lines.pop();
          for (const line of lines) {
            const { command } = JSON.parse(line);
            if (command[0] !== "loadfile") continue;
            appendFileSync(${JSON.stringify(nativeLog)}, JSON.stringify({ pid: process.pid, source: command[1], filter: process.argv.find(arg => arg.startsWith("--af=")) }) + "\\n");
            appendFileSync(${JSON.stringify(readyLog)}, process.pid + "\\n");
          }
        });
        socket.on("error", () => {});
      }); server.listen(ipc);`,
      'process.on("SIGTERM", () => server.close(() => process.exit()));',
    ].join("\n")}\n`,
    { mode: 0o755 }
  );
  if (process.env.COUCH_TEST_FFMPEG)
    (process.platform === "win32" ? copyFileSync : symlinkSync)(
      process.env.COUCH_TEST_FFMPEG,
      ffmpegPath
    );
  else
    writeFileSync(
      ffmpegPath,
      `#!${process.execPath}\nif (process.argv.includes("-version")) console.log("ffmpeg version 7.0.0");\n`,
      { mode: 0o755 }
    );
  const streams: Record<string, Buffer> = {};
  if (raw) {
    assert.ok(
      process.env.COUCH_TEST_FFMPEG,
      "Set COUCH_TEST_FFMPEG to a real FFmpeg 7+ executable for raw TS fixtures."
    );
    for (const [name, video, audio] of [
      ["TS_HEVC", "libx265", "aac"],
      ["TS_H264", "libx264", "aac"],
      ["TS_MPEG2", "mpeg2video", "aac"],
      ["TS_AC3", "libx264", "ac3"],
      ["TS_EAC3", "libx264", "eac3"],
      ["TS_MP2", "libx264", "mp2"],
    ]) {
      streams[present(name)] = execFileSync(process.env.COUCH_TEST_FFMPEG, [
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=s=64x64:r=10",
        "-f",
        "lavfi",
        "-i",
        "anullsrc=r=48000:cl=stereo",
        "-t",
        "0.3",
        "-c:v",
        present(video),
        "-threads",
        "1",
        ...(video === "libx265"
          ? ["-x265-params", "pools=none:log-level=error"]
          : []),
        "-c:a",
        present(audio),
        "-f",
        "mpegts",
        "pipe:1",
      ]);
    }
  }
  process.env.PATH = `${binary}${delimiter}${originalPath ?? ""}`;
  const endless = raw ? ["TS_LIVE"] : [];
  const source = createServer((request, response) => {
    response.setHeader("Access-Control-Allow-Origin", "*");
    if (request.url === "/TS_LIVE.ts") {
      const channel = spawn(
        present(process.env.COUCH_TEST_FFMPEG),
        "-hide_banner -loglevel error -re -f lavfi -i color=s=64x64:r=10 -f lavfi -i sine=r=48000 -c:v libx264 -g 10 -threads 1 -c:a aac -f mpegts pipe:1".split(
          " "
        ),
        { stdio: ["ignore", "pipe", "ignore"] }
      );
      channel.stdout.pipe(response);
      response.once("close", () => channel.kill("SIGKILL"));
      return;
    }
    const body =
      request.url === "/channels.m3u"
        ? `#EXTM3U\n${[...Object.keys(playlists), ...Object.keys(streams), ...endless].map((name) => `#EXTINF:-1 tvg-id="${name}",${name}\n${origin}/${name}.${name in streams || endless.includes(name) ? "ts" : "m3u8"}`).join("\n")}\n`
        : (streams[request.url?.slice(1, -3) ?? ""] ??
          playlists[request.url?.slice(1, -5) ?? ""] ??
          "#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\n0.ts\n");
    response.end(body);
  });
  await listening(source);
  const address = source.address();
  assert.ok(address && typeof address === "object");
  const origin = `http://127.0.0.1:${address.port}`,
    originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    if (urlOf(input).startsWith("https://streamingcommunity")) {
      const response = new Response(
        '<div data-page="{&quot;component&quot;:&quot;Home&quot;,&quot;props&quot;:{}}"></div>'
      );
      Object.defineProperty(response, "url", { value: urlOf(input) });
      return response;
    }
    if (new URL(urlOf(input)).hostname === "api.github.com")
      return new Response("Offline helper fixture", { status: 503 });
    return originalFetch(input, init);
  };
  startHelpers(join(directory, "helpers"));
  const helpers = await Promise.allSettled([
    helper("ffmpeg"),
    checkHelper("mpv"),
  ]);
  assert.deepEqual(helpers[0], { status: "fulfilled", value: ffmpegPath });
  assert.deepEqual(helpers[1], { status: "fulfilled", value: mpvPath });
  const hub = await createHub({
    databasePath,
    hostToken,
    hostname: "127.0.0.1",
    port: Number(process.env.COUCH_PORT ?? 0),
  });
  const sockets: WebSocket[] = [];
  const connect = async (auth: string, id: string, sharing = false) => {
    const socket = new WebSocket(
      `${hub.origin.replace("http:", "ws:")}/api/ws?token=${auth}&device=${id}&audio=${Number(sharing)}&video=${Number(sharing)}`,
      { headers: { Origin: hub.origin } }
    );
    sockets.push(socket);
    const messages: WholeMessage[] = [];
    const pending = new Map<
      string,
      (message: Extract<ServerMessage, { type: "result" }>) => void
    >();
    let state: SessionState | undefined,
      sequence = 0;
    socket.on("message", (bytes) => {
      const message = withState(
        socket,
        JSON.parse(textIn(bytes)) as ServerMessage
      );
      messages.push(message);
      if (message.type === "state") state = message.state;
      if (message.type === "result") {
        pending.get(message.requestId)?.(message);
        pending.delete(message.requestId);
      }
    });
    await until(() => !!state);
    return {
      socket,
      messages,
      get state() {
        return present(state);
      },
      command: (action: Action) => {
        const { promise, resolve } =
          Promise.withResolvers<Extract<ServerMessage, { type: "result" }>>();
        const requestId = String(++sequence);
        pending.set(requestId, resolve);
        socket.send(JSON.stringify({ type: "command", requestId, action }));
        return promise;
      },
    };
  };
  const nativeLoads = () => nativeRecords(nativeLog);
  const nativeReady = () =>
    until(
      () =>
        existsSync(readyLog) &&
        readFileSync(readyLog, "utf8")
          .split("\n")
          .includes(String(nativeLoads().at(-1)?.pid))
    );
  const close = async () => {
    try {
      for (const socket of sockets) socket.terminate();
      await hub.close();
      await until(() =>
        nativeLoads().every(({ pid }) => {
          try {
            process.kill(pid, 0);
            return false;
          } catch (error) {
            return (error as NodeJS.ErrnoException).code === "ESRCH";
          }
        })
      );
    } finally {
      try {
        assert.deepEqual(
          await executables.close(),
          { children: [], workers: [] },
          "routing retires every fixture child and worker"
        );
      } finally {
        source.closeAllConnections();
        await closed(source);
        if (nativeLoads().length)
          rmSync(join(tmpdir(), `couch-mpv-${process.pid}.sock`), {
            force: true,
          });
        globalThis.fetch = originalFetch;
        if (originalPath === undefined) delete process.env.PATH;
        else process.env.PATH = originalPath;
        rmSync(directory, { recursive: true, force: true });
      }
    }
  };
  try {
    const host = await connect(hostToken, hostId),
      remote = await connect(token, remoteId);
    const api = (path: string, body?: unknown, auth = token) =>
      fetch(`${hub.origin}${path}`, {
        headers: {
          Authorization: `Bearer ${auth}`,
          "Content-Type": "application/json",
        },
        ...(body === undefined
          ? {}
          : { method: "POST", body: JSON.stringify(body) }),
      });
    const added = await api("/api/iptv/sources", {
      name: "Codec fixture",
      playlistUrl: `${origin}/channels.m3u`,
    });
    assert.equal(added.status, 201, JSON.stringify(await added.json()));
    const answer = await api("/api/iptv/guide");
    const { channels } = await bodyOf<{
      channels: { id: string; name: string }[];
    }>(answer);
    return {
      host,
      remote,
      hostId,
      remoteId,
      api,
      nativeLoads,
      nativeReady,
      add: (name: string, how: "queue" | "next") =>
        api(
          `/api/iptv/channels/${present(channels.find((channel) => channel.name === name)).id}/${how}`,
          {}
        ),
      play: (name: string, on: string | null = remoteId, auth = token) =>
        api(
          `/api/iptv/channels/${present(channels.find((channel) => channel.name === name)).id}/play${on ? `?on=${on}` : ""}`,
          {},
          auth
        ),
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}

const loads = (device: Awaited<ReturnType<typeof fixture>>["remote"]) =>
  device.messages.flatMap((message) =>
    message.type === "player" && message.command.type === "load"
      ? [message.command]
      : []
  );

async function started(
  f: Awaited<ReturnType<typeof fixture>>,
  name: string,
  timeout?: number
) {
  assert.equal(await statusOf(f.play(name)), 200);
  await until(() => loads(f.remote).length === 1, timeout);
  await until(
    () =>
      f.remote.state.player.playbackId ===
      present(loads(f.remote)[0]).playbackId
  );
  f.remote.socket.send(
    JSON.stringify({
      type: "player",
      state: {
        ...f.remote.state.player,
        speed: 1,
        buffering: false,
        status: "playing",
      },
    })
  );
  await until(() => f.remote.state.player.status === "playing");
}

for (const name of ["H264", "HEVC"]) {
  void test(
    `host joining playing remote ${name} takes its requested route`,
    { timeout: 15_000 },
    async () => {
      const f = await fixture();
      try {
        await started(f, name);
        const tone = { bass: 2, treble: -1 };
        await f.host.command({ type: "tone", deviceId: f.hostId, ...tone });
        await f.remote.command({
          type: "tone",
          deviceId: f.remoteId,
          bass: 6,
          treble: 0,
        });
        resultOk(
          await f.remote.command({
            type: "output",
            deviceId: f.hostId,
            picture: true,
          })
        );
        const native = process.platform === "linux" && name === "HEVC";
        await until(
          () => f.nativeLoads().length > 0 || loads(f.host).length > 0
        );
        assert.equal(f.nativeLoads().length, Number(native));
        assert.equal(loads(f.host).length, Number(!native));
        if (native) {
          await f.nativeReady();
          assert.ok(
            present(f.nativeLoads()[0]).filter?.includes(toneFilter(tone))
          );
        }
        await until(() => f.remote.state.outputs?.length === (native ? 1 : 2));
        assert.deepEqual(
          f.remote.state.outputs?.map((output) => output.deviceId),
          native ? [f.hostId] : [f.remoteId, f.hostId]
        );
      } finally {
        await f.close();
      }
    }
  );
}

void test(
  "remote-only HEVC can try its browser without starting the host",
  { timeout: 15_000 },
  async () => {
    const f = await fixture();
    try {
      for (const name of ["H264", "Alternative", "HEVC"]) {
        const before = loads(f.remote).length;
        assert.equal(await statusOf(f.play(name)), 200);
        await until(
          () =>
            f.remote.state.player.status === "error" ||
            loads(f.remote).length > before
        );
        assert.equal(f.remote.state.player.error, null);
        assert.equal(loads(f.remote).length, before + 1);
        assert.ok(
          present(loads(f.remote).at(-1)).source.endsWith(`/${name}.m3u8`)
        );
        assert.equal(present(loads(f.remote).at(-1)).mpv, undefined);
        await until(
          () =>
            f.remote.state.player.playbackId ===
            present(loads(f.remote).at(-1)).playbackId
        );
        assert.deepEqual(
          f.remote.state.outputs?.map((output) => output.deviceId),
          [f.remoteId]
        );
        assert.equal(loads(f.host).length, 0);
        assert.equal(f.nativeLoads().length, 0);
      }
      f.remote.socket.send(
        JSON.stringify({
          type: "player",
          state: {
            ...f.remote.state.player,
            speed: 1,
            buffering: false,
            status: "error",
            error: "Synthetic decoder refusal",
          },
        })
      );
      await until(
        () => f.remote.state.player.error === "Synthetic decoder refusal"
      );
      assert.deepEqual(
        f.remote.state.outputs?.map((output) => output.deviceId),
        [f.remoteId]
      );
      assert.equal(loads(f.host).length, 0);
      assert.equal(f.nativeLoads().length, 0);
    } finally {
      await f.close();
    }
  }
);

for (const raw of [false, true]) {
  const options = {
    timeout: 30_000,
    skip:
      raw && !process.env.COUCH_TEST_FFMPEG
        ? "Set COUCH_TEST_FFMPEG for real TS generation and probing."
        : false,
  };
  void test(
    `${raw ? "raw MPEG-TS" : "HLS"} preserves H264 and other native-codec routing on remote and host outputs`,
    options,
    async () => {
      const f = await fixture(raw);
      try {
        const native = raw
          ? ["TS_MPEG2", "TS_AC3", "TS_EAC3", "TS_MP2"]
          : ["MPEG2", "AC3", "EAC3", "HEVC_AC3"];
        const browser = raw ? ["TS_H264", "TS_HEVC"] : ["H264", "Alternative"];
        for (const name of browser) {
          const before = loads(f.remote).length;
          assert.equal(await statusOf(f.play(name)), 200);
          await until(
            () =>
              loads(f.remote).length > before ||
              f.remote.state.player.status === "error"
          );
          assert.equal(f.remote.state.player.error, null);
          assert.equal(
            present(loads(f.remote).at(-1)).mpegts,
            raw ? true : undefined
          );
          assert.equal(present(loads(f.remote).at(-1)).mpv, undefined);
        }
        for (const name of native) {
          assert.equal(await statusOf(f.play(name)), 200);
          await until(
            () =>
              f.remote.state.queue.find(
                (entry) => entry.id === f.remote.state.currentEntryId
              )?.title === name && f.remote.state.player.status === "error"
          );
          assert.match(
            present(f.remote.state.player.error),
            /plays only on Couch/u
          );
          assert.deepEqual(
            f.remote.state.outputs?.map((output) => output.deviceId),
            [f.remoteId]
          );
          assert.equal(loads(f.host).length, 0);
          assert.equal(f.nativeLoads().length, 0);
        }
        for (const name of raw
          ? ["TS_H264", "TS_HEVC", ...native]
          : ["H264", "Alternative", "HEVC", ...native]) {
          const nativeBefore = f.nativeLoads().length,
            browserBefore = loads(f.host).length;
          assert.equal(await statusOf(f.play(name, f.hostId)), 200);
          const nativeRoute =
            native.includes(name) ||
            (process.platform === "linux" &&
              ["HEVC", "TS_HEVC"].includes(name));
          await until(() =>
            nativeRoute
              ? f.nativeLoads().length > nativeBefore
              : loads(f.host).length > browserBefore
          );
          if (nativeRoute) {
            await f.nativeReady();
            assert.ok(
              present(f.nativeLoads().at(-1)).source.endsWith(
                `/${name}.${raw ? "ts" : "m3u8"}`
              )
            );
          }
          assert.equal(
            f.nativeLoads().length,
            nativeBefore + Number(nativeRoute)
          );
          assert.equal(
            loads(f.host).length,
            browserBefore + Number(!nativeRoute)
          );
          await until(() => f.remote.state.outputs?.[0]?.deviceId === f.hostId);
          assert.deepEqual(
            f.remote.state.outputs?.map((output) => output.deviceId),
            [f.hostId]
          );
        }
      } finally {
        await f.close();
      }
    }
  );
}

void test(
  "Play next moves up a channel that already waits",
  { timeout: 15_000 },
  async () => {
    const f = await fixture();
    try {
      await started(f, "H264");
      for (const [name, how] of [
        ["AC3", "queue"],
        ["EAC3", "queue"],
        ["EAC3", "next"],
        ["EAC3", "next"],
      ] as const)
        assert.equal(await statusOf(f.add(name, how)), 200);
      await until(
        () =>
          f.remote.state.queue.map((entry) => entry.title).join() ===
          "H264,EAC3,AC3"
      );
    } finally {
      await f.close();
    }
  }
);

void test(
  "Solo to the host resolves HEVC for the requested destination",
  { timeout: 15_000 },
  async () => {
    const f = await fixture();
    try {
      assert.equal(await statusOf(f.play("HEVC")), 200);
      await until(() => loads(f.remote).length === 1);
      await until(
        () =>
          f.remote.state.player.playbackId ===
          present(loads(f.remote)[0]).playbackId
      );
      f.remote.socket.send(
        JSON.stringify({
          type: "player",
          state: {
            ...f.remote.state.player,
            speed: 1,
            buffering: false,
            status: "playing",
          },
        })
      );
      await until(() => f.remote.state.player.status === "playing");
      resultOk(await f.remote.command({ type: "solo", deviceId: f.hostId }));
      await until(() => f.host.state.outputs?.[0]?.deviceId === f.hostId);
      if (process.platform === "linux") {
        await until(() => f.nativeLoads().length === 1);
        await f.nativeReady();
        assert.equal(loads(f.host).length, 0);
      } else await until(() => loads(f.host).length === 1);
    } finally {
      await f.close();
    }
  }
);

void test(
  "Move here of a raw MPEG-TS channel out of a group with a screen loads the raw channel",
  {
    timeout: 60_000,
    skip: process.env.COUCH_TEST_FFMPEG
      ? false
      : "Set COUCH_TEST_FFMPEG for a live raw TS channel.",
  },
  async () => {
    const f = await fixture(true);
    try {
      await started(f, "TS_LIVE", 20_000);
      assert.equal(present(loads(f.remote)[0]).mpegts, true);
      resultOk(
        await f.remote.command({
          type: "output",
          deviceId: f.hostId,
          picture: true,
        })
      );
      await until(() => loads(f.host).some((load) => load.hls), 20_000);
      const before = loads(f.remote).length;
      resultOk(await f.remote.command({ type: "solo", deviceId: f.remoteId }));
      await until(
        () =>
          loads(f.remote).length > before ||
          f.remote.state.player.status === "error",
        20_000
      );
      assert.equal(f.remote.state.player.error, null);
      const moved = present(loads(f.remote).at(-1));
      assert.equal(moved.mpegts, true);
      assert.equal(moved.hls, undefined);
    } finally {
      await f.close();
    }
  }
);
