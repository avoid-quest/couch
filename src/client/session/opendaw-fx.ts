import { createInsertSwitch } from "@avoid.quest/media/effects";
import type { EffectsGraphRuntime } from "@avoid.quest/media/opendaw";
import { DEFAULT_FX_SETTINGS, fxActive, type FxSettings } from "../../shared/fx";

type StartRuntime = (
  context: AudioContext,
  onError: (error: unknown) => void,
) => Promise<{ runtime: EffectsGraphRuntime; tempo: number }>;

// openDAW, its worklets and its WASM load only once a listener turns FX on.
const startOfficialRuntime: StartRuntime = async (context, onError) => {
  const { DEFAULT_EFFECT_TEMPO, OfficialOpenDawRuntime } =
    await import("@avoid.quest/media/opendaw");
  const runtime = new OfficialOpenDawRuntime(context, { onError });
  // Couch knows no song tempo; tempo-synced Delay and Tidal count kit's default beat.
  return { runtime, tempo: DEFAULT_EFFECT_TEMPO };
};

/** openDAW's engine shares memory with its worklet, which only a cross-origin isolated page may. */
export const canRunFx = () =>
  globalThis.crossOriginIsolated === true &&
  typeof SharedArrayBuffer === "function" &&
  typeof AudioWorkletNode === "function";

const sound = "couch";

/**
 * Routes `input` to `output` dry, and through openDAW's effects while FX is on and running. openDAW (its worklet and
 * frame loop) runs only while FX is on: turning FX off fades to dry and then releases it, and turning it on again
 * starts a fresh one. A runtime that can't start or stops leaves the sound dry and reports why once; the next item
 * gets a fresh one.
 */
export function createFxInsert(
  context: AudioContext,
  input: AudioNode,
  output: AudioNode,
  report: (problem: string) => void,
  startRuntime: StartRuntime = startOfficialRuntime,
) {
  const insert = createInsertSwitch(input, output, ["opendaw"]);
  const send = context.createGain(),
    back = context.createGain();
  let settings = DEFAULT_FX_SETTINGS;
  let runtime: EffectsGraphRuntime | null = null;
  // Every start, stop and failure moves the generation on; a start that settles under an older one releases itself.
  let generation = 0;
  let state: "idle" | "starting" | "running" | "stopping" | "failed" | "disposed" = "idle";
  let unwatchStopState: (() => void) | undefined;

  const clearStopWatch = () => {
    unwatchStopState?.();
    unwatchStopState = undefined;
  };
  const release = () => {
    clearStopWatch();
    const current = runtime;
    runtime = null;
    if (!current) return;
    if (state !== "disposed") insert.disconnect("opendaw", send, back);
    current.cleanup();
  };
  const fail = (error: unknown) => {
    console.warn("FX stopped", error);
    generation++;
    state = "failed";
    insert.switchTo("bypass");
    release();
    report("FX couldn't run in this browser, so this item plays without it.");
  };
  const apply = () => {
    // Fading out to dry; another switch would cancel the release waiting for the fade.
    if (state === "stopping") return;
    if (state !== "running" || !runtime || !fxActive(settings)) {
      insert.switchTo("bypass");
      return;
    }
    try {
      runtime.syncEffects(sound, settings.effects);
      insert.switchTo("opendaw");
    } catch (error) {
      fail(error);
    }
  };
  const start = async () => {
    const startedAt = ++generation;
    state = "starting";
    let started: EffectsGraphRuntime | undefined;
    // Only the start or runtime FX still owns may fail it: one stopped, released or replaced since stays quiet.
    const failed = (error: unknown) => {
      if (started ? runtime === started : generation === startedAt && state === "starting")
        fail(error);
    };
    try {
      const result = await startRuntime(context, failed);
      started = result.runtime;
      if (generation !== startedAt || state !== "starting") {
        started.cleanup();
        return;
      }
      runtime = started;
      insert.connect("opendaw", send, back);
      const connected = await started.connectSound(sound, send, back, undefined, 2, {
        dryWet: 1,
        effects: settings.effects,
        tempo: result.tempo,
      });
      // Stopped or unloaded meanwhile: released already.
      if (runtime !== started) return;
      if (!connected) throw new Error("openDAW didn't take this sound");
      state = "running";
      apply();
    } catch (error) {
      failed(error);
    }
  };

  const stop = () => {
    if (state === "starting") {
      clearStopWatch();
      // The start in flight releases what it brings.
      generation++;
      state = "idle";
      insert.switchTo("bypass");
      release();
    } else if (state === "running") {
      clearStopWatch();
      const stoppedAt = ++generation;
      state = "stopping";
      const settle = () => {
        if (generation !== stoppedAt || state !== "stopping") return;
        state = "idle";
        release();
      };
      // A suspended context plays nothing to fade, and suspending mid-fade stops
      // the audio clock before switchTo's completion callback runs.
      if (context.state === "running") {
        const onStateChange = () => {
          if (context.state !== "running") settle();
        };
        context.addEventListener?.("statechange", onStateChange);
        unwatchStopState = () => context.removeEventListener?.("statechange", onStateChange);
        insert.switchTo("bypass", settle);
      } else {
        insert.switchTo("bypass");
        settle();
      }
    } else if (state !== "stopping") insert.switchTo("bypass");
  };

  return {
    update(next: FxSettings) {
      settings = next;
      if (!fxActive(next)) {
        stop();
        return;
      }
      // On again before the fade released it: keep the runtime (switching back cancels the release).
      if (state === "stopping") {
        clearStopWatch();
        state = "running";
      } else if (state === "idle") {
        if (!canRunFx()) {
          state = "failed";
          report("This browser can't run FX here, so this item plays without it.");
        } else void start();
      }
      apply();
    },
    dispose() {
      generation++;
      state = "disposed";
      insert.dispose();
      release();
      send.disconnect();
      back.disconnect();
    },
  };
}
