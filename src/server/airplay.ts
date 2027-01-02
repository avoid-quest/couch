import { spawn, type ChildProcess } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { Readable } from "node:stream";

import { SecureRandom } from "effect/crypto";
import { constVoid } from "effect/Function";

import type { AirPlayAvailability, AirPlayState } from "../shared/airplay";
import { present } from "../shared/present";
import {
  createAudioIngress,
  createFramer,
  type RtpPacket,
} from "./airplay-audio";
import type { CaptureAudioPacket } from "./capture-audio";

export type AirPlaySessions = {
  started: (id: string, sender: string, timed: boolean) => void;
  audio: (id: string, packet: CaptureAudioPacket) => void;
  ended: (id: string) => void;
};

const restartWindow = 5 * 60_000,
  maxRestarts = 3;
const startTimeout = 20_000,
  quietLimit = 30 * 60_000;
const airPlayPackages =
  "gstreamer1.0-plugins-base, gstreamer1.0-plugins-good, gstreamer1.0-plugins-bad, gstreamer1.0-libav and libplist-2.0-4";
const executable = (path: string) => {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};
const which = (name: string) =>
  (process.env.PATH ?? "/usr/bin:/bin")
    .split(delimiter)
    .map((directory) => join(directory, name))
    .find(executable);
const label = (value: string) =>
  value.replace(/\p{C}/gu, "").trim().slice(0, 60);

function lines(stream: Readable, line: (text: string) => void) {
  let pending = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk: string) => {
    const parts = (pending + chunk).split("\n");
    pending = present(parts.pop(), "The end of a line");
    if (pending.length > 4096) pending = "";
    for (const part of parts) if (part.length <= 4096) line(part.trim());
  });
}

export function createAirPlay(options: {
  executable?: string;
  directory: string;
  enabled: boolean;
  network: () => boolean;
  name: () => string;
  identity: () => { code: string; deviceId: string; askCode: boolean };
  sessions: AirPlaySessions;
  changed: () => void;
  log?: (line: string) => void;
  platform?: NodeJS.Platform;
  tools?: { setpriv?: string; stdbuf?: string };
}) {
  const log = options.log ?? constVoid;
  const supported = (options.platform ?? process.platform) === "linux";
  const tools = options.tools ?? {
    setpriv: which("setpriv"),
    stdbuf: which("stdbuf"),
  };
  let enabled = options.enabled,
    closed = false,
    error: string | null = null;
  let child: ChildProcess | undefined,
    exited: Promise<void> | undefined,
    ready = false,
    name = "";
  let restarts: number[] = [],
    restartTimer: ReturnType<typeof setTimeout> | undefined;
  const stopping = new WeakSet<ChildProcess>();
  let connected = false,
    authenticated = false,
    streamSetUp = false,
    spent = false,
    sender = "",
    password = "";
  let session:
    | {
        id: string;
        sender: string;
        ingress: ReturnType<typeof createAudioIngress>;
        timer: ReturnType<typeof setInterval>;
        media: number;
      }
    | undefined;
  let pending = Promise.resolve();

  const wanted = () => {
    const { askCode, code } = options.identity();
    return askCode ? code : "";
  };
  const unavailable = () =>
    !supported
      ? "AirPlay works only when Couch runs on Linux."
      : !options.executable || !executable(options.executable)
        ? "This Couch came without AirPlay."
        : !tools.setpriv || !tools.stdbuf
          ? "AirPlay needs setpriv and stdbuf (util-linux and coreutils) on this computer."
          : null;
  const state = (): AirPlayState => {
    const missing = unavailable();
    const { code, askCode } = options.identity();
    return {
      enabled,
      status: !supported
        ? "unsupported"
        : missing
          ? "unavailable"
          : !enabled
            ? "off"
            : !options.network()
              ? "waiting"
              : error
                ? "error"
                : session
                  ? "receiving"
                  : ready
                    ? "ready"
                    : "starting",
      error: missing ?? (enabled ? error : null),
      name: options.name(),
      code,
      askCode,
      sender: session?.sender ?? null,
    };
  };

  const end = () => {
    if (!session) return;
    const { id, timer } = session;
    clearInterval(timer);
    session = undefined;
    log(`airplay ${id.slice(0, 8)} ended`);
    options.sessions.ended(id);
    options.changed();
  };
  const begin = (first: RtpPacket) => {
    const id = SecureRandom.uuidV4Unsafe(),
      ingress = createAudioIngress();
    ingress.place(first);
    const timed = ingress.timed();
    let position = 0,
      sequence = 0;
    const current = (session = {
      id,
      sender: sender || "AirPlay device",
      ingress,
      media: Date.now(),
      timer: setInterval(() => {
        const { pcm, at: startMs } = ingress.tick();
        if (session !== current) return;
        if (pcm.length) {
          if (timed && !position)
            log(
              `airplay ${id.slice(0, 8)} on the sender's time, ${Math.round(startMs - performance.now())} ms ahead`
            );
          for (let at = 0; at < pcm.length; at += 4096 * 4) {
            const part = pcm.subarray(at, at + 4096 * 4),
              samples = new Float32Array(part.length / 2);
            for (let i = 0; i < samples.length; i++)
              samples[i] = part.readInt16BE(i * 2) / 32768;
            options.sessions.audio(id, {
              generation: id,
              sequence: sequence++,
              samplePosition: position,
              capturedAtUs: Math.round(
                startMs * 1000 + (at / 4 / 44_100) * 1e6
              ),
              sampleRate: 44_100,
              channels: 2,
              pcm: samples,
            });
            position += samples.length / 2;
          }
        }
        if (Date.now() - current.media > quietLimit) end();
      }, 20),
    });
    current.timer.unref();
    log(
      `airplay ${id.slice(0, 8)} receiving${first.timed && !timed ? ", timed by arrival: the sender's time isn't usable" : ""}`
    );
    options.sessions.started(id, current.sender, timed);
    options.changed();
  };
  const media = (packets: RtpPacket[]) => {
    if (!packets.length || (!session && !(connected && authenticated))) return;
    for (const packet of packets)
      if (!session || !session.ingress.place(packet)) {
        end();
        begin(packet);
      }
    // oxlint-disable-next-line typescript/no-non-null-assertion -- begin has set it, and this runs for every packet that comes
    session!.media = Date.now();
  };
  const line = (text: string) => {
    let match: RegExpExecArray | null;
    if (!ready && text.startsWith("Initialized server socket")) {
      ready = true;
      options.changed();
    } else if (
      /^New connection \S+ identified as Connection type RAOP$/u.test(text)
    ) {
      end();
      connected = true;
      authenticated = !password;
      streamSetUp = false;
      sender = "";
      log("airplay sender connected");
    } else if (connected && text === "Client authentication success")
      authenticated = true;
    else if (
      connected &&
      (text === "RAOP initialized success" ||
        text === "Mirroring initialized successfully")
    )
      streamSetUp = true;
    else if (/^removing connection type RAOP socket \d+ /u.test(text)) {
      end();
      connected = false;
      log("airplay sender disconnected");
      if (authenticated && (password || streamSetUp)) {
        authenticated = false;
        spent = true;
        recycle();
      }
    } else if (
      (match =
        /^connection request from (?<sender>.*) \(.*\) with deviceID = /u.exec(
          text
        ))
    ) {
      if (connected && !session)
        sender = label(present(match[1], "The sender's name"));
    } else if (
      (match =
        /error while loading shared libraries: (?<library>[^:\s]+)/u.exec(text))
    )
      error = `AirPlay needs ${label(present(match[1], "The library's name"))}. Install ${airPlayPackages}.`;
    else if (/Required gstreamer (?:libav )?plugin/u.test(text))
      error = `AirPlay needs GStreamer. Install ${airPlayPackages}.`;
    else if (
      /dnssd_register_(?:raop|airplay) failed|mDNSResponder .* failed/u.test(
        text
      )
    )
      error =
        "AirPlay couldn't announce this Couch on the network. Allow multicast and UDP port 5353, then turn AirPlay off and on.";
  };

  const stop = async () => {
    clearTimeout(restartTimer);
    const current = child,
      done = exited;
    if (!current || !done) return;
    stopping.add(current);
    current.kill("SIGTERM");
    const kill = setTimeout(() => current.kill("SIGKILL"), 3_000);
    try {
      await done;
    } finally {
      clearTimeout(kill);
    }
  };
  const start = async () => {
    const directory = options.directory;
    await mkdir(join(directory, "cache"), { recursive: true, mode: 0o700 });
    const identity = options.identity(),
      startup = join(directory, "uxplayrc");
    name = options.name();
    password = wanted();
    ready = false;
    connected = false;
    authenticated = false;
    spent = false;
    sender = "";
    await writeFile(startup, password ? `pw ${password}\n` : "", {
      mode: 0o600,
    });
    await chmod(startup, 0o600);
    const args = [
      "--pdeathsig",
      "KILL",
      "--",
      present(tools.stdbuf, "stdbuf"),
      "-oL",
      "-eL",
      present(options.executable, "AirPlay's receiver"),
      "-rc",
      startup,
      "-n",
      name,
      "-nh",
      "-vs",
      "0",
      "-d",
      "1",
      "-async",
      "-vsync",
      "no",
      "-artp",
      "! rtpstreampay ! fdsink fd=3 sync=false",
      "-key",
      join(directory, "key.pem"),
      "-m",
      identity.deviceId,
    ];
    const {
      UXPLAYRC: _rc,
      XDG_CONFIG_HOMEDIR: _config,
      ...environment
    } = process.env;
    const spawned = (child = spawn(present(tools.setpriv, "setpriv"), args, {
      stdio: ["ignore", "pipe", "pipe", "pipe"],
      env: {
        ...environment,
        HOME: directory,
        XDG_CACHE_HOME: join(directory, "cache"),
      },
    }));
    // oxlint-disable-next-line promise/avoid-new -- it comes later, and something else waits for it
    exited = new Promise((resolve) => {
      spawned.once("close", () => resolve());
      spawned.once("error", () => resolve());
    });
    const current = (text: string) => {
      if (child === spawned && !spent) line(text);
    };
    lines(present(spawned.stdout, "What the receiver says"), current);
    lines(present(spawned.stderr, "What the receiver reports"), current);
    const frame = createFramer();
    const sound = spawned.stdio[3];
    if (!(sound instanceof Readable))
      throw new Error("The receiver's sound is missing.");
    sound.on("data", (chunk: Buffer) => {
      if (child !== spawned || spent) return;
      const framed = frame(chunk);
      if (framed) media(framed.packets);
      else {
        log("airplay audio framing failed; restarting the receiver");
        spawned.kill("SIGTERM");
      }
    });
    spawned.once("error", () => {
      error = "AirPlay didn't start. Turn it off and on.";
    });
    const timeout = setTimeout(() => {
      if (child === spawned && !ready) {
        error = "AirPlay didn't start. Turn it off and on.";
        spawned.kill("SIGKILL");
      }
    }, startTimeout);
    void exited.then(() => {
      clearTimeout(timeout);
      if (child !== spawned) return;
      child = undefined;
      exited = undefined;
      end();
      connected = false;
      authenticated = false;
      ready = false;
      if (stopping.has(spawned) || closed || !enabled) {
        options.changed();
        return;
      }
      const now = Date.now();
      restarts = [
        ...restarts.filter((time) => now - time < restartWindow),
        now,
      ];
      log(`airplay receiver stopped${error ? `: ${error}` : ""}`);
      if (!error && restarts.length > maxRestarts)
        error = "AirPlay keeps stopping. Turn it off and on.";
      if (!error) restartTimer = setTimeout(() => void reconcile(), 1_000);
      options.changed();
    });
  };
  const reconcile = () =>
    (pending = pending.catch(constVoid).then(async () => {
      const want = enabled && !closed && options.network() && !unavailable();
      if (child && (!want || name !== options.name() || password !== wanted()))
        await stop();
      if (!want || child || error) {
        options.changed();
        return;
      }
      try {
        await start();
      } catch {
        error = "AirPlay didn't start. Turn it off and on.";
      }
      options.changed();
    }));

  const recycle = () => {
    log("airplay receiver restarting for the next sender");
    pending = pending.catch(constVoid).then(stop);
    void reconcile();
  };

  if (enabled) void reconcile();
  return {
    availability: (): AirPlayAvailability =>
      !supported ? "unsupported" : unavailable() ? "unavailable" : "available",
    state,
    active: () => !!session,
    async setEnabled(value: boolean) {
      enabled = value;
      error = null;
      restarts = [];
      await reconcile();
    },
    async refresh() {
      await reconcile();
    },
    async renew() {
      error = null;
      restarts = [];
      await reconcile();
    },
    async close() {
      closed = true;
      end();
      await reconcile();
    },
  };
}
