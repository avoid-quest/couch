import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  effect,
  isContainerType,
  knobsOf,
  OPENDAW_EFFECTS,
  WRAPPER_PARAMETERS,
} from "@avoid.quest/media/opendaw";
import { createFxSaves, type FxSave } from "../src/client/components/fx-saves";
import { createFrontend } from "../src/server/frontend";
import { parseFxSettings, readFxSettings } from "../src/server/fx";
import { openStore } from "../src/server/store";
import { parseCommand } from "../src/server/validation";
import { DEFAULT_FX_SETTINGS, MAX_FX_EFFECTS, type FxSettings } from "../src/shared/fx";
import { FX_EFFECTS, isBandOff, OFFERED_FX_EFFECTS, turnKnob } from "../src/shared/fx-effects";

const delay = effect("Delay", "delay-1");
const reverb = effect("DattorroReverb", "reverb-1", { enabled: false, order: 1 });
const command = (settings: unknown) =>
  JSON.stringify({
    type: "command",
    requestId: "request",
    action: { type: "fx", playbackId: "playing", settings },
  });

test("FX commands admit complete chains of offered effects and refuse anything the controls couldn't write", () => {
  const settings = { enabled: true, effects: [delay, reverb] };
  expect(parseCommand(command(settings)).action).toEqual({
    type: "fx",
    playbackId: "playing",
    settings,
  });
  expect(parseCommand(command(DEFAULT_FX_SETTINGS)).action).toMatchObject({
    settings: DEFAULT_FX_SETTINGS,
  });
  const chain = (effects: unknown[]) => ({ enabled: true, effects });
  for (const settings of [
    null,
    [],
    { enabled: true },
    { enabled: "yes", effects: [] },
    { enabled: true, effects: [], extra: 1 },
    chain([{ ...delay, feedback: 2 }]),
    chain([{ ...delay, feedback: Number.NaN }]),
    chain([{ ...delay, feedback: "0.5" }]),
    chain([{ ...delay, unknown: 1 }]),
    chain([Object.fromEntries(Object.entries(delay).filter(([key]) => key !== "feedback"))]),
    chain([{ ...delay, id: "../escape" }]),
    chain([delay, { ...reverb, id: delay.id }]),
    chain([effect("Werkstatt", "code")]),
    chain([effect("AudioEffectComposite", "split")]),
    // Fields kit's decoder would fill in or normalize are not what the controls write.
    chain([{ ...delay, delayMillis: null, cross: null, delayMusical: null }]),
    chain([{ ...delay, delayMillis: null }]),
    chain([{ ...delay, delayMusical: "1/8" }]),
    chain([{ ...delay, delayMusical: 99 }]),
    chain([{ ...effect("Maximizer", "max"), lookahead: 1 }]),
    chain([{ ...delay, sidechain: { channelId: "other" } }]),
    chain([{ ...delay, feedback: Number.POSITIVE_INFINITY }]),
    chain([{ ...delay, feedback: -0.01 }]),
    chain([{ ...delay, enabled: 1 }]),
    chain([{ ...delay, order: 3 }]),
    chain([{ ...delay, type: "DattorroReverb" }]),
    chain([{ ...delay, type: "delay" }]),
    chain(
      Array.from({ length: MAX_FX_EFFECTS + 1 }, (_, order) => ({
        ...delay,
        id: `delay-${order}`,
        order,
      })),
    ),
  ]) {
    expect(() => parseCommand(command(settings))).toThrow();
  }
});

test("older queues migrate with FX off, and corrupt saved chains cannot reach openDAW", () => {
  const directory = mkdtempSync(join(tmpdir(), "couch-fx-store-")),
    path = join(directory, "couch.sqlite");
  try {
    const old = openStore(path);
    old.playback("old").saveMixTrim(73);
    old.close();
    const legacy = new DatabaseSync(path);
    legacy.exec("ALTER TABLE playback DROP COLUMN fx");
    legacy.close();
    const migrated = openStore(path);
    expect(migrated.playback("old").fx()).toEqual(DEFAULT_FX_SETTINGS);
    expect(migrated.playback("old").mixTrim()).toBe(73);
    const editor = new DatabaseSync(path);
    const read = (text: string) => {
      editor.prepare("UPDATE playback SET fx = ? WHERE id = 'old'").run(text);
      return migrated.playback("old").fx();
    };
    expect(read("not JSON")).toEqual(DEFAULT_FX_SETTINGS);
    // Rebuilt, not passed on.
    for (const bad of [{ feedback: 9 }, { feedback: null }, { unknown: 1 }])
      expect(read(JSON.stringify({ enabled: true, effects: [{ ...delay, ...bad }] }))).toEqual({
        enabled: true,
        effects: [delay],
      });
    const saved = { enabled: true, effects: [delay, reverb] };
    migrated.playback("old").saveFx(saved);
    expect(migrated.playback("old").fx()).toEqual(saved);
    expect(migrated.playback("unrelated").fx()).toEqual(DEFAULT_FX_SETTINGS);
    editor.close();
    migrated.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("Core serves its pages cross-origin isolated and openDAW's engine as WebAssembly", async () => {
  const directory = mkdtempSync(join(tmpdir(), "couch-fx-frontend-"));
  try {
    mkdirSync(join(directory, "opendaw", "wasm"), { recursive: true });
    writeFileSync(join(directory, "index.html"), "<!doctype html>");
    writeFileSync(join(directory, "opendaw", "processors.js"), "");
    writeFileSync(
      join(directory, "opendaw", "wasm", "engine.wasm"),
      new Uint8Array([0, 97, 115, 109]),
    );
    const frontend = createFrontend(directory);
    for (const [path, type] of [
      ["/", "text/html;charset=utf-8"],
      ["/opendaw/processors.js", "text/javascript;charset=utf-8"],
      ["/opendaw/wasm/engine.wasm", "application/wasm"],
    ]) {
      const response = await frontend(path);
      expect(response?.headers.get("Content-Type")).toBe(type);
      expect(response?.headers.get("Cross-Origin-Opener-Policy")).toBe("same-origin");
      expect(response?.headers.get("Cross-Origin-Embedder-Policy")).toBe("credentialless");
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("Core lets a browser keep only files that are named after their content", async () => {
  const directory = mkdtempSync(join(tmpdir(), "couch-frontend-cache-"));
  const kept = ["/assets/index-Bq3GnX_T.js", "/opendaw/3f9c0b7a12de4856/wasm/engine.wasm"];
  const asked = ["/index.html", "/", "/sw.js", "/assets/plain.wasm", "/opendaw/wasm/engine.wasm"];
  try {
    for (const path of [...kept, ...asked.filter((path) => path !== "/")]) {
      mkdirSync(dirname(join(directory, path)), { recursive: true });
      writeFileSync(join(directory, path), "");
    }
    const frontend = createFrontend(directory);
    for (const path of [...kept, ...asked])
      expect([path, (await frontend(path))?.headers.get("Cache-Control")]).toEqual([
        path,
        kept.includes(path) ? "public, max-age=31536000, immutable" : "no-cache",
      ]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("FX settings come back rebuilt from checked fields, never as the object that arrived", () => {
  const input = { enabled: true, effects: [delay] };
  const parsed = parseFxSettings(input);
  expect(parsed).toEqual(input);
  expect(parsed).not.toBe(input);
  expect(parsed?.effects[0]).not.toBe(delay);
  expect(parseCommand(command(input)).action).not.toHaveProperty("settings", input.effects);
});

test("FX offers all that openDAW has, but what stands in fx-effects.ts with its reason", () => {
  const offered = OFFERED_FX_EFFECTS.map(({ type }) => type);
  const missing = OPENDAW_EFFECTS.map(({ type }) => type).filter(
    (type) => !offered.includes(type) && !isContainerType(type),
  );
  expect(missing.toSorted()).toEqual([
    "Autotune",
    "Gate",
    "NeuralAmp",
    "PitchShifter",
    "Vocoder",
    "Werkstatt",
  ]);
  expect(offered).toContain("Corrode");
});

test("a chain with a Gate or a Vocoder still plays, though FX doesn't offer them", () => {
  const settings = {
    enabled: true,
    effects: [effect("Gate", "gate"), effect("Vocoder", "voice", { order: 1 })],
  };
  expect(readFxSettings(settings)).toEqual(settings);
  expect(parseFxSettings(settings)).toEqual(settings);
});

test("turning the gain of a band that openDAW starts off switches it on, and Core takes that", () => {
  const eq = effect("Revamp", "eq");
  const knob = (of: Parameters<typeof knobsOf>[0], name: string) => {
    const found = knobsOf(of).find(({ key }) => key === name);
    if (!found) throw new Error(`No ${name}`);
    return found;
  };
  const gain = knob("Revamp", "midBell.gain");
  expect(isBandOff(eq, gain)).toBe(true);
  const turned = turnKnob(eq, gain, 3);
  expect(turned).toEqual({ ...eq, "midBell.gain": 3, "midBell.enabled": true });
  expect(isBandOff(turned, gain)).toBe(false);
  expect(parseFxSettings({ enabled: true, effects: [turned] })?.effects).toEqual([turned]);
  // Its frequency and width move alone: it would come in at the +6 dB that it starts with.
  for (const name of ["midBell.frequency", "midBell.q", "lowPass.q"])
    expect(turnKnob(eq, knob("Revamp", name), 2)).toEqual({ ...eq, [name]: 2 });
  expect(turnKnob(turned, knob("Revamp", "midBell.q"), 2)).toEqual({ ...turned, "midBell.q": 2 });
  // A pass filter has no gain, and nothing else on the panel could switch it on.
  const cut = turnKnob(eq, knob("Revamp", "lowPass.frequency"), 900);
  expect(cut).toEqual({ ...eq, "lowPass.frequency": 900, "lowPass.enabled": true });
  // A knob without a band moves alone, and one of whole numbers stays whole.
  expect(isBandOff(eq, knob("Revamp", "dryWet"))).toBe(false);
  expect(turnKnob(eq, knob("Revamp", "dryWet"), 0.4)).toEqual({ ...eq, dryWet: 0.4 });
  const bits = turnKnob(effect("Crusher", "c"), knob("Crusher", "bits"), 7.6);
  expect(bits).toMatchObject({ bits: 8 });
});

test("Core takes every setting of every offered effect at its ends and choices, and nothing past them", () => {
  for (const { type, parameters } of FX_EFFECTS) {
    const started = effect(type, "fx-1");
    for (const parameter of [...parameters, ...WRAPPER_PARAMETERS]) {
      const accepts = (value: unknown) => {
        const settings = { enabled: true, effects: [{ ...started, [parameter.key]: value }] };
        const parsed = parseFxSettings(settings);
        if (parsed) expect(parsed).toEqual(settings as FxSettings);
        return parsed !== undefined;
      };
      const right =
        parameter.kind === "number"
          ? [parameter.min, parameter.rest, parameter.max]
          : parameter.kind === "choice"
            ? parameter.options.map(({ value }) => value)
            : [true, false];
      expect([type, parameter.key, right.filter((value) => !accepts(value))]).toEqual([
        type,
        parameter.key,
        [],
      ]);
      const wrong = parameter.kind === "number" ? [parameter.min - 100, parameter.max + 100] : [];
      expect([null, "x", ...wrong].filter(accepts)).toEqual([]);
    }
  }
});

test("a chain saved under kit's own names opens under openDAW's, as loud and as far turned as it was", () => {
  // Written by Couch in December 2026, with knobs turned to where openDAW's own don't go.
  const shared = { enabled: true, dryWet: 0.5, inputGain: 1, outputGain: 2 };
  const saved = {
    enabled: true,
    effects: [
      {
        bandwidth: 0.9999,
        damping: 0.005,
        decay: 0.5,
        decayDiffusion1: 0.7,
        decayDiffusion2: 0.5,
        dry: -6,
        excursionDepth: 2,
        excursionRate: 0.5,
        inputDiffusion1: 0.75,
        inputDiffusion2: 0.625,
        preDelayMillis: 40,
        type: "plateReverb",
        wet: 12,
        id: "plateReverb",
        order: 0,
        ...shared,
      },
      {
        cross: 1,
        crossFeedback: 0,
        delayMillis: 250,
        delayMusical: "1/4",
        delayTime: 0.3,
        dry: -72,
        feedback: 0.5,
        filter: 0,
        filterFrequency: 12000,
        lfoDepth: 0,
        lfoRate: 0,
        lfoSpeed: 0.1,
        preDelay: 0,
        preMillisTimeLeft: 0,
        preMillisTimeRight: 0,
        preSyncTimeLeft: "1/16",
        preSyncTimeRight: "Off",
        tempoDivision: "1/4",
        tempoSync: false,
        type: "delay",
        wet: 6,
        id: "delay",
        order: 1,
        ...shared,
      },
      {
        highBellEnabled: true,
        highBellFrequency: 5000,
        highBellGain: 0,
        highBellQ: 0.7071067811865476,
        highPassEnabled: true,
        highPassFrequency: 80,
        highPassOrder: 1,
        highPassQ: 0.7071067811865476,
        highShelfEnabled: true,
        highShelfFrequency: 10000,
        highShelfGain: 0,
        lowBellEnabled: true,
        lowBellFrequency: 200,
        lowBellGain: 0,
        lowBellQ: 0.7071067811865476,
        lowPassEnabled: true,
        lowPassFrequency: 20000,
        lowPassOrder: 1,
        lowPassQ: 0.7071067811865476,
        lowShelfEnabled: true,
        lowShelfFrequency: 80,
        lowShelfGain: 0,
        midBellEnabled: true,
        midBellFrequency: 1000,
        midBellGain: 36,
        midBellQ: 25,
        type: "revamp",
        id: "revamp",
        order: 2,
        ...shared,
      },
      {
        attack: 2,
        autoAttack: false,
        autoattack: false,
        autoMakeup: true,
        automakeup: true,
        autoRelease: false,
        autorelease: false,
        inputgain: 0,
        knee: 6,
        lookahead: false,
        makeup: 6,
        mix: 1,
        ratio: 4,
        release: 140,
        threshold: -24,
        type: "compressor",
        id: "compressor",
        order: 3,
        ...shared,
      },
      {
        ceiling: -0.1,
        lookahead: 5,
        lookaheadEnabled: true,
        release: 100,
        threshold: -12,
        type: "maximizer",
        id: "maximizer",
        order: 4,
        ...shared,
      },
      {
        channelOffset: 0,
        depth: 0.4,
        offset: 90,
        rate: 1,
        rateDivision: "1/4",
        slope: -0.25,
        symmetry: 0.5,
        tempoDivision: "1/4",
        tempoSync: true,
        type: "tidal",
        id: "tidal",
        order: 5,
        ...shared,
      },
    ],
  };
  const read = readFxSettings(saved);
  expect(read?.effects).toMatchObject([
    { type: "DattorroReverb", wet: 12, dry: -6, excursionDepth: 2, preDelay: 40 },
    { type: "Delay", wet: 6, delayMillis: 250, delayMusical: 14, preSyncTimeLeft: 8 },
    {
      type: "Revamp",
      "midBell.gain": 36,
      "midBell.q": 25,
      "highPass.frequency": 80,
      "highPass.enabled": true,
      "highPass.order": 0,
    },
    { type: "Compressor", threshold: -24, makeup: 6, automakeup: true },
    { type: "Maximizer", threshold: -12, lookahead: true },
    { type: "Tidal", depth: 0.4, offset: 90, rate: 3 },
  ]);
  for (const { id, order } of saved.effects)
    expect(read?.effects[order]).toMatchObject({ ...shared, id, order });
  // Read again as they are, and Core takes them back from a page.
  expect(readFxSettings(read)).toEqual(read);
  expect(parseFxSettings(read)).toEqual(read);
  // But only as far as those knobs went.
  const [reverb] = read?.effects ?? [];
  expect(parseFxSettings({ enabled: true, effects: [{ ...reverb, wet: 13 }] })).toBeUndefined();
});

const saving = () => {
  const sent: FxSave[] = [];
  const replies: PromiseWithResolvers<void>[] = [];
  const saves = createFxSaves((save) => {
    sent.push(save);
    const reply = Promise.withResolvers<void>();
    replies.push(reply);
    return reply.promise;
  }, 10);
  return { saves, sent, replies };
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const fxWith = (feedback: number): FxSettings => ({
  enabled: true,
  effects: [{ ...delay, feedback }],
});

test("a saved chain opens after an update of openDAW that brings, takes or renames something", () => {
  const { cross, ...older } = effect("Delay", "echo", { feedback: 0.7 });
  expect(cross).toBe(1);
  const saved = [
    { ...effect("Gate", "gone"), type: "Gone" },
    { ...older, order: 1, wasThere: 3 },
  ];
  expect(readFxSettings({ enabled: true, effects: saved })).toEqual({
    enabled: true,
    effects: [effect("Delay", "echo", { feedback: 0.7 })],
  });
  // What a page sends has to be whole.
  expect(parseFxSettings({ enabled: true, effects: [older] })).toBeUndefined();
});

test("FX saves go one at a time and Core always ends on the latest edit", async () => {
  const { saves, sent, replies } = saving();
  saves.target("item");
  saves.now({ playbackId: "item", settings: fxWith(0.1) });
  saves.now({ playbackId: "item", settings: fxWith(0.2) });
  saves.now({ playbackId: "item", settings: fxWith(0.3) });
  // One in flight; the newest of those waiting replaces the others.
  expect(sent.map((save) => save.settings)).toEqual([fxWith(0.1)]);
  replies[0]?.resolve();
  await settle();
  expect(sent.map((save) => save.settings)).toEqual([fxWith(0.1), fxWith(0.3)]);
  // A failed save still lets the next one through.
  saves.now({ playbackId: "item", settings: fxWith(0.4) });
  replies[1]?.reject(new Error("socket closed"));
  await settle();
  expect(sent.at(-1)?.settings).toEqual(fxWith(0.4));
});

test("a knob's drag sends where it settles; switches go at once and replace a settling drag", async () => {
  const { saves, sent, replies } = saving();
  saves.target("item");
  saves.later({ playbackId: "item", settings: fxWith(0.1) });
  saves.later({ playbackId: "item", settings: fxWith(0.2) });
  expect(sent).toEqual([]);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(sent.map((save) => save.settings)).toEqual([fxWith(0.2)]);
  replies[0]?.resolve();
  saves.later({ playbackId: "item", settings: fxWith(0.3) });
  const off = { ...fxWith(0.3), enabled: false };
  saves.now({ playbackId: "item", settings: off });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(sent.map((save) => save.settings)).toEqual([fxWith(0.2), off]);
  // Closing the panel sends a drag still settling.
  saves.later({ playbackId: "item", settings: fxWith(0.5) });
  saves.flush();
  replies[1]?.resolve();
  await settle();
  expect(sent.at(-1)?.settings).toEqual(fxWith(0.5));
});

test("an edit for an item that stopped playing is dropped, never sent to the next one", async () => {
  const { saves, sent, replies } = saving();
  saves.target("first");
  saves.now({ playbackId: "first", settings: fxWith(0.1) });
  saves.now({ playbackId: "first", settings: fxWith(0.2) });
  saves.later({ playbackId: "first", settings: fxWith(0.3) });
  saves.target("second");
  saves.flush();
  replies[0]?.resolve();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(sent).toEqual([{ playbackId: "first", settings: fxWith(0.1) }]);
  // A late edit from the previous item's controls doesn't go either.
  saves.now({ playbackId: "first", settings: fxWith(0.4) });
  saves.now({ playbackId: "second", settings: fxWith(0.5) });
  await settle();
  expect(sent.at(-1)).toEqual({ playbackId: "second", settings: fxWith(0.5) });
  expect(sent).toHaveLength(2);
});

test("closing and reopening FX keeps one queue so a stale drag never overwrites a newer disable", async () => {
  const { saves, sent, replies } = saving();
  // First mount: enable is in flight, user drags a knob, closes panel (flush).
  saves.target("item");
  saves.now({ playbackId: "item", settings: fxWith(0.2) });
  saves.later({ playbackId: "item", settings: fxWith(0.7) });
  saves.flush();
  // Second mount on the same item: user disables FX while enable is still in flight.
  saves.target("item");
  const disabled: FxSettings = { ...fxWith(0.7), enabled: false };
  saves.now({ playbackId: "item", settings: disabled });
  replies[0]?.resolve();
  await settle();
  // The newer disable replaced the queued stale drag; Core ends disabled.
  expect(sent).toEqual([
    { playbackId: "item", settings: fxWith(0.2) },
    { playbackId: "item", settings: disabled },
  ]);
});
