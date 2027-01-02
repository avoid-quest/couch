import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { EventEmitter } from "node:events";
import fs, { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { linuxBluetooth } from "../src/server/bluetooth-linux";
import { createSoundRouting } from "../src/server/sound-routing";
import type { SavedSoundProfile } from "../src/shared/sound";

const card = "bluez_card.AA_BB_CC_DD_EE_01",
  box = "bluez_output.AA_BB_CC_DD_EE_01.1",
  music = "a2dp-sink",
  call = "headset-head-unit",
  deaf = "handsfree-head-unit";
const wanted = { card, profile: music };
const allowed = () => {};

async function until(check: () => boolean) {
  for (let tries = 0; tries < 300 && !check(); tries++) await sleep(10);
  assert.ok(check());
}

function linuxComputer(t: TestContext, profiles = [music, call]) {
  let offered = profiles;
  const computer = {
    active: "off",
    sinks: ["speakers"],
    defaultSink: "speakers",
    plays: "speakers",
    isPaused: false,
    asked: new Array<string>(),
    turn(profile: string) {
      computer.active = profile;
      computer.sinks = profile === "off" ? ["speakers"] : ["speakers", box];
    },
    unplug() {
      computer.turn("off");
      offered = [];
      computer.plays = "speakers";
      computer.defaultSink = "speakers";
    },
    comesBack() {
      offered = profiles;
    },
  };
  const lists: Record<string, () => unknown> = {
    sinks: () =>
      computer.sinks.map((name, index) => ({
        index,
        name,
        volume: { left: { value: 32_768 } },
        properties: name === box ? { "device.name": card } : {},
      })),
    cards: () => [
      {
        index: 7,
        name: card,
        active_profile: computer.active,
        properties: { "api.bluez5.address": "aa:bb:cc:dd:ee:01" },
        profiles: {
          off: { sinks: 0, sources: 0, available: true },
          ...Object.fromEntries(
            offered.map((id) => [
              id,
              { sinks: 1, sources: id === call ? 1 : 0, available: true },
            ])
          ),
        },
      },
    ],
    "sink-inputs": () =>
      computer.isPaused
        ? []
        : [
            {
              index: 3,
              sink: computer.sinks.indexOf(computer.plays),
              properties: { "application.process.id": String(process.ppid) },
            },
          ],
  };
  const changes: Record<string, (to: string) => void> = {
    "set-card-profile": (to) => computer.turn(to),
    "move-sink-input": (to) => {
      computer.plays = to;
    },
    "set-default-sink": (to) => {
      computer.defaultSink = to;
    },
  };
  const odd: Record<string, string> = {};
  const exists = fs.existsSync,
    readdir = fs.readdirSync;
  t.mock.method(
    fs,
    "existsSync",
    (path: fs.PathLike) => path === "/usr/bin/pactl" || exists(path)
  );
  t.mock.method(fs, "readdirSync", (...given: Parameters<typeof readdir>) =>
    given[0] === "/proc" ? [] : readdir(...given)
  );
  t.mock.method(
    childProcess,
    "execFile",
    (
      _file: string,
      args: string[],
      _options: object,
      done: (error: Error | null, stdout: string) => void
    ) => {
      const change = changes[args[0] ?? ""];
      if (change) computer.asked.push(args.join(" "));
      change?.(args.at(-1) ?? "");
      const list = args.at(-1) ?? "";
      const answer =
        args[0] === "get-default-sink"
          ? computer.defaultSink
          : (odd[list] ?? JSON.stringify(lists[list]?.() ?? null));
      setImmediate(() => done(null, answer));
    }
  );
  t.mock.method(childProcess, "spawn", () =>
    Object.assign(new EventEmitter(), {
      stdout: new PassThrough(),
      kill: () => true,
    })
  );
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  return { computer, changes, odd };
}

async function routingOf(
  t: TestContext,
  saved: { output: string; profile: SavedSoundProfile | null },
  isPlaying = false
) {
  const interruptions: string[] = [];
  const routing = createSoundRouting({
    saved: () => saved.output,
    savedProfile: () => saved.profile,
    save: (output, profile) => {
      saved.output = output;
      if (profile !== undefined) saved.profile = profile;
    },
    active: () => isPlaying,
    lost: (message) => interruptions.push(message),
    changed() {},
  });
  t.after(() => routing.close());
  await until(() => routing.state.observedOutput !== null);
  return { routing, saved, interruptions };
}

void test("a Bluetooth speaker that connects slowly plays once its sound is there", async (t) => {
  const { computer, changes } = linuxComputer(t);
  changes["set-card-profile"] = (to) =>
    void sleep(150)
      .then(() => {
        computer.active = to;
      })
      .then(() => sleep(150))
      .then(() => computer.turn(to));
  const { routing, saved } = await routingOf(t, {
    output: "speakers",
    profile: null,
  });
  await routing.profile(wanted, allowed);
  assert.deepEqual(saved, {
    output: box,
    profile: { ...wanted, bluetoothAddress: "AA:BB:CC:DD:EE:01" },
  });
  assert.equal(computer.plays, box);
  assert.equal(computer.defaultSink, box);
  assert.equal(routing.state.error, null);
  assert.equal(routing.state.selectedBluetoothAddress, "AA:BB:CC:DD:EE:01");
});

void test("a Bluetooth speaker that doesn't come within two seconds gives the sound back", async (t) => {
  const { computer, changes } = linuxComputer(t);
  computer.sinks.push("hdmi");
  changes["set-card-profile"] = () => {
    computer.plays = "hdmi";
  };
  const { routing, saved } = await routingOf(t, {
    output: "speakers",
    profile: null,
  });
  await assert.rejects(
    routing.profile(wanted, allowed),
    /Nothing is connected there\. Choose others\./u
  );
  assert.equal(saved.output, "speakers");
  assert.deepEqual(computer.asked, [
    `set-card-profile ${card} ${music}`,
    `set-card-profile ${card} off`,
    "move-sink-input 3 speakers",
    "set-default-sink speakers",
  ]);
  assert.equal(computer.plays, "speakers");
  assert.equal(computer.defaultSink, "speakers");
  assert.equal(routing.prepare(), "speakers");
});

for (const [step, when] of [
  ["move-sink-input", "as the sound moves there"],
  ["set-default-sink", "at the last step"],
] as const)
  void test(`a speaker that leaves ${when} gives the sound back to the ones before`, async (t) => {
    const { computer, changes } = linuxComputer(t);
    const change = changes[step];
    changes[step] = (to) => {
      if (to !== box) return change?.(to);
      computer.unplug();
      computer.sinks.push("hdmi");
      computer.plays = "hdmi";
      computer.defaultSink = "hdmi";
    };
    computer.turn(music);
    const { routing, saved } = await routingOf(t, {
      output: "speakers",
      profile: null,
    });
    await assert.rejects(
      routing.select(box, allowed),
      /The sound didn't move there\. Try again\./u
    );
    assert.equal(saved.output, "speakers");
    assert.equal(computer.plays, "speakers");
    assert.equal(computer.defaultSink, "speakers");
    assert.equal(routing.prepare(), "speakers");
  });

void test("a headset that offers only its profile for calls isn't taken for music", async (t) => {
  const { computer } = linuxComputer(t, [call, deaf]);
  const { routing } = await routingOf(t, {
    output: "speakers",
    profile: null,
  });
  for (const profile of [call, deaf, music])
    await assert.rejects(
      routing.profile({ card, profile }, allowed),
      /Those speakers are gone\. Choose others\./u
    );
  assert.deepEqual(computer.asked, []);
  assert.equal(routing.prepare(), "speakers");
});

void test("a speaker that goes while it plays stops the sound, and is taken again when it's back", async (t) => {
  const { computer } = linuxComputer(t);
  computer.turn(music);
  computer.plays = box;
  computer.defaultSink = box;
  const { routing, saved, interruptions } = await routingOf(
    t,
    {
      output: box,
      profile: { ...wanted, bluetoothAddress: "AA:BB:CC:DD:EE:01" },
    },
    true
  );
  computer.unplug();
  await routing.check();
  assert.deepEqual(interruptions, [
    "Your speakers are gone. Connect them again or choose others, then press Play.",
  ]);
  assert.throws(() => routing.prepare(), /Your speakers are gone/u);
  assert.equal(saved.output, box);
  assert.deepEqual(computer.asked, []);
  computer.isPaused = true;
  computer.comesBack();
  await routing.check();
  assert.equal(
    interruptions.at(-1),
    "Waiting for your speakers. Press Play when they're back."
  );
  assert.deepEqual(computer.asked, [
    `set-card-profile ${card} ${music}`,
    `set-default-sink ${box}`,
  ]);
  assert.equal(routing.state.error, null);
  assert.equal(routing.prepare(), box);
});

void test("odd answers from pactl stop the sound only when nothing can be read from them", async (t) => {
  const { odd } = linuxComputer(t);
  odd.sinks = JSON.stringify([{ index: 0, name: "speakers" }]);
  odd.cards = JSON.stringify([
    { index: 7, name: card },
    { index: 8, name: "hdmi", profiles: {}, properties: {} },
  ]);
  const { routing, interruptions } = await routingOf(
    t,
    { output: "speakers", profile: null },
    true
  );
  assert.equal(routing.prepare(), "speakers");
  assert.equal(routing.state.volume, null);
  for (const answer of ["Connection failure: Timeout", "null", '[{"name":5}]'])
    for (const list of ["sinks", "cards"]) {
      const before = odd[list] ?? "";
      odd[list] = answer;
      await routing.check();
      assert.throws(() => routing.prepare(), /Couch lost your speakers/u);
      odd[list] = before;
      await routing.check();
      assert.equal(routing.prepare(), "speakers");
    }
  assert.equal(interruptions.length, 6);
});

void test("a bluetoothctl that doesn't answer is given up after four seconds", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "couch-bluetooth-"));
  t.after(() => rmSync(directory, { recursive: true }));
  const program = join(directory, "bluetoothctl");
  writeFileSync(program, "#!/bin/sh\nexec sleep 20\n", { mode: 0o755 });
  await assert.rejects(
    linuxBluetooth(program).request({ op: "read", owner: "phone" }),
    /Bluetooth didn't answer\. Try again\./u
  );
});
