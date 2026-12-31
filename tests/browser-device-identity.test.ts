import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";

const check = (source: string) => {
  const result = spawnSync(process.execPath, ["-e", source], {
    cwd: new URL("../", import.meta.url),
    encoding: "utf8",
  });
  expect(result.stderr).toBe("");
  expect(result.status).toBe(0);
};

test("full storage keeps the SDK identity stable", () =>
  check(`
  import assert from "node:assert/strict";
  const values = new Map();
  globalThis.window = new EventTarget();
  globalThis.localStorage = { getItem: key => values.get(key) ?? null, setItem: () => { throw new Error("QuotaExceededError"); } };
  const identity = await import("./src/client/session/device-id.ts");
  await identity.loadDeviceId();
  assert.match(identity.deviceId(), /^[A-Za-z0-9_-]{43}$/);
  const { loadSendspinClientIdentity } = await import("@sendspin/sendspin-js");
  assert.equal(identity.deviceId(), loadSendspinClientIdentity(identity.storage).clientId);
`));

test("a device keeps its id, and works it out again only for another key", () =>
  check(`
  import assert from "node:assert/strict";
  import { mock } from "bun:test";
  const values = new Map();
  globalThis.window = new EventTarget();
  globalThis.localStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  const { loadSendspinClientIdentity } = await import("@sendspin/sendspin-js");
  let worked = 0;
  mock.module("./src/client/session/client-identity.ts", () => ({ loadSendspinClientIdentity: storage => { worked++; return loadSendspinClientIdentity(storage); } }));
  const visit = async (name) => { const identity = await import("./src/client/session/device-id.ts?" + name); await identity.loadDeviceId(); return identity.deviceId(); };
  const first = await visit("first");
  assert.equal(first, loadSendspinClientIdentity(localStorage).clientId);
  assert.equal(await visit("second"), first);
  assert.equal(worked, 1);
  values.delete("sendspin-identity-sk");
  const other = await visit("after the key was cleared");
  assert.notEqual(other, first);
  assert.equal(other, loadSendspinClientIdentity(localStorage).clientId);
  assert.equal(worked, 2);
`));

test("the Couch app shares one choice from Main with every Couch it joins", () =>
  check(`
  import assert from "node:assert/strict";
  const values = new Map([["couch.device-sharing", JSON.stringify({ audio: true, video: true })]]);
  let saved = { audio: true, video: false };
  globalThis.window = Object.assign(new EventTarget(), { couchApp: { deviceSharing: async sharing => saved = sharing ?? saved } });
  globalThis.localStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  const identity = await import("./src/client/session/device-id.ts");
  assert.deepEqual(identity.localDeviceSharing(), { audio: false, video: false });
  await identity.loadLocalDeviceSharing();
  assert.deepEqual(identity.localDeviceSharing(), { audio: true, video: false });
  await identity.saveLocalDeviceSharing({ audio: false, video: true });
  assert.deepEqual(saved, { audio: false, video: true });
  assert.equal(values.get("couch.device-sharing"), JSON.stringify({ audio: true, video: true }));
  await assert.rejects(identity.saveLocalDeviceSharing({ audio: true, video: true, extra: true }));
`));

test("pairing shares a device's speakers and screen, unless somebody chose before", () =>
  check(`
  import assert from "node:assert/strict";
  const both = { audio: true, video: true }, none = { audio: false, video: false };
  const pair = async (name, saved, couchApp) => {
    const values = new Map(saved ? [["couch.device-sharing", JSON.stringify(saved)]] : []);
    globalThis.window = Object.assign(new EventTarget(), { couchApp });
    globalThis.localStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
    // The app's bridge is read once per page.
    const identity = await import("./src/client/session/device-id.ts?" + name);
    assert.deepEqual(identity.localDeviceSharing(), saved ?? none);
    await identity.shareOncePaired();
    return identity.localDeviceSharing();
  };
  assert.deepEqual(await pair("new"), both);
  assert.deepEqual(await pair("chose off", none), none);
  assert.deepEqual(await pair("chose sound", { audio: true, video: false }), { audio: true, video: false });
`));

test("the Couch app's pairing shares with that Couch alone, until somebody chooses for all", () =>
  check(`
  import assert from "node:assert/strict";
  const both = { audio: true, video: true }, none = { audio: false, video: false };
  let main = { ...none, chosen: false };
  const origins = new Map();
  // Each Couch's page has its own origin and storage; Main keeps one choice.
  const page = async (couch, visit) => {
    const values = origins.get(couch) ?? new Map();
    origins.set(couch, values);
    globalThis.window = Object.assign(new EventTarget(), { couchApp: { deviceSharing: async sharing => main = sharing ?? main } });
    globalThis.localStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
    const identity = await import("./src/client/session/device-id.ts?" + couch + visit);
    await identity.loadLocalDeviceSharing();
    return identity;
  };
  await page("paired before", 1);
  const paired = await page("new", 1);
  await paired.shareOncePaired();
  assert.deepEqual(paired.localDeviceSharing(), both);
  assert.deepEqual((await page("new", 2)).localDeviceSharing(), both);
  assert.deepEqual((await page("paired before", 2)).localDeviceSharing(), none);
  // One output off leaves the other on there, and turns nothing on elsewhere.
  const sound = { audio: true, video: false };
  await (await page("new", 5)).saveLocalDeviceSharing(sound);
  assert.deepEqual((await page("new", 6)).localDeviceSharing(), sound);
  assert.deepEqual((await page("paired before", 3)).localDeviceSharing(), none);
  // Switched off there, it is off everywhere, and stays so through the next pairing.
  await (await page("new", 3)).saveLocalDeviceSharing(none);
  const next = await page("next", 1);
  await next.shareOncePaired();
  for (const identity of [next, await page("new", 4)]) assert.deepEqual(identity.localDeviceSharing(), none);
`));
