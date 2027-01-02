import { execFile, execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";

const frames = "128";
const realTimePriority = "10";
const niceness = -15;
const computingUs = "200000";

const outputThread = "AudioOutputDevi";
type Thread = { pid: string; tid: string; name: string; realTime: boolean };
export type LinuxSystem = {
  proc: string;
  run: (file: string, args: string[]) => Promise<unknown>;
  runSync: (file: string, args: string[]) => unknown;
};
const linux: LinuxSystem = {
  proc: "/proc",
  run: (file, args) => promisify(execFile)(file, args, { timeout: 2_000 }),
  runSync: (file, args) =>
    execFileSync(file, args, { timeout: 2_000, stdio: "pipe" }),
};
const rtkit = (
  verb: "call" | "get-property",
  ...args: string[]
): [string, string[]] => [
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
    const end = stat.lastIndexOf(")"),
      fields = stat.slice(end + 2).split(" ");
    return [
      {
        pid,
        tid,
        name: stat.slice(stat.indexOf("(") + 1, end),
        realTime: fields[38] === "1" || fields[38] === "2",
      },
    ];
  });
}

function whyUsualOutput({ proc, runSync }: LinuxSystem) {
  const user = process.getuid?.();
  if (user === undefined)
    throw new Error("Live's output needs to know whose programs run.");
  const mine = readdirSync(proc).filter(
    (pid) =>
      /^\d+$/u.test(pid) &&
      attempt(() => statSync(join(proc, pid)).uid) === user
  );
  for (const server of ["pipewire", "pipewire-pulse"]) {
    const loops = mine
      .filter(
        (pid) =>
          attempt(() =>
            readFileSync(join(proc, pid, "comm"), "utf8").trim()
          ) === server
      )
      .flatMap((pid) => threadsOf(proc, pid))
      .filter(({ name }) => name.startsWith("data-loop"));
    if (!loops.length) return `${server} doesn't play this computer's sound`;
    if (!loops.every(({ realTime }) => realTime))
      return `${server} doesn't run in real time`;
  }
  try {
    runSync(...rtkit("get-property", "MaxRealtimePriority"));
  } catch {
    return "rtkit doesn't answer";
  }
  return undefined;
}

async function comeFirst(
  { run }: LinuxSystem,
  app: string,
  page: string,
  threads: Thread[]
) {
  try {
    await run("/usr/bin/prlimit", ["--pid", page, `--rttime=${computingUs}`]);
    await Promise.all(
      threads.map(({ pid, tid }) => {
        const [method, types, value] =
          pid === app
            ? ["MakeThreadHighPriorityWithPID", "tti", `${niceness}`]
            : ["MakeThreadRealtimeWithPID", "ttu", realTimePriority];
        return run(...rtkit("call", method, types, "--", pid, tid, value));
      })
    );
  } catch (error) {
    return `rtkit refused: ${error instanceof Error ? error.message.trim().split("\n").at(-1) : String(error)}`;
  }
  return undefined;
}

type CommandLine = Pick<
  Electron.CommandLine,
  "appendSwitch" | "getSwitchValue"
>;
const openingMs = 2_000;

export function createLiveOutput(
  commandLine: CommandLine,
  system: LinuxSystem = linux
) {
  let said: string | undefined;
  const say = (why: string | undefined) => {
    const line = `Live's output: ${why ? `512 frames, as ${why}` : `${frames} frames`}`;
    // oxlint-disable-next-line no-console -- The app's log is what it prints, and main.ts writes that to couch.log.
    if (line !== said) console.log(line);
    said = line;
  };
  const why = whyUsualOutput(system);
  say(why);
  if (why) return undefined;
  commandLine.appendSwitch(
    "disable-features",
    [commandLine.getSwitchValue("disable-features"), "AudioServiceOutOfProcess"]
      .filter(Boolean)
      .join(",")
  );
  const usual = () => commandLine.appendSwitch("audio-buffer-size", "0");
  usual();

  const app = `${process.pid}`;
  const passed = (page: string) =>
    [
      { pid: app, name: "threaded-ml" },
      { pid: page, name: outputThread },
      { pid: page, name: "Realtime AudioW" },
    ].map((way) => ({
      ...way,
      threads: threadsOf(system.proc, way.pid).filter(
        ({ name }) => name === way.name
      ),
    }));
  let before: string[] = [],
    opening: ReturnType<typeof setTimeout> | undefined;
  const isNew = ({ tid }: Thread) => !before.includes(tid);
  return {
    opens(page: number) {
      before = passed(`${page}`).flatMap(({ threads }) =>
        threads.map(({ tid }) => tid)
      );
      commandLine.appendSwitch("audio-buffer-size", frames);
      clearTimeout(opening);
      opening = setTimeout(usual, openingMs);
    },
    async stays(page: number) {
      const end = performance.now() + openingMs;
      let way = passed(`${page}`);
      while (
        !way.some(
          ({ name, threads }) => name === outputThread && threads.some(isNew)
        ) &&
        performance.now() < end
      ) {
        // oxlint-disable-next-line no-await-in-loop -- It looks again only once some time has passed.
        await sleep(20);
        way = passed(`${page}`);
      }
      clearTimeout(opening);
      usual();
      const missing = way
        .filter(({ threads }) => !threads.length)
        .map(({ name }) => name);
      const its = way.flatMap(({ threads }) =>
        threads.some(isNew) ? threads.filter(isNew) : threads
      );
      const refused = missing.length
        ? `Chromium has no thread ${missing.join(" or ")}`
        : await comeFirst(system, app, `${page}`, its);
      say(refused);
      return !refused;
    },
  };
}
