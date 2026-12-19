import { afterEach, expect, mock, test } from "bun:test";
import type { EffectsGraphRuntime } from "@avoid.quest/media/opendaw";
import { createDefaultEffectConfig } from "@avoid.quest/media/opendaw";
import type { FxSettings } from "../src/shared/fx";

// The insert switch is kit's; these tests watch which lane FX asks it for.
type Switch = {
  targets: string[];
  connected: string[];
  disconnected: string[];
  // The bypass fade's end, when the last switch asked to hear it; a newer switch cancels it, as kit's does.
  settle?: () => void;
  disposed: boolean;
};
const switches: Switch[] = [];
mock.module("@avoid.quest/media/effects", () => ({
  createInsertSwitch: () => {
    const insert: Switch = { targets: [], connected: [], disconnected: [], disposed: false };
    switches.push(insert);
    return {
      connect: (key: string) => insert.connected.push(key),
      disconnect: (key: string) => insert.disconnected.push(key),
      switchTo: (target: string, onSettled?: () => void) => {
        insert.targets.push(target);
        insert.settle = onSettled;
      },
      dispose: () => {
        insert.disposed = true;
      },
    };
  },
}));
const { createFxInsert } = await import("../src/client/session/opendaw-fx");

const node = () => ({ disconnect() {} });
const contextEvents = new EventTarget();
const context = {
  addEventListener: contextEvents.addEventListener.bind(contextEvents),
  createGain: node,
  removeEventListener: contextEvents.removeEventListener.bind(contextEvents),
  state: "running",
} as unknown as AudioContext;
const delay = { ...createDefaultEffectConfig("delay", "delay-1", 0), enabled: true };
const on: FxSettings = { enabled: true, effects: [delay] };
const off: FxSettings = { enabled: false, effects: [delay] };
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const isolate = (isolated: boolean) => {
  Object.defineProperty(globalThis, "crossOriginIsolated", { value: isolated, configurable: true });
  Object.defineProperty(globalThis, "AudioWorkletNode", { value: class {}, configurable: true });
};
afterEach(() => {
  switches.length = 0;
  isolate(false);
});

const fakeRuntime = (connected: Promise<boolean> | boolean = true) => {
  const runtime = {
    synced: [] as (readonly unknown[])[],
    cleaned: false,
    cleanups: 0,
    // What the runtime was given to report its worklet stopping.
    onError: (_error: unknown) => {},
    connectSound: () => Promise.resolve(connected),
    syncEffects: (_sound: string, effects: readonly unknown[]) => runtime.synced.push(effects),
    cleanup: () => {
      runtime.cleaned = true;
      runtime.cleanups++;
      // openDAW reports a cleanup's own trouble through onError too; FX must not take it for a new failure.
      runtime.onError(new Error("cleanup"));
    },
  };
  return runtime;
};
// Each start takes the next runtime (the last one repeats); a deferred start waits for `gate`.
const fx = (
  runtimes: ReturnType<typeof fakeRuntime>[] | ReturnType<typeof fakeRuntime>,
  gate?: Promise<void>,
) => {
  const problems: string[] = [];
  const queue = Array.isArray(runtimes) ? runtimes : [runtimes];
  let starts = 0;
  const insert = createFxInsert(
    context,
    node() as unknown as AudioNode,
    node() as unknown as AudioNode,
    (problem) => problems.push(problem),
    async (_context, onError) => {
      const runtime = queue[Math.min(starts++, queue.length - 1)]!;
      runtime.onError = onError;
      await gate;
      return { runtime: runtime as unknown as EffectsGraphRuntime, tempo: 120 };
    },
  );
  return { insert, problems, starts: () => starts };
};

test("openDAW loads only once FX is on, and its insert takes the sound when it runs", async () => {
  isolate(true);
  const runtime = fakeRuntime(),
    { insert, problems, starts } = fx(runtime);
  insert.update(off);
  await flush();
  expect(starts()).toBe(0);
  expect(switches[0]?.targets.at(-1)).toBe("bypass");
  insert.update(on);
  await flush();
  expect(starts()).toBe(1);
  expect(switches[0]?.connected).toEqual(["opendaw"]);
  expect(switches[0]?.targets.at(-1)).toBe("opendaw");
  expect(runtime.synced.at(-1)).toEqual(on.effects);
  // Off again before the fade released openDAW: the same runtime takes the sound back.
  insert.update(off);
  expect(switches[0]?.targets.at(-1)).toBe("bypass");
  insert.update(on);
  expect(switches[0]?.targets.at(-1)).toBe("opendaw");
  expect(runtime.cleaned).toBe(false);
  expect(starts()).toBe(1);
  expect(problems).toEqual([]);
  insert.dispose();
  expect(runtime.cleaned).toBe(true);
  expect(switches[0]?.disposed).toBe(true);
});

test("turning FX off while openDAW starts releases it once it arrives, and never switches to it", async () => {
  isolate(true);
  const gate = Promise.withResolvers<void>(),
    runtime = fakeRuntime(),
    { insert, problems } = fx(runtime, gate.promise);
  insert.update(on);
  await flush();
  insert.update(off);
  gate.resolve();
  await flush();
  expect(runtime.cleanups).toBe(1);
  expect(switches[0]?.connected).toEqual([]);
  expect(switches[0]?.targets).not.toContain("opendaw");
  expect(switches[0]?.targets.at(-1)).toBe("bypass");
  expect(problems).toEqual([]);
});

for (const [name, quiet] of [
  ["turning FX off", off],
  ["emptying its chain", { enabled: true, effects: [] }],
] as const)
  test(`${name} fades to dry and then releases openDAW; turning it on again starts a fresh one`, async () => {
    isolate(true);
    const first = fakeRuntime(),
      second = fakeRuntime(),
      { insert, problems, starts } = fx([first, second]);
    insert.update(on);
    await flush();
    expect(switches[0]?.targets.at(-1)).toBe("opendaw");
    insert.update(quiet);
    expect(switches[0]?.targets.at(-1)).toBe("bypass");
    // Released only once the fade has played out.
    expect(first.cleaned).toBe(false);
    switches[0]?.settle?.();
    expect(first.cleanups).toBe(1);
    expect(switches[0]?.disconnected).toEqual(["opendaw"]);
    insert.update(on);
    await flush();
    expect(starts()).toBe(2);
    expect(switches[0]?.connected).toEqual(["opendaw", "opendaw"]);
    expect(switches[0]?.targets.at(-1)).toBe("opendaw");
    expect(second.synced.at(-1)).toEqual(on.effects);
    expect(second.cleaned).toBe(false);
    expect(first.cleanups).toBe(1);
    expect(problems).toEqual([]);
  });

test("a suspended context releases openDAW at once when FX turns off", async () => {
  isolate(true);
  const runtime = fakeRuntime(),
    { insert } = fx(runtime);
  insert.update(on);
  await flush();
  Object.assign(context, { state: "suspended" });
  try {
    insert.update(off);
    expect(runtime.cleanups).toBe(1);
  } finally {
    Object.assign(context, { state: "running" });
  }
});

test("suspending the audio context during the bypass fade releases openDAW right away", async () => {
  isolate(true);
  const runtime = fakeRuntime(),
    { insert } = fx(runtime);
  insert.update(on);
  await flush();
  insert.update(off);
  // A repeated off update while already fading must keep watching for suspension.
  insert.update(off);
  expect(runtime.cleanups).toBe(0);
  Object.assign(context, { state: "suspended" });
  try {
    contextEvents.dispatchEvent(new Event("statechange"));
    expect(runtime.cleanups).toBe(1);
    switches[0]?.settle?.();
    expect(runtime.cleanups).toBe(1);
  } finally {
    Object.assign(context, { state: "running" });
  }
});

test("openDAW's worklet stopping while it plays switches to dry, releases it and reports once", async () => {
  isolate(true);
  const runtime = fakeRuntime(),
    { insert, problems } = fx(runtime);
  insert.update(on);
  await flush();
  expect(switches[0]?.targets.at(-1)).toBe("opendaw");
  runtime.onError(new Error("runAudioProcessor failed"));
  expect(switches[0]?.targets.at(-1)).toBe("bypass");
  expect(runtime.cleanups).toBe(1);
  expect(problems).toHaveLength(1);
  runtime.onError(new Error("runAudioProcessor failed again"));
  insert.update(on);
  await flush();
  expect(runtime.cleanups).toBe(1);
  expect(problems).toHaveLength(1);
  expect(switches[0]?.targets.at(-1)).toBe("bypass");
});

test("a page that isn't cross-origin isolated plays dry and says why, without loading openDAW", async () => {
  isolate(false);
  const runtime = fakeRuntime(),
    { insert, problems, starts } = fx(runtime);
  insert.update(on);
  await flush();
  expect(starts()).toBe(0);
  expect(switches[0]?.targets.at(-1)).toBe("bypass");
  expect(problems).toHaveLength(1);
});

test("an openDAW that can't start leaves the sound dry, reports once and releases itself", async () => {
  isolate(true);
  const runtime = fakeRuntime(Promise.reject(new Error("worklet failed"))),
    { insert, problems } = fx(runtime);
  insert.update(on);
  await flush();
  expect(switches[0]?.targets.at(-1)).toBe("bypass");
  expect(runtime.cleaned).toBe(true);
  expect(problems).toHaveLength(1);
  insert.update(on);
  await flush();
  expect(problems).toHaveLength(1);
});

test("unloading while openDAW starts releases it without switching the gone graph", async () => {
  isolate(true);
  const ready = Promise.withResolvers<boolean>(),
    runtime = fakeRuntime(ready.promise),
    { insert, problems } = fx(runtime);
  insert.update(on);
  await flush();
  insert.dispose();
  ready.resolve(true);
  await flush();
  expect(runtime.cleaned).toBe(true);
  expect(switches[0]?.targets).not.toContain("opendaw");
  expect(problems).toEqual([]);
});
