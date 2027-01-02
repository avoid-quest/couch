import { execFile, spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";

import { constVoid } from "effect/Function";

import type {
  SoundInventory,
  SoundOutput,
  SoundProfile,
} from "../shared/sound";

type Card = {
  index: number;
  name: string;
  active_profile?: string;
  properties?: Record<string, string>;
  profiles?: Record<
    string,
    {
      description?: string;
      sinks?: number;
      sources?: number;
      available?: boolean;
    }
  >;
};
type Sink = {
  card?: number;
  properties?: Record<string, string>;
  flags?: string[];
  index: number;
  name: string;
  description?: string;
  state?: string;
  mute?: boolean;
  volume?: Record<string, { value: number }>;
  active_port?: string;
  ports?: { name: string; availability?: string }[];
};
type Stream = {
  index: number;
  sink: number;
  properties?: Record<string, string>;
};
export type SoundProcess = {
  pid: number;
  exited: Promise<number>;
  stop: () => void;
};
export type SoundBackend = {
  inventory: () => Promise<SoundInventory>;
  start: (output: string) => SoundProcess;
  route: (pid: number) => Promise<string | null>;
};
// @effect-diagnostics-next-line extendsNativeError:off -- thrown and caught outside the Effect failure channel
export class SoundError extends Error {
  override name = "SoundError";
}
export const hasPulseTools = () => existsSync("/usr/bin/pactl");
export const environment = (): Record<string, string> =>
  Object.fromEntries(
    [
      "HOME",
      "USER",
      "PATH",
      "XDG_RUNTIME_DIR",
      "PULSE_SERVER",
      "PULSE_COOKIE",
      "DBUS_SESSION_BUS_ADDRESS",
    ]
      .flatMap((name): [string, string][] => {
        const value = process.env[name];
        return value ? [[name, value]] : [];
      })
      .concat([["LC_ALL", "C"]])
  );
const querySound = (args: string[]): Promise<string> =>
  // oxlint-disable-next-line promise/avoid-new -- an error while it is set up has to refuse it as well
  new Promise((resolve, reject) => {
    if (!hasPulseTools()) {
      reject(
        new SoundError(
          "Linux sound controls need pactl. Install pulseaudio-utils, then try again."
        )
      );
      return;
    }
    execFile(
      "/usr/bin/pactl",
      args,
      {
        env: environment(),
        encoding: "utf8",
        timeout: 1_000,
        maxBuffer: 256 * 1024,
        killSignal: "SIGKILL",
      },
      (failure, stdout) => {
        if (!failure) return resolve(stdout.trim());
        reject(
          new SoundError(
            failure.code === "ENOENT"
              ? "Linux sound controls need pactl. Install pulseaudio-utils, then try again."
              : "Couch couldn't reach the Linux audio session. Run pactl info as the user running Couch and check that PulseAudio or PipeWire with pipewire-pulse is running. ALSA alone is not enough for Couch's sound controls."
          )
        );
      }
    );
  });

const rowsIn = <Row>(text: string) =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- pactl writes these lists, and a check would refuse what one of its versions leaves out
  JSON.parse(text) as Row[];

const bluetoothAddress = (card?: Card) => {
  const value =
    card?.properties?.["api.bluez5.address"] ??
    card?.properties?.["device.string"];
  return value && /^(?:[0-9A-F]{2}:){5}[0-9A-F]{2}$/iu.test(value)
    ? { bluetoothAddress: value.toUpperCase() }
    : {};
};

function soundProfiles(value: unknown): SoundProfile[] {
  if (!Array.isArray(value))
    throw new Error("This computer's sound didn't answer. Try again.");
  return value.slice(0, 128).flatMap((card: Card) => {
    if (typeof card.name !== "string" || !card.name || card.name.length > 512)
      throw new Error("This computer's sound didn't answer. Try again.");
    return Object.entries(card.profiles ?? {})
      .filter(([name]) => name.length <= 512)
      .map(([id, profile]) => ({
        ...bluetoothAddress(card),
        selectable:
          profile.sinks === 1 &&
          profile.sources === 0 &&
          (id.startsWith("output:") || id.startsWith("a2dp-sink")),
        card: card.name,
        id,
        name: `${card.properties?.["device.description"] || card.name} · ${profile.description || id}`.slice(
          0,
          200
        ),
        active: card.active_profile === id,
        available: profile.available === true,
      }));
  });
}

function soundOutputs(value: unknown, cards: Card[] = []): SoundOutput[] {
  if (!Array.isArray(value))
    throw new Error("This computer's sound didn't answer. Try again.");
  return value.slice(0, 128).map((sink: Sink) => {
    if (
      typeof sink.name !== "string" ||
      !sink.name ||
      sink.name.length > 512 ||
      typeof sink.index !== "number"
    )
      throw new Error("This computer's sound didn't answer. Try again.");
    const card =
      cards.find((one) => one.index === sink.card) ??
      cards.find((one) => one.name === sink.properties?.["device.name"]);
    const availability = sink.ports?.find(
      (port) => port.name === sink.active_port
    )?.availability;
    const volumes = Object.values(sink.volume ?? {})
      .map((channel) => channel.value)
      .filter((level) => Number.isFinite(level) && level >= 0);
    return {
      ...bluetoothAddress(card),
      ...(card ? { card: card.name } : {}),
      testBlocked: sink.flags?.includes("FLAT_VOLUME")
        ? "Couch can't test these speakers without changing how loud they are."
        : null,
      id: sink.name,
      name: (sink.description || sink.name).slice(0, 160),
      state: (sink.state || "Unknown").slice(0, 30),
      availability:
        availability === "available" || availability === "yes"
          ? "available"
          : availability === "not available" || availability === "no"
            ? "unavailable"
            : "unknown",
      muted: sink.mute === true,
      volume: volumes.length
        ? Math.round((Math.max(...volumes) / 65536) * 100)
        : null,
    };
  });
}

function testTone(): Uint8Array {
  const frames = 48_000 * 3;
  const bytes = new Uint8Array(frames * 4);
  const samples = new DataView(bytes.buffer);
  for (let frame = 9600; frame < frames; frame++) {
    const second = frame / 48_000;
    const fade = Math.min(1, (second - 0.2) / 0.03, (3 - second) / 0.03);
    const sample = Math.round(
      Math.sin(2 * Math.PI * (second < 1.6 ? 440 : 660) * second) *
        0.12 *
        32767 *
        fade
    );
    samples.setInt16(frame * 4 + (second < 1.6 ? 0 : 2), sample, true);
  }
  return bytes;
}

export function pulseSound(): SoundBackend {
  return {
    async inventory() {
      const [sinks, selected, cards] = await Promise.all([
        querySound(["--format=json", "list", "sinks"]),
        querySound(["get-default-sink"]),
        querySound(["--format=json", "list", "cards"]),
      ]);
      return {
        outputs: soundOutputs(JSON.parse(sinks), rowsIn<Card>(cards)),
        defaultOutput: selected || null,
        profiles: soundProfiles(JSON.parse(cards)),
      };
    },
    start(output) {
      const child = spawn(
        "/usr/bin/paplay",
        [
          "--raw",
          "--format=s16le",
          "--rate=48000",
          "--channels=2",
          "--latency-msec=50",
          "--volume=65536",
          `--device=${output}`,
          "--client-name=Couch sound test",
          "--stream-name=Couch sound test",
        ],
        { env: environment(), stdio: ["pipe", "ignore", "ignore"] }
      );
      // oxlint-disable-next-line promise/avoid-new -- it comes later, and something else waits for it
      const exited = new Promise<number>((resolve) => {
        child.once("error", () => resolve(-1));
        child.once("close", (code) => resolve(code ?? -1));
      });
      child.stdin.on("error", constVoid).end(testTone());
      return {
        pid: child.pid ?? -1,
        exited,
        stop: () => {
          child.kill("SIGKILL");
        },
      };
    },
    async route(pid) {
      const [inputs, sinks] = await Promise.all([
        querySound(["--format=json", "list", "sink-inputs"]),
        querySound(["--format=json", "list", "sinks"]),
      ]);
      const owned = rowsIn<Stream>(inputs).filter(
        (input) => input.properties?.["application.process.id"] === String(pid)
      );
      const routes = owned.map(
        (stream) =>
          rowsIn<Sink>(sinks).find((sink) => sink.index === stream.sink)?.name
      );
      if (routes.some((route) => route !== routes[0]))
        throw new Error("The player's audio streams have different routes.");
      return routes[0] ?? null;
    },
  };
}

function appProcesses() {
  const pids = new Set([String(process.ppid)]);
  for (const entry of readdirSync("/proc").filter((name) =>
    /^\d+$/u.test(name)
  )) {
    try {
      const [, name, parent] =
        /^\d+ \((?<name>.*)\) \S+ (?<parent>\d+)/su.exec(
          readFileSync(`/proc/${entry}/stat`, "utf8")
        ) ?? [];
      if (
        parent === String(process.ppid) ||
        (parent === String(process.pid) && name === "mpv")
      )
        pids.add(entry);
    } catch {}
  }
  return pids;
}

const appStreams = async () => {
  const pids = appProcesses();
  const inputs = await querySound(["--format=json", "list", "sink-inputs"]);
  return rowsIn<Stream>(inputs).filter((input) =>
    pids.has(input.properties?.["application.process.id"] ?? "")
  );
};

export function pulseRouting() {
  return {
    inventory: pulseSound().inventory,
    async route() {
      const [streams, sinks] = await Promise.all([
        appStreams(),
        querySound(["--format=json", "list", "sinks"]),
      ]);
      const routes = streams.map(
        (stream) =>
          rowsIn<Sink>(sinks).find((sink) => sink.index === stream.sink)?.name
      );
      if (routes.some((route) => route !== routes[0]))
        throw new Error("The player's audio streams have different routes.");
      return routes[0] ?? null;
    },
    async move(output: string) {
      for (const stream of await appStreams())
        // oxlint-disable-next-line no-await-in-loop -- moves the sound of one program after another
        await querySound(["move-sink-input", String(stream.index), output]);
    },
    async volume(output: string, volume: number) {
      await querySound(["set-sink-volume", output, `${volume}%`]);
    },
    async mute(output: string, muted: boolean) {
      await querySound(["set-sink-mute", output, muted ? "1" : "0"]);
    },
    async profile(card: string, profile: string) {
      await querySound(["set-card-profile", card, profile]);
    },
    async default(output: string) {
      await querySound(["set-default-sink", output]);
    },
  };
}
