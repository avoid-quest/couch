import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createDefaultEffectConfig, getEffectMidiParamDefs } from "@avoid.quest/media/opendaw";
import { createFxSaves, type FxSave } from "../src/client/components/fx-saves";
import { createFrontend } from "../src/server/frontend";
import { parseFxSettings } from "../src/server/fx";
import { openStore } from "../src/server/store";
import { parseCommand } from "../src/server/validation";
import {
  DEFAULT_FX_SETTINGS,
  FX_EFFECT_TYPES,
  MAX_FX_EFFECTS,
  snapFxParam,
  type FxSettings,
} from "../src/shared/fx";

const delay = { ...createDefaultEffectConfig("delay", "delay-1", 0), enabled: true };
const reverb = createDefaultEffectConfig("plateReverb", "reverb-1", 1);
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
    chain([{ ...createDefaultEffectConfig("werkstatt", "code", 0), enabled: true }]),
    // Fields kit's decoder would fill in or normalize are not what the controls write.
    chain([{ ...delay, delayMillis: null, cross: null, delayMusical: null }]),
    chain([{ ...delay, delayMillis: null }]),
    chain([{ ...delay, delayMusical: "1/8" }]),
    chain([
      {
        ...createDefaultEffectConfig("maximizer", "max", 0),
        ceiling: {},
        lookahead: "wrong",
        release: 999999,
      },
    ]),
    chain([{ ...createDefaultEffectConfig("maximizer", "max", 0), release: 999999 }]),
    chain([{ ...delay, feedback: Number.POSITIVE_INFINITY }]),
    chain([{ ...delay, feedback: -0.01 }]),
    chain([{ ...delay, enabled: 1 }]),
    chain([{ ...delay, order: 3 }]),
    chain([{ ...delay, type: "plateReverb" }]),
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
    for (const bad of [
      "not JSON",
      JSON.stringify({ enabled: true, effects: [{ ...delay, feedback: 9 }] }),
      JSON.stringify({ enabled: true, effects: [{ ...delay, unknown: 1 }] }),
    ]) {
      editor.prepare("UPDATE playback SET fx = ? WHERE id = 'old'").run(bad);
      expect(migrated.playback("old").fx()).toEqual(DEFAULT_FX_SETTINGS);
    }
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

test("every knob of every offered effect, at its ends and default, writes settings Core takes", () => {
  for (const type of FX_EFFECT_TYPES) {
    const params = getEffectMidiParamDefs(type);
    expect(params.length).toBeGreaterThan(0);
    for (const param of params) {
      const fallback: unknown = Reflect.get(createDefaultEffectConfig(type, "x", 0), param.key);
      for (const knob of [
        param.min,
        typeof fallback === "number" ? fallback : param.min,
        param.max,
      ]) {
        const value = snapFxParam(knob, param);
        expect(value).toBeGreaterThanOrEqual(param.min);
        expect(value).toBeLessThanOrEqual(param.max);
        const settings = {
          enabled: true,
          effects: [
            { ...createDefaultEffectConfig(type, "fx-1", 0), enabled: true, [param.key]: value },
          ],
        };
        expect(parseFxSettings(settings), `${type} ${param.key} = ${value}`).toEqual(settings);
        expect(() => parseCommand(command(settings))).not.toThrow();
      }
    }
  }
  // The range that ends off its steps: rounding 0.999999 to 0.001s would make 1.
  const diffusion = getEffectMidiParamDefs("plateReverb").find(
    (param) => param.key === "decayDiffusion1",
  );
  expect(diffusion && snapFxParam(diffusion.max, diffusion)).toBe(0.999999);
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
