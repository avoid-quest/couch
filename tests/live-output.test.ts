import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLiveOutput } from "../app/live-output";

const page = 4000;
let proc: string, switches: Map<string, string | undefined>, asked: string[][];
beforeEach(() => {
  proc = mkdtempSync(join(tmpdir(), "couch-proc-"));
  switches = new Map();
  asked = [];
});
afterEach(() => rmSync(proc, { recursive: true, force: true }));

// A thread as Linux tells of it: its niceness is field 19 of its stat, its policy field 41 (2 is real time).
const thread = (pid: number, tid: number, name: string, { niceness = 0, policy = 0 } = {}) => {
  const fields = Array.from({ length: 52 }, () => "0");
  fields[18] = `${niceness}`;
  fields[40] = `${policy}`;
  mkdirSync(join(proc, `${pid}/task/${tid}`), { recursive: true });
  writeFileSync(
    join(proc, `${pid}/task/${tid}/stat`),
    `${tid} (${name}) S ${fields.slice(3).join(" ")}\n`,
  );
};
const program = (pid: number, name: string) => {
  mkdirSync(join(proc, `${pid}/task`), { recursive: true });
  writeFileSync(join(proc, `${pid}/comm`), `${name}\n`);
};
const pipeWire = (policy: number) => {
  program(100, "pipewire");
  thread(100, 100, "pipewire", { niceness: -11 });
  thread(100, 101, "data-loop.0", { policy: 2 });
  program(200, "pipewire-pulse");
  thread(200, 201, "data-loop.0", { policy });
};
const system = (run: (args: string[]) => void = () => {}) => ({
  proc,
  run: async (file: string, args: string[]) => run([file, ...args]),
  runSync: (file: string, args: string[]) => run([file, ...args]),
});
const refuse = () => {
  throw new Error("Command failed\nCall failed: Access denied");
};
const commandLine = {
  appendSwitch: (name: string, value = "") => void switches.set(name, value),
  getSwitchValue: (name: string) => switches.get(name) ?? "",
};
// What the app does at its start, and says.
const start = (run?: (args: string[]) => void) => {
  using log = spyOn(console, "log").mockImplementation(() => {});
  const output = createLiveOutput(commandLine, system(run));
  return { output, said: log.mock.calls.flat().join() };
};

test("Live gets the short output only where PipeWire plays in real time and rtkit answers", () => {
  switches.set("disable-features", "Other");
  const usual = (run?: (args: string[]) => void) => {
    const { output, said } = start(run);
    expect(output).toBeUndefined();
    // Nothing about Chromium's sound changes there.
    expect(Object.fromEntries(switches)).toEqual({ "disable-features": "Other" });
    return said;
  };
  expect(usual()).toBe("Live's output: 512 frames, as pipewire doesn't play this computer's sound");
  // PipeWire for pictures alone, beside PulseAudio.
  program(100, "pipewire");
  thread(100, 101, "data-loop.0", { policy: 2 });
  expect(usual()).toContain("pipewire-pulse doesn't play");
  pipeWire(0);
  expect(usual()).toContain("pipewire-pulse doesn't run in real time");
  pipeWire(2);
  expect(usual(refuse)).toContain("rtkit doesn't answer");
  expect(start().said).toBe("Live's output: 128 frames");
  expect(Object.fromEntries(switches)).toEqual({
    "disable-features": "Other,AudioServiceOutOfProcess",
    "audio-buffer-size": "0",
  });
});

// What rtkit does when it agrees, by the call it got.
const grant = (args: string[]) => {
  asked.push(args);
  const [pid, tid] = args.slice(-3).map(Number) as [number, number];
  if (args.includes("MakeThreadHighPriorityWithPID"))
    thread(pid, tid, "threaded-ml", { niceness: -15 });
  if (args.includes("MakeThreadRealtimeWithPID"))
    thread(pid, tid, tid < page + 20 ? "AudioOutputDevi" : "Realtime AudioW", { policy: 2 });
};
const openLive = () => {
  thread(process.pid, 11, "threaded-ml");
  thread(page, page + 11, "AudioOutputDevi");
  thread(page, page + 21, "Realtime AudioW");
};

test("the short output is Live's alone, and only its own threads come before other work", async () => {
  using log = spyOn(console, "log").mockImplementation(() => {});
  // A song's output that plays on.
  thread(process.pid, 10, "threaded-ml");
  thread(page, page + 10, "AudioOutputDevi");
  pipeWire(2);
  const live = createLiveOutput(commandLine, system(grant))!;
  asked = [];
  live.opens(page);
  expect(switches.get("audio-buffer-size")).toBe("128");
  openLive();
  expect(await live.stays(page)).toBe(true);
  expect(switches.get("audio-buffer-size")).toBe("0");
  expect(asked.map((args) => args.at(-2)).toSorted()).toEqual(
    [`${page + 11}`, `${page + 21}`, "11", `${page}`].toSorted(),
  );
  // The app's own process never gets the limit under which Linux ends a program.
  expect(asked.filter(([file]) => file!.endsWith("prlimit")).map((args) => args[2])).toEqual([
    `${page}`,
  ]);
  expect(log.mock.calls.flat()).toEqual(["Live's output: 128 frames"]);
});

test.each([
  ["refuses", refuse],
  ["agrees and does nothing", () => {}],
])("Live's output doesn't stay when rtkit %s, and the log says why once", async (_, answer) => {
  using log = spyOn(console, "log").mockImplementation(() => {});
  pipeWire(2);
  const live = createLiveOutput(
    commandLine,
    system((args) => (args.includes("get-property") ? undefined : answer())),
  )!;
  for (let opened = 0; opened < 2; opened++) {
    live.opens(page);
    rmSync(join(proc, `${page}`), { recursive: true, force: true });
    openLive();
    thread(page, page + 12 + opened, "AudioOutputDevi");
    expect(await live.stays(page)).toBe(false);
    expect(switches.get("audio-buffer-size")).toBe("0");
  }
  expect(log.mock.calls.flat()).toEqual([
    "Live's output: 128 frames",
    expect.stringContaining("Live's output: 512 frames, as rtkit"),
  ]);
});

test("the short buffers don't stay for others when Live ends before its output opens", () => {
  using _log = spyOn(console, "log").mockImplementation(() => {});
  using later = spyOn(globalThis, "setTimeout");
  pipeWire(2);
  createLiveOutput(commandLine, system())!.opens(page);
  expect(switches.get("audio-buffer-size")).toBe("128");
  const [end] = later.mock.calls.at(-1)! as unknown as [() => void];
  end();
  expect(switches.get("audio-buffer-size")).toBe("0");
});
