import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import {
  AudioCodec,
  Identity,
  PlayerCommand,
  Roles,
  SendspinClient,
  serverNowUs,
} from "@sonn-audio/node-sendspin";
import WebSocket from "ws";

import { deviceId, loadDeviceId } from "../src/client/session/device-id";
import { helper, startHelpers } from "../src/server/helpers";
import { createHub } from "../src/server/hub";
import { openStore } from "../src/server/store";
import type {
  Action,
  PlaybackCommand,
  PlayerState,
  ServerMessage,
  SessionState,
} from "../src/shared/protocol";
import { aliveMessage } from "../src/shared/protocol";
import { executableName, nodeExecutables } from "./executable.fixture";
import { resultOk } from "./hub-authority.fixture";
import { present } from "./values.fixture";
import { withState, type WholeMessage } from "./whole-state.fixture";

export async function until(predicate: () => boolean) {
  const deadline = Date.now() + 15_000;
  while (!predicate()) {
    if (Date.now() > deadline)
      throw new Error("Expected live playback state was not published.");
    await sleep(10);
  }
}

export async function atOnce(
  page: { ask: () => Promise<void> },
  predicate: () => boolean
) {
  for (let answers = 0; !predicate(); answers++) {
    if (answers === 20)
      throw new Error("Core told this page nothing of it at once.");
    await page.ask();
  }
}

export async function liveFixture({
  local = false,
  media,
  extraDevices = 0,
  receiverQuery = "",
}: {
  local?: boolean;
  media?: { ffmpeg: string; recording: Uint8Array };
  extraDevices?: number;
  receiverQuery?: string;
} = {}) {
  const fetchLocal = globalThis.fetch;
  const previousPath = process.env.PATH;
  const realFfmpeg =
    media &&
    (/[\\/]/u.test(media.ffmpeg)
      ? resolve(media.ffmpeg)
      : (previousPath ?? "")
          .split(delimiter)
          .map((path) => join(path, executableName(media.ffmpeg)))
          .find(existsSync));
  if (media) assert.ok(realFfmpeg, "the real media fixture requires FFmpeg");
  const directory = mkdtempSync(join(tmpdir(), "couch-live-input-")),
    databasePath = join(directory, "couch.sqlite");
  const encoderLog = join(directory, "encoders"),
    executable = join(directory, executableName("ffmpeg"));
  const executables = nodeExecutables(directory, {
    workers: true,
    ...(media
      ? {
          native: {
            path: executable,
            target: present(realFfmpeg),
            log: encoderLog,
          },
        }
      : {}),
  });
  let hub!: Awaited<ReturnType<typeof createHub>>;
  const sockets: WebSocket[] = [],
    speakers: SendspinClient[] = [],
    chunks: number[] = [],
    captures: ChildProcess[] = [];
  const close = async () => {
    let forced!: Awaited<ReturnType<typeof executables.close>>;
    try {
      await Promise.all(
        captures.map(async (capture) => {
          if (capture.exitCode !== null || capture.signalCode !== null) return;
          const ended = once(capture, "close");
          capture.kill("SIGKILL");
          await ended;
        })
      );
      await Promise.all(speakers.map((speaker) => speaker.disconnect()));
    } finally {
      try {
        await hub?.close();
      } finally {
        for (const socket of sockets) socket.terminate();
        try {
          forced = await executables.close();
        } finally {
          if (previousPath === undefined) delete process.env.PATH;
          else process.env.PATH = previousPath;
          globalThis.fetch = fetchLocal;
          rmSync(directory, { recursive: true, force: true });
        }
      }
    }
    return forced;
  };
  try {
    globalThis.fetch = ((input, init) =>
      /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::|\/)/u.test(String(input))
        ? fetchLocal(input, init)
        : Promise.resolve(new Response(""))) as typeof fetch;
    writeFileSync(
      executable,
      `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
if (process.argv.includes('-version')) { console.log('ffmpeg version 9.0.2'); process.exit(0); }
// Each capture chunk becomes the next segment; the playlist lists the newest four.
if (process.argv.includes('pipe:0') && process.argv.at(-1) !== 'pipe:1') {
  const playlists = process.argv.at(-1).split('|').map(output => output.slice(output.indexOf(']') + 1));
  let n = 0;
  process.stdin.on('data', () => {
    const name = index => 'segment-' + String(index).padStart(9, '0') + '.ts', first = Math.max(0, n - 3);
    const lines = ['#EXTM3U', '#EXT-X-TARGETDURATION:1', '#EXT-X-MEDIA-SEQUENCE:' + first];
    for (let index = first; index <= n; index++) lines.push('#EXTINF:1,', name(index));
    for (const playlist of playlists) {
      fs.writeFileSync(path.join(path.dirname(playlist), name(n)), 'fixture segment');
      fs.writeFileSync(playlist + '.tmp', lines.join('\\n') + '\\n');
      fs.renameSync(playlist + '.tmp', playlist);
    }
    n++;
  });
}
else if (!process.argv.includes('pipe:0') && process.argv.includes('s16le')) {
  process.stderr.write('[Parsed_ashowinfo_0] n:0 pts:0 pts_time:0\\n');
  setInterval(() => fs.writeSync(3, Buffer.alloc(19200)), 100);
}
process.stdin.resume();
setInterval(() => {}, 1000);
`,
      { mode: 0o755 }
    );
    process.env.PATH = `${directory}${delimiter}${previousPath ?? ""}`;
    startHelpers(join(directory, "helpers"));
    await Promise.allSettled([helper("ffmpeg")]);
    const store = openStore(databasePath, true);
    const hostIdentity = {
      id: Identity.generate().peerId,
      token: "h".repeat(64),
    };
    let identities: { key: Identity; id: string; token: string }[];
    try {
      identities = [
        "Publisher",
        "Receiver",
        "Other",
        ...Array.from({ length: extraDevices }, (_, i) => `Late ${i + 1}`),
      ].map((name) => {
        const key = Identity.generate(),
          id = key.peerId;
        return { key, id, token: store.pair(id, name) };
      });
      if (local) {
        await loadDeviceId();
        identities.push({
          key: Identity.generate(),
          id: deviceId(),
          token: store.pair(deviceId(), "Local"),
        });
      }
    } finally {
      store.close();
    }
    const hubOptions = {
      databasePath,
      hostToken: "h".repeat(64),
      hostname: "127.0.0.1",
      port: 0,
      advertisedUrls: ["https://receiver.example"],
    };
    hub = await createHub(hubOptions);
    async function connect(index: number, sharing = "", secure = false) {
      const identity = index === -1 ? hostIdentity : present(identities[index]);
      const socket = new WebSocket(
        `${hub.origin.replace("http:", "ws:")}/api/ws?token=${identity.token}&device=${identity.id}${sharing}`,
        {
          headers: { Origin: secure ? "https://receiver.example" : hub.origin },
        }
      );
      sockets.push(socket);
      const messages: WholeMessage[] = [],
        pending = new Map<
          string,
          (message: Extract<ServerMessage, { type: "result" }>) => void
        >();
      let state: SessionState | undefined,
        sequence = 0;
      const ready = Promise.withResolvers<void>();
      socket.once("error", ready.reject);
      socket.onmessage = (event) => {
        const message = withState(
          socket,
          JSON.parse(String(event.data)) as ServerMessage
        );
        messages.push(message);
        if (message.type === "state") {
          state = message.state;
          ready.resolve();
        }
        if (message.type === "result") {
          pending.get(message.requestId)?.(message);
          pending.delete(message.requestId);
        }
      };
      await ready.promise;
      return {
        socket,
        messages,
        id: identity.id,
        report: (player: Partial<PlayerState> = {}) =>
          socket.send(
            JSON.stringify({
              type: "player",
              state: {
                ...present(state).player,
                status: "playing",
                speed: 1,
                buffering: false,
                ...player,
              },
            })
          ),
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
        ask: () => {
          const { promise, resolve } = Promise.withResolvers<void>();
          const answered = (data: unknown) => {
            if (String(data) !== aliveMessage) return;
            socket.off("message", answered);
            resolve();
          };
          socket.on("message", answered);
          socket.send(aliveMessage);
          return promise;
        },
        load: () => {
          const message = messages.findLast(
            (message) =>
              message.type === "player" && message.command.type === "load"
          );
          return message?.type === "player"
            ? (message.command as Extract<PlaybackCommand, { type: "load" }>)
            : undefined;
        },
      };
    }
    const publisher = await connect(0),
      receiver = await connect(1, receiverQuery);
    const uploadUrl = (sourceId: string, key: string, device = 0) =>
      `${hub.origin.replace("http:", "ws:")}/api/live/upload?${new URLSearchParams({ sourceId, key, token: device === -1 ? hostIdentity.token : present(identities[device]).token })}`;
    const uploadToken = "1".repeat(64);
    const uploads = new Map<string, WebSocket>();
    const uploadStarts: { sourceId: string; at: number }[] = [];
    const answerUploads = (client: { socket: WebSocket }, device = 0) => {
      const mine = new Set<WebSocket>();
      client.socket.on("message", (data) => {
        const message = JSON.parse(String(data)) as ServerMessage;
        if (message.type !== "livePeers") return;
        const open = uploads.get(message.sourceId);
        if (message.upload && !open) {
          const upload = new WebSocket(
            uploadUrl(message.sourceId, uploadToken, device),
            {
              headers: { Origin: hub.origin },
            }
          );
          sockets.push(upload);
          mine.add(upload);
          uploads.set(message.sourceId, upload);
          upload.once("open", () => {
            uploadStarts.push({
              sourceId: message.sourceId,
              at: performance.now(),
            });
            if (!media) {
              upload.send(Buffer.from("fixture capture"));
              return;
            }
            const capture = spawn(present(realFfmpeg), [
              "-hide_banner",
              "-loglevel",
              "error",
              "-re",
              "-i",
              "pipe:0",
              "-c",
              "copy",
              "-f",
              "webm",
              "-cluster_time_limit",
              "250",
              "pipe:1",
            ]);
            captures.push(capture);
            capture.stderr.resume();
            capture.stdin.on("error", () => {});
            capture.stdin.end(media.recording);
            capture.stdout.on("data", (bytes: Buffer) => {
              if (upload.readyState !== WebSocket.OPEN) return;
              for (let at = 0; at < bytes.length; at += 16_384)
                upload.send(bytes.subarray(at, at + 16_384));
            });
            upload.once("close", () => capture.kill("SIGKILL"));
          });
          upload.once("close", () => {
            if (uploads.get(message.sourceId) === upload)
              uploads.delete(message.sourceId);
          });
          upload.on("error", () => {});
        } else if (!message.upload && open) {
          uploads.delete(message.sourceId);
          open.close();
        }
      });
      return {
        terminate: () => {
          for (const upload of mine) upload.terminate();
        },
      };
    };
    answerUploads(publisher);
    const streamCapture = async (
      client: { messages: WholeMessage[] },
      sourceId: string,
      device = 0,
      sample?: (position: number, channel: number) => number,
      { sampleRate = 48000, channels = 2 } = {}
    ) => {
      await until(() =>
        client.messages.some(
          (message) =>
            message.type === "livePeers" &&
            message.sourceId === sourceId &&
            message.upload
        )
      );
      const demand = client.messages.findLast(
        (message) =>
          message.type === "livePeers" && message.sourceId === sourceId
      );
      const url = new URL(uploadUrl(sourceId, uploadToken, device));
      if (demand?.type === "livePeers" && demand.uploadId)
        url.searchParams.set("uploadId", demand.uploadId);
      const upload = new WebSocket(url, { headers: { Origin: hub.origin } });
      sockets.push(upload);
      upload.on("error", () => {});
      const ready = Promise.withResolvers();
      upload.once("open", ready.resolve);
      await ready.promise;
      upload.send(
        JSON.stringify({
          type: "start",
          generation: crypto.randomUUID(),
          offsetUs: 0,
          rttUs: 0,
        })
      );
      let sequence = 0;
      const origin = serverNowUs();
      const frames = sampleRate / 100;
      const timer = setInterval(() => {
        if (upload.readyState !== WebSocket.OPEN) return;
        for (; origin + (sequence + 1) * 10_000 <= serverNowUs(); sequence++) {
          const frame = Buffer.alloc(40 + frames * channels * 4);
          frame.writeUInt32LE(0x31414343, 0);
          frame.writeUInt8(channels, 4);
          frame.writeUInt8(1, 5);
          frame.writeUInt16LE(40, 6);
          frame.writeUInt32LE(sampleRate, 8);
          frame.writeUInt32LE(sequence, 12);
          frame.writeBigUInt64LE(BigInt(sequence * frames), 16);
          frame.writeBigInt64LE(BigInt(origin + sequence * 10_000), 24);
          frame.writeUInt32LE(frames, 32);
          if (sample)
            for (let i = 0; i < frames * channels; i++)
              frame.writeFloatLE(
                sample(
                  sequence * frames + Math.floor(i / channels),
                  i % channels
                ),
                40 + i * 4
              );
          upload.send(frame);
        }
      }, 5);
      timer.unref();
      upload.once("close", () => clearInterval(timer));
      return {
        origin,
        upload,
        pause: () => clearInterval(timer),
        stop: async () => {
          clearInterval(timer);
          if (upload.readyState === WebSocket.CLOSED) return;
          const closed = once(upload, "close");
          upload.close();
          await closed;
        },
      };
    };
    return {
      get hub() {
        return hub;
      },
      publisher,
      receiver,
      connect,
      identities,
      databasePath,
      uploadToken,
      uploadUrl,
      uploads,
      uploadStarts,
      answerUploads,
      streamCapture,
      capturePids: () => captures.map((capture) => present(capture.pid)),
      executable,
      encoders: () =>
        media && existsSync(encoderLog)
          ? readFileSync(encoderLog, "utf8")
              .trim()
              .split("\n")
              .map(
                (line) =>
                  JSON.parse(line) as { pid: number; cwd: string; args: string }
              )
          : [],
      restart: async () => {
        hubOptions.port = Number(new URL(hub.origin).port);
        await Promise.all(
          speakers.splice(0).map((speaker) => speaker.disconnect())
        );
        await hub.close();
        for (const socket of sockets.splice(0)) socket.terminate();
        hub = await createHub(hubOptions);
      },
      publish: async (
        sourceId: string,
        kind: "screen" | "system-audio" | "microphone" = "screen",
        audio = true
      ) => {
        resultOk(
          await publisher.command({
            type: "publishLive",
            sourceId,
            uploadToken,
            kind,
            audio,
            video: kind === "screen",
          })
        );
      },
      speaker: async (
        index: number,
        codec = AudioCodec.PCM,
        state?: Parameters<SendspinClient["sendPlayerState"]>[0]
      ) => {
        const identity = present(identities[index]),
          delays: number[] = [];
        const speaker = new SendspinClient(
          identity.id,
          "Test speaker",
          [Roles.PLAYER],
          {
            playerSupport: {
              supported_formats: [
                { codec, channels: 2, sample_rate: 48_000, bit_depth: 16 },
              ],
              buffer_capacity: 512 * 1024,
              supported_commands: [PlayerCommand.SET_STATIC_DELAY],
            },
          }
        );
        speakers.push(speaker);
        chunks[index] = 0;
        speaker.addAudioChunkListener(() => {
          chunks[index] = present(chunks[index]) + 1;
        });
        speaker.addServerCommandListener((command) => {
          if (command.player?.command !== PlayerCommand.SET_STATIC_DELAY)
            return;
          const delay = present(command.player.static_delay_ms);
          delays.push(delay);
          speaker.setStaticDelayMs(delay);
          void speaker.sendPlayerState({ static_delay_ms: delay });
        });
        await speaker.connect(
          `${hub.origin.replace("http:", "ws:")}/api/audio/${identity.token}/sendspin`,
          { timeoutMs: 15_000 }
        );
        if (state) await speaker.sendPlayerState(state);
        return delays;
      },
      heard: (index: number) => chunks[index] ?? 0,
      api: (path: string, body?: unknown) =>
        fetch(`${hub.origin}${path}`, {
          headers: {
            Authorization: `Bearer ${present(identities[0]).token}`,
            ...(body === undefined
              ? {}
              : { "Content-Type": "application/json" }),
          },
          ...(body === undefined
            ? {}
            : { method: "POST", body: JSON.stringify(body) }),
        }),
      subtitle: (playbackId: string) =>
        fetch(
          `${hub.origin}/api/subtitles?${new URLSearchParams({ playbackId, name: "captions.vtt" })}`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${present(identities[0]).token}`,
              "Content-Type": "application/octet-stream",
            },
            body: "WEBVTT\n\n00:00.000 --> 00:01.000\nHello",
          }
        ),
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
