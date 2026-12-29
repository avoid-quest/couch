import { execFile, execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";

// How soon Live is heard on a Linux computer. Chromium asks its Pulse server to hold three of its buffers, and the
// sound card's step follows them: 43 ms with its usual 512 frames, 14 with these. That leaves a page 2.7 ms to answer,
// which holds beside other work only where the threads on the way run before it. PipeWire gets that from rtkit, which
// gives it to any program of the same user; Chromium wants it too, but may not set it itself (platform_thread_linux.cc).
const frames = "128";
// Below PipeWire's own 20, which has to come first.
const realTimePriority = "10";
// The most rtkit gives.
const niceness = -15;
// The most rtkit accepts: Linux ends a program whose real-time thread computes for this long on end (0.2 s). Live's
// never did for 8 ms. The app loads a page that ended again.
const computingUs = "200000";

// Of Chromium's thread names Linux keeps 15 characters.
const outputThread = "AudioOutputDevi";
type Thread = { pid: string; tid: string; name: string; niceness: number; realTime: boolean };
export type LinuxSystem = {
  /** Where /proc is. */
  proc: string;
  /** Runs a program to its end; throws when it fails. */
  run(file: string, args: string[]): Promise<unknown>;
  runSync(file: string, args: string[]): unknown;
};
const linux: LinuxSystem = {
  proc: "/proc",
  run: (file, args) => promisify(execFile)(file, args, { timeout: 2_000 }),
  runSync: (file, args) => execFileSync(file, args, { timeout: 2_000, stdio: "pipe" }),
};
const rtkit = (verb: "call" | "get-property", ...args: string[]): [string, string[]] => [
  "/usr/bin/busctl",
  [
    "--system",
    verb,
    "org.freedesktop.RealtimeKit1",
    "/org/freedesktop/RealtimeKit1",
    "org.freedesktop.RealtimeKit1",
    ...args,
  ],
];

// A process or thread may end while it's read.
const attempt = <T>(read: () => T) => {
  try {
    return read();
  } catch {
    return undefined;
  }
};
function threadsOf(proc: string, pid: string): Thread[] {
  const tasks = join(proc, pid, "task");
  return (attempt(() => readdirSync(tasks)) ?? []).flatMap((tid) => {
    const stat = attempt(() => readFileSync(join(tasks, tid, "stat"), "utf8"));
    if (!stat) return [];
    // "tid (name) state …": the name may hold spaces and brackets. Fields 19 and 41 are the niceness and the policy,
    // 1 and 2 of which are real time (proc_pid_stat(5)).
    const end = stat.lastIndexOf(")"),
      fields = stat.slice(end + 2).split(" ");
    return [
      {
        pid,
        tid,
        name: stat.slice(stat.indexOf("(") + 1, end),
        niceness: Number(fields[16]),
        realTime: fields[38] === "1" || fields[38] === "2",
      },
    ];
  });
}

/** Why this computer can't have the short output; undefined when it can. */
function whyUsualOutput({ proc, runSync }: LinuxSystem) {
  const mine = readdirSync(proc).filter(
    (pid) =>
      /^\d+$/.test(pid) && attempt(() => statSync(join(proc, pid)).uid) === process.getuid!(),
  );
  // pipewire-pulse too: PipeWire may run for pictures alone, beside PulseAudio.
  for (const server of ["pipewire", "pipewire-pulse"]) {
    const loops = mine
      .filter(
        (pid) => attempt(() => readFileSync(join(proc, pid, "comm"), "utf8").trim()) === server,
      )
      .flatMap((pid) => threadsOf(proc, pid))
      .filter(({ name }) => name.startsWith("data-loop"));
    if (!loops.length) return `${server} doesn't play this computer's sound`;
    if (!loops.every(({ realTime }) => realTime)) return `${server} doesn't run in real time`;
  }
  try {
    runSync(...rtkit("get-property", "MaxRealtimePriority"));
  } catch {
    return "rtkit doesn't answer";
  }
  return undefined;
}

/**
 * Asks rtkit to run these threads before other work. Resolves why it doesn't, or nothing when it does. The app's own
 * only comes before others: real time would put the limit above on the whole app.
 */
async function comeFirst({ proc, run }: LinuxSystem, app: string, page: string, threads: Thread[]) {
  try {
    await run("/usr/bin/prlimit", ["--pid", page, `--rttime=${computingUs}`]);
    await Promise.all(
      threads.map(({ pid, tid }) => {
        const [method, types, value] =
          pid === app
            ? ["MakeThreadHighPriorityWithPID", "tti", `${niceness}`]
            : ["MakeThreadRealtimeWithPID", "ttu", realTimePriority];
        return run(...rtkit("call", method, types, "--", pid, tid, value));
      }),
    );
  } catch (error) {
    return `rtkit refused: ${error instanceof Error ? error.message.trim().split("\n").at(-1) : error}`;
  }
  const done = [app, page]
    .flatMap((pid) => threadsOf(proc, pid))
    .filter((thread) => (thread.pid === app ? thread.niceness <= niceness : thread.realTime))
    .map(({ tid }) => tid);
  return threads.every(({ tid }) => done.includes(tid)) ? undefined : "rtkit didn't do it";
}

type CommandLine = Pick<Electron.CommandLine, "appendSwitch" | "getSwitchValue">;
// Chromium starts an output up to 0.2 s after its page is told that it runs. One that never does gets this long.
const openingMs = 2_000;

/**
 * The short output for Live alone: songs and films have time, and with it would wake the computer eight times as often.
 * Undefined where this computer can't have it. Before the app is ready: it moves Chromium's sound into the app's own
 * process. There Chromium reads the size of its buffer from the command line whenever it opens an output, so the switch
 * has one only while Live's opens.
 */
export function createLiveOutput(commandLine: CommandLine, system: LinuxSystem = linux) {
  let said: string | undefined;
  // One line when it changes, not one for each output.
  const say = (why: string | undefined) => {
    const line = `Live's output: ${why ? `512 frames, as ${why}` : `${frames} frames`}`;
    if (line !== said) console.log(line);
    said = line;
  };
  const why = whyUsualOutput(system);
  say(why);
  if (why) return undefined;
  commandLine.appendSwitch(
    "disable-features",
    // Another switch of the same name would replace the one Couch was started with.
    [commandLine.getSwitchValue("disable-features"), "AudioServiceOutOfProcess"]
      .filter(Boolean)
      .join(","),
  );
  // 0 is Chromium's own choice. The switch stays, as Chromium's sound may read it while its value changes.
  const usual = () => commandLine.appendSwitch("audio-buffer-size", "0");
  usual();

  const app = `${process.pid}`;
  // What Live's sound passes on its way: the app hands it to PipeWire, the page plays it and works it out.
  const passed = (page: string) =>
    [
      { pid: app, name: "threaded-ml" },
      { pid: page, name: outputThread },
      { pid: page, name: "Realtime AudioW" },
    ].map((way) => ({
      ...way,
      threads: threadsOf(system.proc, way.pid).filter(({ name }) => name === way.name),
    }));
  let before: string[] = [],
    opening: ReturnType<typeof setTimeout> | undefined;
  const isNew = ({ tid }: Thread) => !before.includes(tid);
  return {
    /** The next output this page opens is Live's. */
    opens(page: number) {
      before = passed(`${page}`).flatMap(({ threads }) => threads.map(({ tid }) => tid));
      commandLine.appendSwitch("audio-buffer-size", frames);
      // Its page may end, or Live, before it opens one.
      clearTimeout(opening);
      opening = setTimeout(usual, openingMs);
    },
    /** Whether Live's output may stay. The page opens another when it may not. */
    async stays(page: number) {
      const end = performance.now() + openingMs;
      let way = passed(`${page}`);
      while (
        !way.some(({ name, threads }) => name === outputThread && threads.some(isNew)) &&
        performance.now() < end
      ) {
        await sleep(20);
        way = passed(`${page}`);
      }
      clearTimeout(opening);
      usual();
      const missing = way.filter(({ threads }) => !threads.length).map(({ name }) => name);
      // Its own threads, or those it shares with an output that was there before.
      const its = way.flatMap(({ threads }) =>
        threads.some(isNew) ? threads.filter(isNew) : threads,
      );
      const refused = missing.length
        ? `Chromium has no thread ${missing.join(" or ")}`
        : await comeFirst(system, app, `${page}`, its);
      say(refused);
      return !refused;
    },
  };
}
