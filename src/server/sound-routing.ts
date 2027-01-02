import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";

import { Predicate } from "effect";
import { constVoid } from "effect/Function";

import { present } from "../shared/present";
import type {
  SavedSoundProfile,
  SoundInventory,
  SoundRouteState,
} from "../shared/sound";
import { ControllerError } from "./devices";
import {
  environment,
  hasPulseTools,
  pulseRouting,
  SoundError,
} from "./sound-pulse";

type Options = {
  saved: () => string | null;
  savedProfile?: () => SavedSoundProfile | null;
  save: (output: string, profile?: SavedSoundProfile | null) => void;
  active: () => boolean;
  lost: (error: string) => void;
  changed: (state: SoundRouteState) => void;
};

function pactlSubscribe(
  onEvent: () => void,
  onExit: () => void
): { stop: () => void } {
  if (!hasPulseTools()) {
    queueMicrotask(onExit);
    return { stop: constVoid };
  }
  const child = spawn("/usr/bin/pactl", ["subscribe"], {
    env: environment(),
    stdio: ["ignore", "pipe", "ignore"],
  });
  let exited = false;
  const exit = () => {
    if (!exited) {
      exited = true;
      onExit();
    }
  };
  child.once("error", exit);
  child.once("spawn", onEvent);
  createInterface({ input: child.stdout })
    .on("line", (line) => {
      if (/on (?:sink|source|card|server) #/u.test(line)) onEvent();
    })
    .once("close", exit);
  return { stop: () => child.kill() };
}

export const soundRaised = (
  before: SoundRouteState | undefined,
  after: SoundRouteState
) =>
  !after.muted &&
  after.volume !== null &&
  typeof before?.volume === "number" &&
  (after.volume > before.volume || before.muted);

export function createSoundRouting(options: Options) {
  const backend = pulseRouting();
  let selected = options.saved();
  let snapshot: SoundRouteState = {
    selectedOutput: selected,
    observedOutput: null,
    volume: null,
    muted: false,
    error: "Checking this computer's sound.",
  };
  let closed = false,
    busy = false,
    changing = false;
  const publish = (value: SoundRouteState) => {
    if (closed) return;
    if (JSON.stringify(snapshot) === JSON.stringify(value)) return;
    snapshot = value;
    options.changed(value);
  };
  const output = (inventory: SoundInventory, name = selected) =>
    inventory.outputs.find(
      (one) => one.id === name && one.availability !== "unavailable"
    );
  const lost = (message: string) => {
    if (closed) return;
    publish({
      ...snapshot,
      observedOutput: null,
      volume: null,
      error: message,
    });
    if (options.active()) options.lost(message);
  };
  const profileFor = (inventory: SoundInventory, name: string) => {
    const card = output(inventory, name)?.card;
    const profile = inventory.profiles?.find(
      (one) => one.card === card && one.active
    );
    return profile
      ? {
          card: profile.card,
          profile: profile.id,
          ...(profile.bluetoothAddress
            ? { bluetoothAddress: profile.bluetoothAddress }
            : {}),
        }
      : null;
  };
  const refresh = async () => {
    let inventory = await backend.inventory();
    if (closed) return;
    if (!selected) {
      const initial = output(inventory, inventory.defaultOutput);
      if (!initial) throw new Error("No speakers found. Connect some.");
      options.save(initial.id, profileFor(inventory, initial.id));
      selected = initial.id;
    }
    const savedProfile = options.savedProfile?.();
    if (
      !output(inventory) &&
      savedProfile &&
      inventory.profiles?.some(
        (profile) =>
          profile.card === savedProfile.card &&
          profile.id === savedProfile.profile &&
          profile.available &&
          !profile.active
      )
    ) {
      lost("Waiting for your speakers. Press Play when they're back.");
      await backend.profile(savedProfile.card, savedProfile.profile);
      inventory = await backend.inventory();
    }
    const sink = output(inventory);
    if (!sink) {
      lost(
        "Your speakers are gone. Connect them again or choose others, then press Play."
      );
      return;
    }
    if (sink.testBlocked) {
      lost(
        "This computer ties every volume to its own. Turn off PulseAudio's flat volumes first."
      );
      return;
    }
    const missingProfile =
      options.savedProfile && !savedProfile
        ? profileFor(inventory, sink.id)
        : null;
    if (missingProfile) options.save(sink.id, missingProfile);
    if (inventory.defaultOutput !== selected) await backend.default(sink.id);
    const observed = await backend.route();
    if (closed) return;
    if (observed && observed !== selected) {
      lost(
        "The sound went to other speakers, so Couch stopped. Choose your speakers, then press Play."
      );
      return;
    }
    publish({
      selectedOutput: selected,
      observedOutput: observed,
      volume: sink.volume,
      muted: sink.muted,
      error: null,
    });
  };
  const check = async () => {
    pollWhileActive();
    if (busy || closed) return;
    busy = true;
    try {
      await refresh();
    } catch (error) {
      lost(
        error instanceof SoundError
          ? error.message
          : "Couch lost your speakers and stopped. Choose them again, then press Play."
      );
    } finally {
      busy = false;
    }
  };
  const mutate = async (work: () => Promise<void>) => {
    // oxlint-disable-next-line no-await-in-loop -- waits until the change before it is done
    while (busy && !closed) await sleep(10);
    if (closed) throw new ControllerError("The audio session is closing.", 503);
    busy = true;
    try {
      await work();
      await refresh();
    } finally {
      busy = false;
    }
  };
  const select = async (
    name: string,
    inventory: SoundInventory,
    authorize: () => void
  ) => {
    if (!output(inventory, name))
      throw new ControllerError("Those speakers are gone. Choose others.", 409);
    if (output(inventory, name)?.testBlocked)
      throw new ControllerError(
        "This computer ties every volume to its own. Turn off PulseAudio's flat volumes first.",
        409
      );
    const previous = selected;
    const hadStream = await backend.route();
    authorize();
    try {
      changing = true;
      await backend.move(name);
      if (hadStream) {
        const deadline = Date.now() + 2_000;
        // oxlint-disable-next-line no-await-in-loop -- looks again until the sound plays there
        while ((await backend.route()) !== name) {
          if (closed || Date.now() >= deadline)
            throw new ControllerError(
              "The sound didn't move there. Try again.",
              503
            );
          // oxlint-disable-next-line no-await-in-loop -- looks again until the sound plays there
          await sleep(50);
        }
      }
      authorize();
      await backend.default(name);
      const { defaultOutput } = await backend.inventory();
      if (defaultOutput !== name)
        throw new ControllerError(
          "The sound didn't move there. Try again.",
          503
        );
      authorize();
      options.save(name, profileFor(inventory, name));
      selected = name;
    } catch (error) {
      if (previous) await backend.move(previous).catch(constVoid);
      if (inventory.defaultOutput)
        await backend.default(inventory.defaultOutput).catch(constVoid);
      throw error;
    } finally {
      changing = false;
    }
  };
  let fallback: ReturnType<typeof setInterval> | undefined;
  let debounce: ReturnType<typeof setTimeout> | undefined;
  let subscription: { stop: () => void } | undefined;
  let respawn: ReturnType<typeof setTimeout> | undefined;
  const pollWhileActive = () => {
    const wanted = !closed && options.active();
    if (!!fallback === wanted) return;
    if (wanted) {
      fallback = setInterval(() => void check(), 5_000);
      fallback.unref?.();
    } else {
      clearInterval(fallback);
      fallback = undefined;
    }
  };
  const wake = () => {
    if (closed || debounce) return;
    debounce = setTimeout(() => {
      debounce = undefined;
      void check();
    }, 250);
    debounce.unref?.();
  };
  const listen = () => {
    if (closed) return;
    subscription = pactlSubscribe(wake, () => {
      subscription = undefined;
      wake();
      if (!closed) {
        respawn = setTimeout(listen, 5_000);
        respawn.unref?.();
      }
    });
  };
  void check();
  listen();
  return {
    get state() {
      const address = options.savedProfile?.()?.bluetoothAddress;
      return {
        ...snapshot,
        ...(address ? { selectedBluetoothAddress: address } : {}),
      };
    },
    check,
    prepare() {
      if (changing || closed || !selected || snapshot.error)
        throw new ControllerError(
          snapshot.error || "The speakers are changing. Try again in a moment.",
          409
        );
      return selected;
    },
    async select(name: unknown, authorize: () => void) {
      if (typeof name !== "string" || !name || name.length > 512)
        throw new ControllerError("Choose speakers that are connected.", 400);
      await mutate(async () => {
        const inventory = await backend.inventory();
        authorize();
        await select(name, inventory, authorize);
      });
    },
    async profile(value: unknown, authorize: () => void) {
      if (
        !Predicate.isObjectOrArray(value) ||
        !("card" in value) ||
        !("profile" in value)
      )
        throw new ControllerError("Choose speakers that are connected.", 400);
      await mutate(async () => {
        const inventory = await backend.inventory();
        authorize();
        const requested = inventory.profiles?.find(
          (profile) =>
            profile.card === value.card &&
            profile.id === value.profile &&
            profile.available &&
            profile.selectable
        );
        if (!requested)
          throw new ControllerError(
            "Those speakers are gone. Choose others.",
            409
          );
        const previous = inventory.profiles?.find(
          (profile) => profile.card === requested.card && profile.active
        );
        if (options.active())
          options.lost(
            "The speakers are changing. Press Play when they're ready."
          );
        changing = true;
        try {
          await backend.profile(requested.card, requested.id);
          const deadline = Date.now() + 2_000;
          let updated = await backend.inventory();
          while (
            !updated.profiles?.some(
              (profile) =>
                profile.card === requested.card &&
                profile.id === requested.id &&
                profile.active
            ) ||
            !updated.outputs.some(
              (one) =>
                one.card === requested.card &&
                one.availability !== "unavailable"
            )
          ) {
            if (closed || Date.now() >= deadline)
              throw new ControllerError(
                "Nothing is connected there. Choose others.",
                503
              );
            // oxlint-disable-next-line no-await-in-loop -- looks again until the card's output is there
            await sleep(50);
            // oxlint-disable-next-line no-await-in-loop -- looks again until the card's output is there
            updated = await backend.inventory();
          }
          authorize();
          const sink = present(
            updated.outputs.find(
              (one) =>
                one.card === requested.card &&
                one.availability !== "unavailable"
            ),
            "A speaker on that card"
          );
          await select(sink.id, updated, authorize);
        } catch (error) {
          if (previous)
            await backend.profile(previous.card, previous.id).catch(constVoid);
          if (selected) await backend.move(selected).catch(constVoid);
          if (inventory.defaultOutput)
            await backend.default(inventory.defaultOutput).catch(constVoid);
          throw error;
        } finally {
          changing = false;
        }
      });
    },
    async volume(volume: number, authorize: () => void) {
      await mutate(async () => {
        const inventory = await backend.inventory();
        authorize();
        if (!selected || !output(inventory))
          throw new ControllerError(
            "Your speakers are gone. Connect them again or choose others.",
            409
          );
        await backend.volume(selected, volume);
      });
    },
    async mute(muted: boolean, authorize: () => void) {
      await mutate(async () => {
        const inventory = await backend.inventory();
        authorize();
        if (!selected || !output(inventory))
          throw new ControllerError(
            "Your speakers are gone. Connect them again or choose others.",
            409
          );
        await backend.mute(selected, muted);
      });
    },
    close() {
      closed = true;
      clearInterval(fallback);
      clearTimeout(debounce);
      clearTimeout(respawn);
      subscription?.stop();
      subscription = undefined;
    },
  };
}
