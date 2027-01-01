import { SecureRandom } from "effect/crypto";

import type { DeviceIdentity } from "../shared/devices";
import type { SoundState, SoundTest } from "../shared/sound";
import {
  ControllerError,
  json,
  requireAdministrator,
  settingField,
} from "./devices";
import { pulseSound, SoundError, type SoundProcess } from "./sound-pulse";
import type { createSoundRouting } from "./sound-routing";

type Options = {
  routing?: ReturnType<typeof createSoundRouting>;
  delay?: { get: () => number; set: (delay: number) => void };
  available: boolean;
  idle: () => boolean;
};
export function createSound(options: Options) {
  const backend = pulseSound();
  let test: SoundTest | null = null;
  let active: {
    process: SoundProcess;
    timer: ReturnType<typeof setTimeout>;
    monitor: ReturnType<typeof setInterval>;
  } | null = null;
  let starting = false;
  let closed = false;
  const finish = (
    status: SoundTest["status"],
    message: string | null = null
  ) => {
    if (!active) return;
    const current = active;
    active = null;
    current.process.stop();
    clearTimeout(current.timer);
    clearInterval(current.monitor);
    if (test) test = { ...test, status, message };
  };
  const state = async (): Promise<SoundState> => ({
    ...(await backend.inventory()),
    test,
    ...(options.routing ? { routing: options.routing.state } : {}),
    ...(options.delay ? { audioDelay: options.delay.get() } : {}),
    canTest:
      options.available && !closed && !starting && !active && options.idle(),
  });
  return {
    async handle(request: Request, identity: () => DeviceIdentity | null) {
      const authorize = () => {
        requireAdministrator(identity);
        if (closed)
          throw new ControllerError("The audio session is closing.", 503);
      };
      try {
        authorize();
        if (!options.available)
          return json({ error: "Sound controls aren't available here." }, 503);
        const path = new URL(request.url).pathname;
        if (
          path === "/api/sound/profile" &&
          request.method === "POST" &&
          options.routing
        ) {
          const profile = await settingField(request, "profile");
          authorize();
          if (starting || active)
            throw new ControllerError("Stop the sound test first.", 409);
          await options.routing.profile(profile, authorize);
          return json(await state());
        }
        if (
          path === "/api/sound/output" &&
          request.method === "POST" &&
          options.routing
        ) {
          const output = await settingField(request, "output");
          authorize();
          if (starting || active)
            throw new ControllerError("Stop the sound test first.", 409);
          await options.routing.select(output, authorize);
          return json(await state());
        }
        if (
          path === "/api/sound/delay" &&
          request.method === "POST" &&
          options.delay
        ) {
          const delay = await settingField(request, "delay");
          authorize();
          if (
            typeof delay !== "number" ||
            !Number.isFinite(delay) ||
            Math.abs(delay) > 60
          )
            throw new ControllerError(
              "Use an audio delay between -60 and 60 seconds.",
              400
            );
          options.delay.set(delay);
          return json(await state());
        }
        if (path === "/api/sound" && request.method === "GET")
          return json(await state());
        if (path === "/api/sound/stop" && request.method === "POST") {
          const id = await settingField(request, "testId");
          authorize();
          if (!test || test.id !== id)
            throw new ControllerError("This sound test has ended.", 409);
          finish("stopped", "Sound test stopped.");
          return json(await state());
        }
        if (path !== "/api/sound/test" || request.method !== "POST")
          return json({ error: "Not found." }, 404);
        const output = await settingField(request, "output");
        authorize();
        if (typeof output !== "string" || !output.length || output.length > 512)
          throw new ControllerError("Choose speakers that are connected.", 400);
        if (starting || active)
          throw new ControllerError("Stop the current sound test first.", 409);
        starting = true;
        try {
          const inventory = await backend.inventory();
          authorize();
          if (!options.idle())
            throw new ControllerError(
              "Something is playing. Stop it, then test the sound.",
              409
            );
          const sink = inventory.outputs.find((sink) => sink.id === output);
          if (!sink || sink.availability === "unavailable")
            throw new ControllerError(
              "Those speakers are gone. Choose others.",
              409
            );
          if (sink.testBlocked)
            throw new ControllerError(sink.testBlocked, 409);
          if (sink.muted)
            throw new ControllerError(
              "Those speakers are muted. Unmute them first.",
              409
            );
          const child = backend.start(sink.id);
          const id = SecureRandom.uuidV4Unsafe();
          test = {
            id,
            output: sink.id,
            observedOutput: null,
            status: "starting",
            endsAt: Date.now() + 3_000,
            message: null,
          };
          let checking = false;
          const check = async () => {
            if (!active || test?.id !== id || checking) return;
            if (!options.idle()) {
              finish(
                "stopped",
                "Something started playing, so the test stopped."
              );
              return;
            }
            checking = true;
            try {
              const route = await backend.route(child.pid);
              if (!active || test?.id !== id) return;
              if (route && route !== sink.id) {
                finish(
                  "error",
                  "The sound went to other speakers, so the test stopped."
                );
                return;
              }
              if (route)
                test = { ...test, observedOutput: route, status: "playing" };
              else if (test.status === "playing")
                finish("error", "The speakers are gone, so the test stopped.");
            } catch {
              if (active && test?.id === id)
                finish(
                  "error",
                  "Couch lost the speakers, so the test stopped."
                );
            } finally {
              checking = false;
            }
          };
          active = {
            process: child,
            timer: setTimeout(
              () =>
                finish(
                  test?.observedOutput ? "finished" : "error",
                  test?.observedOutput
                    ? "The test is over. Did you hear it?"
                    : "The test didn't reach those speakers. Try again."
                ),
              3_000
            ),
            monitor: setInterval(() => void check(), 100),
          };
          void child.exited.then((code) => {
            if (active?.process === child)
              finish(
                code === 0 && test?.observedOutput ? "finished" : "error",
                code === 0 && test?.observedOutput
                  ? "The test is over. Did you hear it?"
                  : "Couldn't finish the sound test."
              );
          });
          void check();
          return json(await state());
        } finally {
          starting = false;
        }
      } catch (error) {
        if (error instanceof ControllerError)
          return json({ error: error.message }, error.status);
        return json(
          {
            error:
              error instanceof SoundError
                ? error.message
                : "Couldn't read sound settings.",
          },
          503
        );
      }
    },
    interrupt() {
      if (!options.idle())
        finish("stopped", "Something started playing, so the test stopped.");
    },
    close() {
      closed = true;
      finish("stopped", "The TV is closing; the sound test stopped.");
    },
  };
}
