import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import {
  mkdtemp,
  readdir,
  readFile,
  readlink,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { createServer, type Socket as NetSocket } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import {
  AudioCodec,
  Roles,
  SendspinClient,
  Identity,
} from "@sonn-audio/node-sendspin";
import WebSocket from "ws";

import { createAirPlay } from "../src/server/airplay";
import { helper, startHelpers } from "../src/server/helpers";
import { createHub } from "../src/server/hub";
import { openStore } from "../src/server/store";
import type { AirPlayState } from "../src/shared/airplay";
import type {
  Action,
  PlaybackCommand,
  ServerMessage,
  SessionState,
} from "../src/shared/protocol";
import { resultRefused, resultOk } from "./hub-authority.fixture";
import {
  urlOf,
  textIn,
  present,
  never,
  statusOf,
  bodyOf,
} from "./values.fixture";
import { withState, type WholeMessage } from "./whole-state.fixture";

const ffmpeg = process.env.COUCH_TEST_FFMPEG ?? "ffmpeg";
const hasFfmpeg =
  spawnSync(ffmpeg, ["-version"], { stdio: "ignore" }).status === 0;
const linux =
  process.platform === "linux" &&
  spawnSync("setpriv", ["--version"], { stdio: "ignore" }).status === 0;

if (process.env.COUCH_TEST_AIRPLAY_CORE) {
  const { executable, directory } = JSON.parse(
    process.env.COUCH_TEST_AIRPLAY_CORE
  ) as {
    executable: string;
    directory: string;
  };
  createAirPlay({
    executable,
    directory,
    enabled: true,
    network: () => true,
    name: () => "Couch",
    identity: () => ({
      code: "1234",
      deviceId: "02:00:00:00:00:01",
      askCode: true,
    }),
    sessions: { started() {}, audio() {}, ended() {} },
    changed() {},
  });
  await never();
}

const fakeUxPlay = `#!${process.execPath}
const net = require('node:net'), fs = require('node:fs');
const control = net.connect(process.env.COUCH_TEST_UXPLAY_CONTROL);
control.write(JSON.stringify({ argv: process.argv.slice(2), home: process.env.HOME, cache: process.env.XDG_CACHE_HOME, rc: process.env.UXPLAYRC ?? null, pid: process.pid }) + '\\n');
let pending = '', timer;
// rtpL16pay ! rtpstreampay: 10 ms of 44.1 kHz stereo S16BE per packet, after a 16-bit length.
const tone = ({ frequency, ssrc = 0x5eed }) => {
  clearInterval(timer);
  const started = Date.now();
  let sent = 0;
  timer = setInterval(() => {
    for (; sent < Math.floor((Date.now() - started) / 10); sent++) {
      const packet = Buffer.alloc(14 + 441 * 4);
      packet.writeUInt16BE(packet.length - 2, 0);
      packet[2] = 0x80; packet[3] = 96;
      packet.writeUInt16BE(sent & 0xffff, 4);
      packet.writeUInt32BE(sent * 441, 6);
      packet.writeUInt32BE(ssrc, 10);
      for (let i = 0; i < 441; i++) {
        const value = Math.round(8000 * Math.sin(2 * Math.PI * frequency * (sent * 441 + i) / 44100));
        packet.writeInt16BE(value, 14 + i * 4); packet.writeInt16BE(value, 16 + i * 4);
      }
      fs.writeSync(3, packet);
    }
  }, 5);
};
// Audio-only AirPlay through Couch's UxPlay patch: payload type 97, each timestamp when the sender
// means that packet heard (start: the first one's, on the wall clock in 1/44100 s), ahead (ms, 1.75 s
// by default) after it sends it. Each 10 ms packet holds one level, a step above the last.
const steps = ({ start, ahead = 1750, first = 0 }) => {
  clearInterval(timer);
  const from = start / 44.1 - ahead;
  let sent = 0;
  timer = setInterval(() => {
    for (; sent < Math.floor((Date.now() - from) / 10); sent++) {
      const packet = Buffer.alloc(14 + 441 * 4);
      packet.writeUInt16BE(packet.length - 2, 0);
      packet[2] = 0x80; packet[3] = 97;
      packet.writeUInt16BE((first + sent) & 0xffff, 4);
      packet.writeUInt32BE((start + sent * 441) % 2 ** 32, 6);
      packet.writeUInt32BE(0x7e57, 10);
      for (let i = 0; i < 441; i++) {
        packet.writeInt16BE((sent % 300) * 100, 14 + i * 4); packet.writeInt16BE((sent % 300) * 100, 16 + i * 4);
      }
      fs.writeSync(3, packet);
    }
  }, 5);
};
const run = command => {
  if (command.log) console.log(command.log);
  if (command.stderr) console.error(command.stderr);
  if (command.tone) tone(command.tone);
  if (command.steps) steps(command.steps);
  // One write holding a sender-timed packet, then the first of a tone: the sound changes timing
  // within one read of the pipe.
  if (command.mixed) {
    const packet = (type, timestamp, ssrc) => {
      const bytes = Buffer.alloc(14 + 441 * 4);
      bytes.writeUInt16BE(bytes.length - 2, 0);
      bytes[2] = 0x80; bytes[3] = type;
      bytes.writeUInt32BE(timestamp % 2 ** 32, 6);
      bytes.writeUInt32BE(ssrc, 10);
      return bytes;
    };
    fs.writeSync(3, Buffer.concat([packet(97, command.mixed.start, 0x7e57), packet(96, 0, 0x5eed)]));
    tone({ frequency: 440 });
  }
  if (command.quiet) clearInterval(timer);
  if (command.exit !== undefined) process.exit(command.exit);
};
control.on('data', chunk => {
  pending += chunk;
  for (let index; (index = pending.indexOf('\\n')) >= 0; pending = pending.slice(index + 1)) run(JSON.parse(pending.slice(0, index)));
});
control.on('close', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));
`;

type Fake = {
  argv: string[];
  home: string;
  cache: string;
  rc: string | null;
  pid: number;
  send: (command: object) => void;
  closed: Promise<unknown>;
};
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return !/^\d+ \(.*\) Z/u.test(readFileSync(`/proc/${pid}/stat`, "utf8"));
  } catch {
    return false;
  }
};
async function until(check: () => boolean | Promise<boolean>, timeout = 8_000) {
  const deadline = Date.now() + timeout;
  while (!(await check())) {
    if (Date.now() > deadline)
      throw new Error("AirPlay did not reach the expected state.");
    await sleep(20);
  }
}

const senderOf = async (state: Promise<AirPlayState>) => {
  const { sender } = await state;
  return sender;
};
const codeOf = async (state: Promise<AirPlayState>) => {
  const { code } = await state;
  return code;
};
async function fixture(
  t: TestContext,
  { uxplay: replacement }: { uxplay?: string } = {}
) {
  const fetchLocal = globalThis.fetch;
  globalThis.fetch = ((input, init) =>
    /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::|\/)/u.test(urlOf(input))
      ? fetchLocal(input, init)
      : Promise.resolve(new Response(""))) as typeof fetch;
  const directory = await mkdtemp(join(tmpdir(), "couch-airplay-")),
    databasePath = join(directory, "data", "couch.sqlite");
  const uxplay = join(directory, "uxplay"),
    control =
      process.platform === "win32"
        ? String.raw`\\.\pipe\couch-airplay-${crypto.randomUUID()}`
        : join(directory, "control.sock");
  await writeFile(uxplay, replacement ?? fakeUxPlay, { mode: 0o755 });
  await writeFile(join(directory, "package.json"), '{ "type": "commonjs" }');
  const previousPath = process.env.PATH,
    previousControl = process.env.COUCH_TEST_UXPLAY_CONTROL;
  if (process.env.COUCH_TEST_FFMPEG)
    process.env.PATH = `${dirname(process.env.COUCH_TEST_FFMPEG)}${delimiter}${previousPath ?? ""}`;
  startHelpers(join(directory, "helpers"));
  await Promise.allSettled([helper("ffmpeg")]);
  process.env.COUCH_TEST_UXPLAY_CONTROL = control;
  const fakes: Fake[] = [];
  const server = createServer((socket: NetSocket) => {
    let pending = "";
    socket.setEncoding("utf8");
    socket.on("data", (chunk) => {
      pending += chunk;
      const index = pending.indexOf("\n");
      if (index < 0 || fakes.some((fake) => fake.send === send)) return;
      fakes.push({
        ...JSON.parse(pending.slice(0, index)),
        send,
        closed: once(socket, "close"),
      });
    });
    const send = (command: object) =>
      socket.write(`${JSON.stringify(command)}\n`);
  });
  server.listen(control);
  await once(server, "listening");
  const store = openStore(databasePath, true);
  const receiverKey = Identity.generate(),
    receiverId = receiverKey.peerId,
    receiverToken = store.pair(receiverId, "Receiver");
  const controllerId = Identity.generate().peerId,
    controllerToken = store.pair(controllerId, "Controller");
  store.close();
  const hostToken = "h".repeat(64);
  const hub = await createHub({
    databasePath,
    hostToken,
    hostname: "127.0.0.1",
    port: Number(process.env.COUCH_TEST_AIRPLAY_PORT ?? 0),
    advertisedUrls: [],
    airplayExecutable: uxplay,
  });
  const sockets: WebSocket[] = [],
    speakers: SendspinClient[] = [];
  t.after(async () => {
    await Promise.all(speakers.map((speaker) => speaker.disconnect()));
    for (const socket of sockets) socket.terminate();
    await hub.close();
    for (const fake of fakes)
      if (alive(fake.pid)) process.kill(fake.pid, "SIGKILL");
    server.close();
    globalThis.fetch = fetchLocal;
    process.env.PATH = previousPath;
    if (previousControl === undefined)
      delete process.env.COUCH_TEST_UXPLAY_CONTROL;
    else process.env.COUCH_TEST_UXPLAY_CONTROL = previousControl;
    await rm(directory, { recursive: true, force: true });
  });
  const request = (
    path: string,
    { token = hostToken, body }: { token?: string; body?: object } = {}
  ) =>
    fetch(`${hub.origin}${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        Origin: hub.origin,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  const airplay = async () => {
    const response = await request("/api/settings/airplay");
    const state = await bodyOf<AirPlayState>(response);
    return state;
  };
  const player = async () => {
    const response = await fetch(`${hub.origin}/api/connection`, {
      headers: { Origin: hub.origin },
    });
    const { player: playerStatus } = await bodyOf<{ player: string }>(response);
    return playerStatus;
  };
  const connect = async (id: string, token: string) => {
    const socket = new WebSocket(
      `${hub.origin.replace("http:", "ws:")}/api/ws?token=${token}&device=${id}`,
      { headers: { Origin: hub.origin } }
    );
    sockets.push(socket);
    const messages: WholeMessage[] = [],
      pending = new Map<
        string,
        (message: Extract<ServerMessage, { type: "result" }>) => void
      >();
    let state: SessionState | undefined,
      sequence = 0;
    socket.on("message", (data) => {
      const message = withState(
        socket,
        JSON.parse(textIn(data)) as ServerMessage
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
      load: () => {
        const message = messages.findLast(
          (sent) => sent.type === "player" && sent.command.type === "load"
        );
        return message?.type === "player"
          ? (message.command as Extract<PlaybackCommand, { type: "load" }>)
          : undefined;
      },
    };
  };
  const next = async (count: number) => {
    await until(() => fakes.length >= count);
    return present(fakes[count - 1]);
  };
  return {
    hub,
    directory,
    databasePath,
    uxplay,
    fakes,
    next,
    request,
    airplay,
    player,
    connect,
    hear: async (listen?: (timestampUs: number, bytes: Buffer) => void) => {
      const chunks: Buffer[] = [];
      const speaker = new SendspinClient(
        receiverId,
        "AirPlay receiver",
        [Roles.PLAYER],
        {
          playerSupport: {
            supported_formats: [
              {
                codec: AudioCodec.PCM,
                sample_rate: 48000,
                channels: 2,
                bit_depth: 16,
              },
            ],
            buffer_capacity: 512 * 1024,
            supported_commands: [],
          },
        }
      );
      speakers.push(speaker);
      speaker.addAudioChunkListener((time, bytes) => {
        chunks.push(Buffer.from(bytes));
        listen?.(time, Buffer.from(bytes));
      });
      await speaker.connect(
        `${hub.origin.replace("http:", "ws:")}/api/audio/${receiverToken}/sendspin`,
        { timeoutMs: 3000 }
      );
      return chunks;
    },
    receiver: { id: receiverId, token: receiverToken },
    controller: { id: controllerId, token: controllerToken },
    hostToken,
  };
}

const scheduled = (client: { state: SessionState }) =>
  client.state.playbacks?.find(
    (playback) => playback.liveSourceId && playback.delivery === "scheduled"
  );
const ready = async (fake: Fake, airplay: () => Promise<AirPlayState>) => {
  fake.send({ log: "Initialized server socket(s)" });
  await until(async () => {
    const { status } = await airplay();
    return status === "ready";
  });
};
const accepted = (fake: Fake, socket: number) =>
  fake.send({ log: `Accepted IPv4 client on socket ${socket}, port 7000` });
const sender = (fake: Fake, socket: number, name?: string, admitted = true) => {
  accepted(fake, socket);
  fake.send({
    log: `New connection 0x${socket} identified as Connection type RAOP`,
  });
  if (name)
    fake.send({
      log: `connection request from ${name} (iPhone15,3) with deviceID = 11:22:33:44:55:${socket}`,
    });
  if (admitted) {
    fake.send({ log: "Client authentication success" });
    fake.send({ log: "RAOP initialized success" });
  }
};
const closed = (fake: Fake, socket: number, type = "RAOP") => {
  fake.send({
    log: `removing connection type ${type} socket ${socket} conn 0x${socket}`,
  });
  fake.send({ log: `Connection closed on socket ${socket}` });
};

void test("Ask for a code is saved apart from the identity an older build writes", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "couch-airplay-store-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "couch.sqlite");
  let store = openStore(path);
  const identity = store.airplayIdentity();
  assert.equal(identity.askCode, true);
  store.saveAirPlayAskCode(false);
  store.close();

  const previous = new DatabaseSync(path);
  previous
    .prepare("INSERT OR IGNORE INTO installation_airplay VALUES (1, 0, ?, ?)")
    .run("unused-code", "unused-device");
  previous.exec("UPDATE installation_airplay SET enabled = 1 WHERE id = 1");
  previous.close();

  store = openStore(path);
  assert.equal(store.airplayEnabled(), true);
  assert.deepEqual(store.airplayIdentity(), { ...identity, askCode: false });
  store.close();
});

void test(
  "public AirPlay discovery exposes capability while settings stay admin-only across role changes",
  { skip: !linux },
  async (t) => {
    const {
      hub,
      hostToken,
      request,
      airplay,
      receiver: admin,
      controller,
      fakes,
    } = await fixture(t);
    const discovery = async (token?: string) => {
      const response = token
        ? await request("/api/connection", { token })
        : await fetch(`${hub.origin}/api/connection`, {
            headers: { Origin: hub.origin },
          });
      assert.equal(response.status, 200);
      const details = (await response.json()) as Record<string, unknown>;
      assert.equal(details.airplay, "available");
      for (const field of ["enabled", "status", "code", "sender", "error"])
        assert.equal(field in details, false);
      return details;
    };
    const original = await discovery();
    for (const token of [hostToken, admin.token, controller.token, "unpaired"])
      assert.deepEqual(await discovery(token), original);
    const initial = await airplay();
    assert.equal(JSON.stringify(original).includes(initial.code), false);
    assert.equal(
      await statusOf(request("/api/settings/airplay", { token: admin.token })),
      200
    );
    const refused = async (token: string, status: number) => {
      for (const [path, body] of [
        ["/api/settings/airplay", undefined],
        ["/api/settings/airplay", { enabled: true }],
        ["/api/settings/airplay/code", {}],
      ] as const)
        assert.equal(await statusOf(request(path, { token, body })), status);
    };
    await refused("unpaired", 401);
    await refused(controller.token, 403);
    assert.equal(
      await statusOf(
        request(`/api/devices/${admin.id}/role`, {
          body: { role: "controller" },
        })
      ),
      200
    );
    await refused(admin.token, 403);
    assert.deepEqual(await discovery(admin.token), original);
    const { code } = await airplay();
    assert.equal(code, initial.code, "refused code renewals don't change it");
    assert.equal(
      fakes.length,
      0,
      "refused enable requests never start a receiver"
    );
    assert.equal(
      await statusOf(
        request(`/api/devices/${admin.id}/role`, {
          body: { role: "administrator" },
        })
      ),
      200
    );
    assert.equal(
      await statusOf(request("/api/settings/airplay", { token: admin.token })),
      200
    );
  }
);

void test(
  "AirPlay rechecks the administrator after restarting the receiver",
  { skip: !linux },
  async (t) => {
    const { request, airplay, next, receiver: admin } = await fixture(t);
    await request("/api/settings/airplay", { body: { enabled: true } });
    const fake = await next(1);
    await ready(fake, airplay);
    process.kill(fake.pid, "SIGSTOP");
    const changing = request("/api/settings/airplay/ask-code", {
      token: admin.token,
      body: { enabled: false },
    });
    try {
      await until(async () => {
        const { askCode } = await airplay();
        return !askCode;
      });
      const demoted = await request(`/api/devices/${admin.id}/role`, {
        body: { role: "controller" },
      });
      assert.equal(demoted.status, 200);
    } finally {
      process.kill(fake.pid, "SIGCONT");
    }
    const response = await changing;
    assert.equal(response.status, 403);
    assert.deepEqual(Object.keys(await response.json()), ["error"]);
  }
);

void test(
  "AirPlay stays off until an admin turns it on, and runs UxPlay only in Couch's own data",
  { skip: !linux },
  async (t) => {
    const { request, airplay, fakes, next, directory, controller } =
      await fixture(t);
    const initial = await airplay();
    assert.equal(initial.status, "off");
    assert.match(
      initial.code,
      /^[a-hj-km-np-z2-9]{4}(?:-[a-hj-km-np-z2-9]{4}){2}$/u,
      "a password that can't be guessed by trying"
    );
    assert.equal(
      await statusOf(
        request("/api/settings/airplay", { token: controller.token })
      ),
      403
    );
    assert.equal(
      await statusOf(
        request("/api/settings/airplay", {
          token: controller.token,
          body: { enabled: true },
        })
      ),
      403
    );
    await sleep(200);
    assert.equal(
      fakes.length,
      0,
      "nothing listens for AirPlay while it is off"
    );

    assert.equal(
      await statusOf(
        request("/api/settings/airplay", { body: { enabled: true } })
      ),
      200
    );
    const fake = await next(1);
    const own = join(directory, "data", "airplay");
    const option = (name: string) => fake.argv[fake.argv.indexOf(name) + 1];
    assert.equal(
      option("-artp"),
      "! rtpstreampay ! fdsink fd=3 sync=false",
      "decoded sound goes only to Core's private pipe"
    );
    assert.ok(
      fake.argv.includes("-async"),
      "audio-only AirPlay keeps the sender's timing"
    );
    assert.equal(
      option("-vsync"),
      "no",
      "mirroring's sound, whose picture is discarded, doesn't"
    );
    assert.ok(
      !fake.argv.includes("-pin") && !fake.argv.includes("-reg"),
      "-pin pairing doesn't stop a sender that skips it"
    );
    assert.ok(!fake.argv.includes(initial.code));
    assert.equal(option("-rc"), join(own, "uxplayrc"));
    assert.equal(
      await readFile(join(own, "uxplayrc"), "utf8"),
      `pw ${initial.code}\n`
    );
    const { mode } = await stat(join(own, "uxplayrc"));
    assert.equal(mode & 0o777, 0o600);
    assert.ok(
      !fake.argv.includes("-nohold"),
      "one sender at a time: a new one can't take over"
    );
    assert.deepEqual(
      [fake.home, fake.cache, fake.rc],
      [own, join(own, "cache"), null],
      "no ~/.uxplayrc or registration outside Couch's data applies"
    );
    assert.equal(await statusOf(airplay()), "starting");
    await ready(fake, airplay);
    const identity = option("-m");

    assert.equal(
      await statusOf(
        request("/api/settings/airplay", { body: { enabled: false } })
      ),
      200
    );
    await fake.closed;
    await until(() => !alive(fake.pid));
    assert.equal(await statusOf(airplay()), "off");
    await request("/api/settings/airplay", { body: { enabled: true } });
    const again = await next(2);
    assert.equal(again.argv[again.argv.indexOf("-m") + 1], identity);
    assert.equal(
      await readFile(join(own, "uxplayrc"), "utf8"),
      `pw ${initial.code}\n`
    );

    await ready(again, airplay);
    assert.equal(
      await statusOf(
        request("/api/settings/sharing", { body: { enabled: false } })
      ),
      200
    );
    await until(() => !alive(again.pid));
    assert.equal(await statusOf(airplay()), "waiting");
    await request("/api/settings/sharing", { body: { enabled: true } });
    await next(3);
  }
);

void test(
  "a connection is not admission: only a sender's decoded sound publishes and starts playback",
  { skip: !linux },
  async (t) => {
    const {
      hub,
      airplay,
      player,
      next,
      request,
      connect,
      hostToken,
      receiver,
    } = await fixture(t);
    await request("/api/settings/airplay", { body: { enabled: true } });
    const fake = await next(1);
    await ready(fake, airplay);
    const host = await connect(Identity.generate().peerId, hostToken);

    sender(fake, 31, "Mallory", false);
    fake.send({
      log: '*** CLIENT MUST NOW ENTER PIN = "1234" AS AIRPLAY PASSWORD',
    });
    fake.send({ tone: { frequency: 440 } });
    await sleep(300);
    fake.send({ quiet: true });
    assert.equal(await statusOf(airplay()), "ready");
    assert.equal(
      await player(),
      "idle",
      "an unadmitted connection never holds off updates"
    );
    assert.deepEqual(host.state.liveSources ?? [], []);
    assert.deepEqual(host.state.playbacks ?? [], []);
    closed(fake, 31);
    fake.send({ tone: { frequency: 440 } });
    await sleep(300);
    assert.deepEqual(host.state.liveSources ?? [], []);
    fake.send({ quiet: true });

    sender(fake, 32, "Kitchen\u0007 iPhone");
    fake.send({ tone: { frequency: 440 } });
    await until(() => !!host.state.liveSources?.length);
    const [source] = present(host.state.liveSources);
    assert.deepEqual(
      { ...source, id: undefined },
      {
        id: undefined,
        deviceId: "airplay",
        name: "AirPlay · Kitchen iPhone",
        kind: "airplay",
        audio: true,
        video: false,
        audioDelivery: "pcm",
      }
    );
    assert.equal(await statusOf(airplay()), "receiving");
    assert.equal(await senderOf(airplay()), "Kitchen iPhone");
    const response = await fetch(`${hub.origin}/api/connection`);
    const publicDetails = (await response.json()) as Record<string, unknown>;
    assert.equal(
      publicDetails.airplay,
      "available",
      "receiving doesn't change public capability"
    );
    for (const field of ["enabled", "status", "code", "sender", "error"])
      assert.equal(field in publicDetails, false);
    assert.equal(
      JSON.stringify(publicDetails).includes("Kitchen iPhone"),
      false
    );
    assert.equal(
      JSON.stringify(publicDetails).includes(await codeOf(airplay())),
      false
    );
    assert.ok(
      ["loading", "playing"].includes(await player()),
      "an admitted sender holds off unattended updates"
    );
    assert.equal(
      host.state.playbacks?.length,
      1,
      "the sender starts one playback on the host"
    );

    accepted(fake, 40);
    fake.send({
      log: "*** WARNING: rejecting new connection request from 192.168.1.9",
    });
    closed(fake, 40, "Unknown");
    await sleep(1_500);
    assert.equal(await senderOf(airplay()), "Kitchen iPhone");
    assert.equal(host.state.liveSources?.length, 1);

    const other = await connect(receiver.id, receiver.token);
    resultRefused(
      await other.command({ type: "endLive", sourceId: present(source).id })
    );
    for (const token of [receiver.token, hostToken])
      assert.equal(
        await statusOf(
          fetch(
            `${hub.origin}/api/live/upload?${new URLSearchParams({ sourceId: present(source).id, key: "1".repeat(64), token })}`,
            { headers: { Origin: hub.origin } }
          )
        ),
        403
      );
    assert.equal(host.state.liveSources?.length, 1);
  }
);

void test(
  "incoming AirPlay automatically delivers the sender's sound through scheduled PCM without HLS, and the sender leaving ends it everywhere",
  { skip: !linux || !hasFfmpeg, timeout: 60_000 },
  async (t) => {
    const {
      airplay,
      player,
      next,
      request,
      connect,
      hostToken,
      receiver,
      hear,
    } = await fixture(t);
    await request("/api/settings/airplay", { body: { enabled: true } });
    const fake = await next(1);
    await ready(fake, airplay);
    const host = await connect(Identity.generate().peerId, hostToken),
      device = await connect(receiver.id, receiver.token);
    sender(fake, 32, "Kitchen iPhone");
    fake.send({ tone: { frequency: 440 } });
    await until(() => !!device.state.liveSources?.length);
    const source = present(present(device.state.liveSources)[0]);
    await until(() => scheduled(host)?.status === "playing", 5_000);
    resultOk(
      await device.command({
        type: "playLive",
        sourceId: source.id,
        deviceId: receiver.id,
      })
    );
    const chunks = await hear();
    await until(() => scheduled(device)?.status === "playing");
    assert.equal(source.audioDelivery, "pcm");
    assert.equal(
      device.load()?.hls,
      undefined,
      "audio-only AirPlay never loads an HLS receiver"
    );
    await until(() => Buffer.concat(chunks).length >= 48000 * 4 * 2);
    const decoded = Buffer.concat(chunks).subarray(-48000 * 4);
    const samples = Array.from({ length: decoded.length / 4 }, (_, index) =>
      decoded.readInt16LE(index * 4)
    );
    const crossings = samples
      .slice(1)
      .filter(
        (value, index) => value >= 0 !== present(samples[index]) >= 0
      ).length;
    const frequency = crossings / 2 / (samples.length / 48000);
    assert.ok(
      Math.abs(frequency - 440) < 15,
      `scheduled sender tone (${frequency.toFixed(1)} Hz)`
    );
    const rms = Math.sqrt(
      samples.reduce((sum, value) => sum + value * value, 0) / samples.length
    );
    assert.ok(rms > 3000, `at the sender's level (${rms.toFixed(0)})`);
    assert.notEqual(
      device.state.outputs?.find((output) => output.deviceId === receiver.id)
        ?.state,
      "relayed"
    );

    fake.send({ quiet: true });
    closed(fake, 32);
    await until(() => !device.state.liveSources?.length);
    await until(() =>
      device.messages.some(
        (message) => message.type === "sendspin" && !message.listen
      )
    );
    await until(async () => (await player()) === "idle");
    assert.equal(await senderOf(airplay()), null);
    await ready(await next(2), airplay);
  }
);

void test(
  "audio-only AirPlay plays when the sender means it heard, also on a speaker that joins later",
  { skip: !linux || !hasFfmpeg, timeout: 60_000 },
  async (t) => {
    const { airplay, next, request, connect, hostToken, receiver, hear } =
      await fixture(t);
    await request("/api/settings/airplay", { body: { enabled: true } });
    const fake = await next(1);
    await ready(fake, airplay);
    const host = await connect(Identity.generate().peerId, hostToken),
      device = await connect(receiver.id, receiver.token);
    sender(fake, 32, "Mac");
    const start = Math.round((Date.now() + 1750) * 44.1);
    fake.send({ steps: { start } });
    await until(() => !!device.state.liveSources?.length);
    await until(() => scheduled(host)?.status === "playing", 5_000);
    await sleep(1_000);
    resultOk(
      await device.command({
        type: "playLive",
        sourceId: present(present(device.state.liveSources)[0]).id,
        deviceId: receiver.id,
      })
    );
    const offsetMs = Date.now() - performance.now();
    const errors: number[] = [];
    await hear((timestampUs, bytes) => {
      const levels = Array.from({ length: bytes.length / 4 }, (_, index) =>
        Math.round(bytes.readInt16LE(index * 4) / 100)
      );
      for (let index = 96; index + 96 < levels.length; index++) {
        const step = present(levels[index]);
        if (
          step !== present(levels[index - 1]) + 1 ||
          levels[index - 96] !== step - 1
        )
          continue;
        if (levels[index + 96] !== step) continue;
        const heard = timestampUs / 1000 + (index * 1000) / 48_000;
        const near = Math.round(((heard + offsetMs) * 44.1 - start) / 441);
        const packet = near + ((((step - near) % 300) + 450) % 300) - 150;
        errors.push(heard - ((start + packet * 441) / 44.1 - offsetMs));
      }
    });
    await until(() => errors.length >= 200, 15_000);
    const worst = Math.max(...errors.map(Math.abs));
    assert.ok(
      worst < 3,
      `played within 3 ms of the sender's time (worst ${worst.toFixed(2)} ms)`
    );
  }
);

void test(
  "a sender clock that steps back half a second plays on without a gap, at its new time",
  { skip: !linux || !hasFfmpeg, timeout: 60_000 },
  async (t) => {
    const { airplay, next, request, connect, hostToken, receiver, hear } =
      await fixture(t);
    await request("/api/settings/airplay", { body: { enabled: true } });
    const fake = await next(1);
    await ready(fake, airplay);
    const host = await connect(Identity.generate().peerId, hostToken),
      device = await connect(receiver.id, receiver.token);
    sender(fake, 32, "Mac");
    fake.send({ steps: { start: Math.round((Date.now() + 1750) * 44.1) } });
    await until(() => !!device.state.liveSources?.length);
    await until(() => scheduled(host)?.status === "playing", 5_000);
    resultOk(
      await device.command({
        type: "playLive",
        sourceId: present(present(device.state.liveSources)[0]).id,
        deviceId: receiver.id,
      })
    );
    const offsetMs = Date.now() - performance.now();
    const errors: number[] = [],
      chunks: { at: number; end: number }[] = [];
    let start: number | undefined;
    await hear((timestampUs, bytes) => {
      chunks.push({
        at: timestampUs,
        end: timestampUs + (bytes.length / 4 / 48_000) * 1e6,
      });
      if (start === undefined) return;
      const levels = Array.from({ length: bytes.length / 4 }, (_, index) =>
        Math.round(bytes.readInt16LE(index * 4) / 100)
      );
      for (let index = 96; index + 96 < levels.length; index++) {
        const step = present(levels[index]);
        if (
          step !== present(levels[index - 1]) + 1 ||
          levels[index - 96] !== step - 1
        )
          continue;
        if (levels[index + 96] !== step) continue;
        const heard = timestampUs / 1000 + (index * 1000) / 48_000;
        if ((heard + offsetMs) * 44.1 < start + 22_050 + 441) continue;
        const near = Math.round(((heard + offsetMs) * 44.1 - start) / 441);
        const packet = near + ((((step - near) % 300) + 450) % 300) - 150;
        errors.push(heard - ((start + packet * 441) / 44.1 - offsetMs));
      }
    });
    await sleep(1_000);
    start = Math.round((Date.now() + 1250) * 44.1);
    fake.send({ steps: { start, ahead: 1250, first: 10_000 } });
    await until(() => errors.length >= 100, 15_000);
    const worst = Math.max(...errors.map(Math.abs));
    assert.ok(
      worst < 3,
      `played within 3 ms of the sender's new time (worst ${worst.toFixed(2)} ms)`
    );
    const gaps = chunks
      .slice(1)
      .map((chunk, index) => Math.abs(chunk.at - present(chunks[index]).end));
    assert.ok(
      Math.max(...gaps) < 1_000,
      `no gap (largest ${Math.max(...gaps)} µs)`
    );
    assert.equal(host.state.liveSources?.length, 1);
    assert.equal(present(present(host.state.liveSources)[0]).senderTimed, true);
    assert.equal(scheduled(host)?.status, "playing");
  }
);

void test(
  "AirPlay sound whose sender time Couch can't use plays by its arrival",
  { skip: !linux || !hasFfmpeg, timeout: 30_000 },
  async (t) => {
    const { airplay, next, request, connect, hostToken } = await fixture(t);
    await request("/api/settings/airplay", { body: { enabled: true } });
    const fake = await next(1);
    await ready(fake, airplay);
    const host = await connect(Identity.generate().peerId, hostToken);
    sender(fake, 32, "Mac");
    fake.send({ steps: { start: Math.round(Date.now() * 44.1), ahead: 0 } });
    await until(() => scheduled(host)?.status === "playing", 5_000);
    assert.equal(host.state.liveSources?.length, 1);
    assert.equal(
      present(present(host.state.liveSources)[0]).senderTimed,
      undefined
    );
  }
);

void test(
  "a read of AirPlay sound that changes timing partway is two sources, split where it changes",
  { skip: !linux || !hasFfmpeg, timeout: 30_000 },
  async (t) => {
    const { airplay, next, request, connect, hostToken } = await fixture(t);
    await request("/api/settings/airplay", { body: { enabled: true } });
    const fake = await next(1);
    await ready(fake, airplay);
    const host = await connect(Identity.generate().peerId, hostToken);
    sender(fake, 32, "Mac");
    fake.send({ mixed: { start: Math.round((Date.now() + 1750) * 44.1) } });
    await until(
      () =>
        host.state.liveSources?.length === 1 &&
        !present(host.state.liveSources[0]).senderTimed &&
        scheduled(host)?.status === "playing",
      5_000
    );
  }
);

void test(
  "incoming AirPlay takes only the host output, regardless of its selected device, and respects Stop",
  { skip: !linux || !hasFfmpeg, timeout: 30_000 },
  async (t) => {
    const {
      hub,
      airplay,
      next,
      request,
      connect,
      hostToken,
      receiver,
      databasePath,
    } = await fixture(t);
    const host = await connect(Identity.generate().peerId, hostToken),
      device = await connect(receiver.id, receiver.token);
    resultOk(
      await host.command({
        type: "enqueue",
        entry: {
          id: "host-item",
          title: "Host queue",
          source: `${hub.origin}/api/health`,
        },
        playNow: true,
      })
    );
    await until(() => !!host.load());
    const previousPlayback = present(present(host.state.playbacks)[0]).id;
    resultOk(
      await device.command({
        type: "sharing",
        sharing: { audio: true, video: false },
      })
    );
    resultOk(
      await host.command({
        type: "enqueue",
        entry: {
          id: "remote-item",
          title: "Remote queue",
          source: `${hub.origin}/api/health`,
        },
        playNow: true,
        deviceId: receiver.id,
      })
    );
    await until(() => !!device.load());
    const remoteLoad = present(device.load()),
      remoteMessages = device.messages.length;

    await request("/api/settings/airplay", { body: { enabled: true } });
    const fake = await next(1);
    await ready(fake, airplay);
    sender(fake, 31, "Alice");
    fake.send({ tone: { frequency: 440 } });
    await until(() => scheduled(host)?.status === "playing", 5_000);
    assert.equal(
      host.state.playbacks?.filter((playback) => playback.liveSourceId).length,
      1
    );
    const saved = openStore(databasePath, true);
    try {
      assert.ok(
        saved
          .playback(previousPlayback)
          .queue.some((entry) => entry.id === "host-item"),
        "the previous host queue stays"
      );
    } finally {
      saved.close();
    }
    assert.equal(present(device.load()).playbackId, remoteLoad.playbackId);
    assert.equal(
      device.messages
        .slice(remoteMessages)
        .filter(
          (message) =>
            message.type === "player" &&
            ["load", "stop", "pause"].includes(message.command.type)
        ).length,
      0,
      "the selected remote keeps playing"
    );

    resultOk(
      await host.command({
        type: "stop",
        playbackId: present(host.state.player.playbackId),
      })
    );
    const loads = host.messages.filter(
      (message) => message.type === "player" && message.command.type === "load"
    ).length;
    await sleep(1_500);
    assert.equal(
      host.messages.filter(
        (message) =>
          message.type === "player" && message.command.type === "load"
      ).length,
      loads,
      "ongoing packets do not restart a stopped playback"
    );
    assert.equal(await statusOf(airplay()), "receiving");
  }
);

void test(
  "a device that stops sharing its speakers leaves AirPlay waiting, and AirPlay stays published",
  { skip: !linux || !hasFfmpeg, timeout: 60_000 },
  async (t) => {
    const { airplay, next, request, connect, receiver, controller } =
      await fixture(t);
    await request("/api/settings/airplay", { body: { enabled: true } });
    const fake = await next(1);
    await ready(fake, airplay);
    const device = await connect(receiver.id, receiver.token),
      other = await connect(controller.id, controller.token);
    sender(fake, 32, "Kitchen iPhone");
    fake.send({ tone: { frequency: 440 } });
    await until(() => !!device.state.liveSources?.length);
    const sourceId = present(present(device.state.liveSources)[0]).id;
    resultRefused(
      await other.command({
        type: "playLive",
        sourceId,
        deviceId: receiver.id,
      }),
      "only with the receiver's consent"
    );
    resultOk(
      await device.command({
        type: "sharing",
        sharing: { audio: true, video: false },
      })
    );
    resultOk(
      await other.command({
        type: "playLive",
        sourceId,
        deviceId: receiver.id,
      })
    );
    await until(() => scheduled(device)?.status === "playing", 30_000);
    const revoked = await device.command({
      type: "sharing",
      sharing: { audio: false, video: false },
    });
    assert.equal(revoked.ok, true, JSON.stringify(revoked));
    await until(() =>
      device.messages.some(
        (message) => message.type === "sendspin" && !message.listen
      )
    );
    resultRefused(
      await other.command({
        type: "playLive",
        sourceId,
        deviceId: receiver.id,
      })
    );
    assert.equal(device.state.liveSources?.length, 1);
    assert.equal(await statusOf(airplay()), "receiving");
  }
);

void test(
  "turning AirPlay off ends the receiver and its source; a crashing receiver restarts a bounded number of times",
  { skip: !linux },
  async (t) => {
    const { airplay, player, next, request, connect, hostToken, fakes } =
      await fixture(t);
    await request("/api/settings/airplay", { body: { enabled: true } });
    let fake = await next(1);
    await ready(fake, airplay);
    const host = await connect(Identity.generate().peerId, hostToken);
    sender(fake, 32);
    fake.send({ tone: { frequency: 440 } });
    await until(() => !!host.state.liveSources?.length);
    assert.equal(
      present(present(host.state.liveSources)[0]).name,
      "AirPlay · AirPlay device"
    );
    await request("/api/settings/airplay", { body: { enabled: false } });
    await until(() => !alive(fake.pid));
    await until(() => !host.state.liveSources?.length);
    assert.equal(await player(), "idle");

    await request("/api/settings/airplay", { body: { enabled: true } });
    fake = await next(2);
    await ready(fake, airplay);
    sender(fake, 32);
    fake.send({ tone: { frequency: 440 } });
    await until(() => !!host.state.liveSources?.length);
    fake.send({ exit: 1 });
    await until(() => !host.state.liveSources?.length);
    for (let count = 3; count <= 5; count++) {
      fake = await next(count);
      if (count < 5) fake.send({ exit: 1 });
    }
    fake.send({ exit: 1 });
    await until(async () => {
      const { status } = await airplay();
      return status === "error";
    });
    const { error } = await airplay();
    assert.match(present(error), /keeps stopping/u);
    await sleep(1_500);
    assert.equal(fakes.length, 5, "restarts are bounded");
    await request("/api/settings/airplay", { body: { enabled: false } });
    await request("/api/settings/airplay", { body: { enabled: true } });
    await next(6);
  }
);

void test(
  "a new code restarts AirPlay with it",
  { skip: !linux },
  async (t) => {
    const { airplay, next, request, directory } = await fixture(t);
    await request("/api/settings/airplay", { body: { enabled: true } });
    let fake = await next(1);
    await ready(fake, airplay);
    const { code } = await airplay();
    const before = code;
    const response = await request("/api/settings/airplay/code", { body: {} });
    assert.equal(response.status, 200);
    const after = ((await response.json()) as AirPlayState).code;
    assert.notEqual(after, before);
    await until(() => !alive(fake.pid));
    fake = await next(2);
    assert.equal(
      await readFile(join(directory, "data", "airplay", "uxplayrc"), "utf8"),
      `pw ${after}\n`
    );
  }
);

void test(
  "with Ask for a code off, UxPlay has no password and any sender plays",
  { skip: !linux },
  async (t) => {
    const {
      airplay,
      next,
      request,
      directory,
      connect,
      hostToken,
      controller,
    } = await fixture(t);
    const startup = join(directory, "data", "airplay", "uxplayrc");
    const { askCode } = await airplay();
    assert.equal(askCode, true, "on unless an admin turns it off");
    assert.equal(
      await statusOf(
        request("/api/settings/airplay/ask-code", {
          token: controller.token,
          body: { enabled: false },
        })
      ),
      403
    );
    await request("/api/settings/airplay", { body: { enabled: true } });
    let fake = await next(1);
    await ready(fake, airplay);
    assert.equal(
      await readFile(startup, "utf8"),
      `pw ${await codeOf(airplay())}\n`
    );

    const response = await request("/api/settings/airplay/ask-code", {
      body: { enabled: false },
    });
    assert.equal(response.status, 200);
    assert.equal(((await response.json()) as AirPlayState).askCode, false);
    await until(() => !alive(fake.pid));
    fake = await next(2);
    assert.equal(await readFile(startup, "utf8"), "");
    await ready(fake, airplay);

    const host = await connect(Identity.generate().peerId, hostToken);
    sender(fake, 31, "First guest", false);
    fake.send({ log: "RAOP initialized success" });
    closed(fake, 31);
    fake = await next(3);
    await ready(fake, airplay);
    assert.deepEqual(host.state.liveSources ?? [], []);
    sender(fake, 30, undefined, false);
    closed(fake, 30);
    sender(fake, 32, "Guest", false);
    fake.send({ log: "RAOP initialized success" });
    fake.send({ tone: { frequency: 440 } });
    await until(() => !!host.state.liveSources?.length);
    assert.equal(
      present(present(host.state.liveSources)[0]).name,
      "AirPlay · Guest"
    );

    await request("/api/settings/airplay/ask-code", {
      body: { enabled: true },
    });
    await until(() => !alive(fake.pid));
    await next(4);
    assert.equal(
      await readFile(startup, "utf8"),
      `pw ${await codeOf(airplay())}\n`
    );
  }
);

void test(
  "UxPlay ends with Core however Core ends",
  { skip: !linux },
  async (t) => {
    const { directory, uxplay, fakes, next } = await fixture(t);
    const core = spawn(process.execPath, [present(process.argv[1])], {
      env: {
        ...process.env,
        COUCH_TEST_AIRPLAY_CORE: JSON.stringify({
          executable: uxplay,
          directory: join(directory, "core"),
        }),
      },
      stdio: "ignore",
    });
    t.after(() => {
      core.kill("SIGKILL");
    });
    const fake = await next(1);
    assert.ok(alive(fake.pid));
    core.kill("SIGKILL");
    await until(() => !alive(fake.pid));
    assert.equal(fakes.length, 1);
  }
);

const gstLaunch = process.env.COUCH_TEST_GST_LAUNCH;
void test(
  "sound framed by GStreamer's rtpL16pay and rtpstreampay plays as sent",
  { skip: !linux || !hasFfmpeg || !gstLaunch, timeout: 60_000 },
  async (t) => {
    const pipeline =
      "audiotestsrc is-live=true freq=440 volume=0.3 ! audioconvert ! audio/x-raw,format=S16BE,rate=44100,channels=2 ! rtpL16pay pt=96 ! rtpstreampay ! fdsink fd=3 sync=false";
    const script = `#!/bin/sh
echo 'Initialized server socket(s)'
echo 'Accepted IPv4 client on socket 30, port 7000'
echo 'New connection 0x30 identified as Connection type RAOP'
echo 'Client authentication success'
echo 'RAOP initialized success'
echo 'connection request from GStreamer (gst-launch) with deviceID = 02:00:00:00:00:02'
exec ${gstLaunch} -q ${pipeline}
`;
    const { airplay, request, connect, receiver, hear } = await fixture(t, {
      uxplay: script,
    });
    await request("/api/settings/airplay", { body: { enabled: true } });
    const device = await connect(receiver.id, receiver.token);
    await until(() => !!device.state.liveSources?.length, 15_000);
    assert.equal(await senderOf(airplay()), "GStreamer");
    resultOk(
      await device.command({
        type: "playLive",
        sourceId: present(present(device.state.liveSources)[0]).id,
        deviceId: receiver.id,
      })
    );
    await until(() => scheduled(device)?.status === "playing", 30_000);
    const chunks = await hear();
    await until(() => Buffer.concat(chunks).length >= 48000 * 4 * 2);
    const decoded = Buffer.concat(chunks).subarray(-48000 * 4);
    const samples = Array.from({ length: decoded.length / 4 }, (_, index) =>
      decoded.readInt16LE(index * 4)
    );
    const crossings = samples
      .slice(1)
      .filter(
        (value, index) => value >= 0 !== present(samples[index]) >= 0
      ).length;
    const frequency = crossings / 2 / (samples.length / 48000);
    assert.ok(
      Math.abs(frequency - 440) < 15,
      `GStreamer's 440 Hz tone (${frequency.toFixed(1)} Hz)`
    );
    const quiet = samples.findIndex(
      (_, index) =>
        index + 480 <= samples.length &&
        samples
          .slice(index, index + 480)
          .every((value) => Math.abs(value) < 500)
    );
    assert.equal(
      quiet,
      -1,
      "no 10 ms of silence inside a segment of a continuous tone"
    );
  }
);

const realUxPlay = process.env.COUCH_TEST_UXPLAY;
const listening = async (pid: number) => {
  const handles = await readdir(`/proc/${pid}/fd`);
  const all = await Promise.all(
    handles.map((fd) => readlink(`/proc/${pid}/fd/${fd}`).catch(() => ""))
  );
  const sockets = new Set(
    all.flatMap(
      (link) => /^socket:\[(?<inode>\d+)\]$/u.exec(link)?.groups?.inode ?? []
    )
  );
  const connections = await readFile(`/proc/${pid}/net/tcp`, "utf8");
  const table = connections
    .split("\n")
    .slice(1)
    .map((line) => line.trim().split(/\s+/u));
  return table
    .filter((fields) => fields[3] === "0A" && sockets.has(present(fields[9])))
    .map((fields) =>
      Number.parseInt(present(present(fields[1]).split(":")[1]), 16)
    );
};
const ask = async (socket: NetSocket, sequence: number) => {
  socket.write(
    `GET /info RTSP/1.0\r\nCSeq: ${sequence}\r\nUser-Agent: AirPlay/800.0\r\n\r\n`
  );
  return String(((await once(socket, "data")) as [Buffer])[0]);
};
void test(
  "the real UxPlay starts with Couch's arguments, and a connection that never pairs publishes nothing",
  { skip: !linux || !realUxPlay, timeout: 60_000 },
  async (t) => {
    const { airplay, player, request, connect, hostToken, directory } =
      await fixture(t, {
        uxplay: `#!/bin/sh\nexec ${realUxPlay} "$@"\n`,
      });
    const log = t.mock.method(console, "log");
    await request("/api/settings/airplay", { body: { enabled: true } });
    await until(async () => {
      const { status } = await airplay();
      return ["ready", "error"].includes(status);
    }, 20_000);
    const state = await airplay();
    assert.equal(state.status, "ready", state.error ?? "");
    const host = await connect(Identity.generate().peerId, hostToken);
    const all = await readdir("/proc");
    const commands = await Promise.all(
      all
        .filter((entry) => /^\d+$/u.test(entry))
        .map(
          async (entry) =>
            [
              Number(entry),
              await readFile(`/proc/${entry}/cmdline`, "utf8").catch(() => ""),
            ] as const
        )
    );
    const pid =
      commands.find(([, command]) =>
        command.startsWith(`${realUxPlay}\0`)
      )?.[0] ?? 0;
    assert.ok(pid, "UxPlay runs");
    const ports = await listening(pid);
    assert.ok(ports.length, "UxPlay listens for senders");
    const variables = await readFile(`/proc/${pid}/environ`, "utf8");
    assert.ok(
      variables
        .split("\0")
        .includes(`HOME=${join(directory, "data", "airplay")}`)
    );
    const { createConnection } = await import("node:net");
    const logged = (line: string) =>
      log.mock.calls.filter((call) =>
        String(call.arguments[0]).endsWith(` ${line}`)
      ).length;
    const open = async () => {
      const socket = createConnection({
        host: "127.0.0.1",
        port: present(ports[0]),
      });
      await once(socket, "connect");
      return socket;
    };
    const first = await open(),
      second = await open();
    assert.match(await ask(first, 1), /^RTSP\/1\.0 200/u);
    await until(() => logged("airplay sender connected") === 1);
    assert.match(await ask(second, 1), /^RTSP\/1\.0 409/u);
    await sleep(500);
    assert.equal(await player(), "idle");
    assert.deepEqual(host.state.liveSources ?? [], []);
    first.end();
    await until(() => logged("airplay sender disconnected") === 1);
    assert.match(await ask(second, 2), /^RTSP\/1\.0 200/u);
    await until(() => logged("airplay sender connected") === 2);
    second.end();
    await until(() => logged("airplay sender disconnected") === 2);
    assert.deepEqual(host.state.liveSources ?? [], []);
    assert.equal(await statusOf(airplay()), "ready");
    const stopped = Date.now();
    await request("/api/settings/airplay", { body: { enabled: false } });
    await until(() => !alive(pid));
    assert.ok(
      Date.now() - stopped < 3_000,
      "UxPlay exits on SIGTERM without being killed"
    );
  }
);

const setupKeys = Buffer.from(
  "YnBsaXN0MDDXAQIDBAUGBwgJCgsMDQ5YZGV2aWNlSURTZWl2VGVrZXlVbW9kZWxUbmFtZVp0aW1pbmdQb3J0XnRpbWluZ1Byb3RvY29sXxARMDI6MDA6MDA6MDA6MDA6MDlPEBAAAAAAAAAAAAAAAAAAAAAATxBIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVFRlc3RdTm8gUElOIHNlbmRlchGyblNOVFAIFyAkKS80P05idcDF09YAAAAAAAABAQAAAAAAAAAPAAAAAAAAAAAAAAAAAAAA2g==",
  "base64"
);
const setupAudio = Buffer.from(
  "YnBsaXN0MDDRAQJXc3RyZWFtc6ED1gQFBgcICQoLDA0OD1thdWRpb0Zvcm1hdFtjb250cm9sUG9ydFJjdFdpc01lZGlhU3NwZlR0eXBlEgAEAAAQABACCREBYBBgCAsTFSIuOj1FSU5TVVdYWwAAAAAAAAEBAAAAAAAAABAAAAAAAAAAAAAAAAAAAABd",
  "base64"
);
const alacFrame = Buffer.from(
  "IAAQAAACwAACDQoBYf6SAN//jAAkDwgBAAAAAAAAAA/4Baf+AWj/gFo+o+iBhAAAAAgccOgKMAAgpgAMAII4ygQtxYFmFqpK/D7PVMTpFotGcYZ5vWkKCdA7h0SVzrKqzMIZKmXn291aWSkZKTTVaGnHHXC6tzLXvXiAz9S0EtlE+U92lpK7wFSKIaSrJHMmIirhxopVdRl0jPTJV7+byer3eCtlRgpUCoQmdrAripmRhDPixuxkaDPj5Pc0WrsSsoU5x9DI0Gl1zc5qwpxTQU2po+kqms7RSKIDiVaRTQrvCGhk97bUhTR/wFf4",
  "base64"
);
void test(
  "the real UxPlay sets up sound only for a sender that answers with the code",
  { skip: !linux || !realUxPlay, timeout: 60_000 },
  async (t) => {
    const { airplay, player, request, connect, hostToken } = await fixture(t, {
      uxplay: `#!/bin/sh\nexec ${realUxPlay} "$@"\n`,
    });
    await request("/api/settings/airplay", { body: { enabled: true } });
    await until(async () => {
      const { status } = await airplay();
      return ["ready", "error"].includes(status);
    }, 20_000);
    const state = await airplay();
    assert.equal(state.status, "ready", state.error ?? "");
    const host = await connect(Identity.generate().peerId, hostToken);
    const all = await readdir("/proc");
    const commands = await Promise.all(
      all
        .filter((entry) => /^\d+$/u.test(entry))
        .map(
          async (entry) =>
            [
              Number(entry),
              await readFile(`/proc/${entry}/cmdline`, "utf8").catch(() => ""),
            ] as const
        )
    );
    const pid =
      commands.find(([, command]) =>
        command.startsWith(`${realUxPlay}\0`)
      )?.[0] ?? 0;
    const [port] = await listening(pid);
    const { createConnection } = await import("node:net");
    const { createSocket } = await import("node:dgram");
    const { createCipheriv, createHash } = await import("node:crypto");
    const md5 = (text: string) => createHash("md5").update(text).digest("hex");
    const open = async () => {
      const socket = createConnection({
        host: "127.0.0.1",
        port: present(port),
      });
      t.after(() => socket.destroy());
      await once(socket, "connect");
      let sequence = 0;
      const setup = (body: Buffer, authorization?: string) => {
        const { promise, resolve, reject } = Promise.withResolvers<{
          status: number;
          headers: string;
          body: Buffer;
        }>();
        let data = Buffer.alloc(0);
        const got = (chunk: Buffer) => {
          data = Buffer.concat([data, chunk]);
          const end = data.indexOf("\r\n\r\n");
          if (end < 0) return;
          const headers = data.subarray(0, end).toString(),
            length = Number(
              /Content-Length: (?<bytes>\d+)/iu.exec(headers)?.groups?.bytes ??
                0
            );
          if (data.length < end + 4 + length) return;
          socket.off("data", got);
          socket.off("close", hungUp);
          resolve({
            status: Number(headers.split(" ")[1]),
            headers,
            body: data.subarray(end + 4, end + 4 + length),
          });
        };
        const hungUp = () => reject(new Error("UxPlay closed the connection"));
        socket.on("data", got);
        socket.once("close", hungUp);
        socket.write(
          `SETUP rtsp://127.0.0.1/1 RTSP/1.0\r\nCSeq: ${++sequence}\r\nContent-Type: application/x-apple-binary-plist\r\nContent-Length: ${body.length}\r\n${authorization ? `Authorization: ${authorization}\r\n` : ""}\r\n`
        );
        socket.write(body);
        return promise;
      };
      return { socket, setup };
    };
    const digest = (challenge: string, password: string) => {
      const nonce = present(
          /nonce="(?<nonce>[^"]+)"/u.exec(challenge)?.groups?.nonce
        ),
        uri = "rtsp://127.0.0.1/1";
      return `Digest username="AirPlay", realm="raop", nonce="${nonce}", uri="${uri}", response="${md5(`${md5(`AirPlay:raop:${password}`)}:${nonce}:${md5(`SETUP:${uri}`)}`)}"`;
    };
    const ports = (plist: Buffer) => {
      const size = present(plist.at(-26)),
        ref = present(plist.at(-25)),
        table = Number(plist.readBigUInt64BE(plist.length - 8));
      const int = (at: number, bytes: number) => plist.readUIntBE(at, bytes);
      const object = (id: number): unknown => {
        let at = int(table + id * size, size);
        const marker = present(plist[at++]),
          kind = marker >> 4;
        let count = marker & 15;
        if (count === 15 && kind !== 1) {
          const bytes = 1 << (present(plist[at++]) & 15);
          count = int(at, bytes);
          at += bytes;
        }
        if (kind === 1) return int(at, 1 << count);
        if (kind === 5) return plist.subarray(at, at + count).toString();
        if (kind === 10)
          return Array.from({ length: count }, (_, index) =>
            object(int(at + index * ref, ref))
          );
        if (kind === 13)
          return Object.fromEntries(
            Array.from({ length: count }, (_, index) => [
              object(int(at + index * ref, ref)),
              object(int(at + (count + index) * ref, ref)),
            ])
          );
        throw new Error(`unexpected binary plist object ${kind}`);
      };
      return present(
        (
          object(Number(plist.readBigUInt64BE(plist.length - 16))) as {
            streams: { dataPort: number; controlPort: number }[];
          }
        ).streams[0]
      );
    };
    const sync = async (stream: { controlPort: number }) => {
      const udp = createSocket("udp4");
      const isReady = Promise.withResolvers<void>();
      udp.bind(0, "127.0.0.1", isReady.resolve);
      await isReady.promise;
      t.after(() => udp.close());
      const packet = Buffer.alloc(20);
      packet[0] = 0x90;
      packet[1] = 0xd4;
      packet.writeUInt16BE(4, 2);
      packet.writeBigUInt64BE(
        (BigInt(Math.floor(Date.now() / 1000)) + 2208988800n) << 32n,
        8
      );
      udp.send(packet, stream.controlPort, "127.0.0.1");
      return udp;
    };
    const play = async (stream: { dataPort: number; controlPort: number }) => {
      const udp = await sync(stream);
      for (let index = 0; index < 240; index++) {
        const cipher = createCipheriv(
          "aes-128-cbc",
          Buffer.alloc(16),
          Buffer.alloc(16)
        );
        cipher.setAutoPadding(false);
        const whole = Math.floor(alacFrame.length / 16) * 16;
        const header = Buffer.alloc(12);
        header[0] = 0x80;
        header[1] = 0x60;
        header.writeUInt16BE(index, 2);
        header.writeUInt32BE(index * 352, 4);
        header.writeUInt32BE(0x1234, 8);
        udp.send(
          Buffer.concat([
            header,
            cipher.update(alacFrame.subarray(0, whole)),
            cipher.final(),
            alacFrame.subarray(whole),
          ]),
          stream.dataPort,
          "127.0.0.1"
        );
        await sleep(8);
      }
    };

    const stranger = await open();
    const challenged = await stranger.setup(setupKeys);
    assert.equal(challenged.status, 401);
    assert.match(
      challenged.headers,
      /WWW-Authenticate: Digest realm="raop", nonce="/u
    );
    assert.equal(
      await statusOf(
        stranger.setup(setupKeys, digest(challenged.headers, "wrong-code-here"))
      ),
      401
    );
    const hungUp = once(stranger.socket, "close");
    void stranger.setup(setupAudio).catch(() => {});
    await hungUp;
    await sleep(1_000);
    assert.deepEqual(host.state.liveSources ?? [], []);
    assert.equal(
      await player(),
      "idle",
      "a sender without the code holds no update off"
    );
    assert.equal(await statusOf(airplay()), "ready");

    const { code } = await airplay();
    const known = await open();
    const challenge = await known.setup(setupKeys);
    assert.equal(challenge.status, 401);
    assert.equal(
      await statusOf(known.setup(setupKeys, digest(challenge.headers, code))),
      200
    );
    const audio = await known.setup(setupAudio);
    assert.equal(audio.status, 200);
    const stream = ports(audio.body);
    await sync(stream);
    const elsewhere = Object.values(networkInterfaces())
      .flat()
      .find((entry) => entry?.family === "IPv4" && !entry.internal)?.address;
    assert.ok(elsewhere, "the container has an address besides loopback");
    const intruder = createSocket("udp4");
    const done = Promise.withResolvers<void>();
    intruder.bind(0, elsewhere, done.resolve);
    await done.promise;
    t.after(() => intruder.close());
    for (let index = 0; index < 400; index++) {
      const header = Buffer.alloc(12);
      header[0] = 0x80;
      header[1] = 0x60;
      header.writeUInt16BE(index, 2);
      header.writeUInt32BE(index * 352, 4);
      header.writeUInt32BE(0x1234, 8);
      intruder.send(
        Buffer.concat([header, Buffer.from("200012000000025dc05dc1c0", "hex")]),
        stream.dataPort,
        elsewhere
      );
      await sleep(8);
    }
    await sleep(1_000);
    assert.deepEqual(
      host.state.liveSources ?? [],
      [],
      "sound from another address never reaches the sender's stream"
    );
    await play(stream);
    await until(
      () => host.state.liveSources?.[0]?.name === "AirPlay · No PIN sender",
      5_000
    );
    assert.ok(["loading", "playing"].includes(await player()));
    known.socket.destroy();
    await until(() => !host.state.liveSources?.length, 10_000);
  }
);
