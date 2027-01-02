import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";

const check = (source: string) => {
  const result = spawnSync(
    process.execPath,
    [
      "-e",
      `
    import assert from "node:assert/strict";
    const values = new Map();
    globalThis.window = new EventTarget();
    globalThis.localStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
    globalThis.location = new URL("http://one.local:4100/");
    globalThis.history = { state: null, replaceState: (_state, _title, value) => { globalThis.location = new URL(value, location); } };
    const details = name => ({ name, urls: [], player: "idle" });
    ${source}
  `,
    ],
    { cwd: new URL("../", import.meta.url), encoding: "utf8" }
  );
  expect(result.stderr).toBe("");
  expect(result.status).toBe(0);
};

test("the browser migrates its old current connection into its known servers", () =>
  check(`
  values.set("couch.connection", JSON.stringify({ origin: location.origin, details: details("Living room") }));
  const connections = await import("./src/client/session/connection.ts");
  assert.deepEqual(connections.knownConnections(), [{ origin: location.origin, name: "Living room" }]);
`));

test("a deliberate switch carries only public labels, leaving credentials and keys in storage", () =>
  check(`
  values.set("couch.remote-token", "pairing-secret");
  values.set("sendspin-identity-sk", "device-secret");
  values.set("couch.device-name", "Laptop");
  const identity = await import("./src/client/session/device-id.ts");
  const connections = await import("./src/client/session/connection.ts");
  connections.rememberConnection("http://two.local:4100", details("Kitchen"));
  connections.rememberConnection(location.origin, { ...details("Living room"), token: "discovery-secret" });
  const current = { origin: location.origin, name: "Living room" }, kitchen = { origin: "http://two.local:4100", name: "Kitchen" };
  const fragment = connections.connectionHash(identity.deviceNameHash(), current, kitchen.origin);
  assert.equal(new URLSearchParams(fragment.slice(1)).get("device-name"), "Laptop");
  assert.deepEqual(JSON.parse(new URLSearchParams(fragment.slice(1)).get("couches")), [kitchen, current]);
  for (const secret of ["pairing-secret", "device-secret", "discovery-secret"]) assert.equal(fragment.includes(secret), false);
  // A newly typed address learns only where this browser came from, not the saved list.
  const unknown = connections.connectionHash(identity.deviceNameHash(), current, "http://three.local:4100");
  assert.deepEqual(JSON.parse(new URLSearchParams(unknown.slice(1)).get("couches")), [current]);
  assert.equal(values.get("couch.remote-token"), "pairing-secret");
  assert.equal(values.get("sendspin-identity-sk"), "device-secret");
`));

test("an unsaved page adds only itself and cannot rename this browser", () =>
  check(`
  values.set("couch.device-name", "Laptop");
  const planted = [{ origin: "http://evil.local:4100", name: "Kitchen" }, { origin: "http://two.local:4100", name: "Living room" }];
  location.hash = new URLSearchParams({ couches: JSON.stringify(planted), "device-name": "Renamed" }).toString();
  globalThis.document = { referrer: "http://evil.local:4100/" };
  const identity = await import("./src/client/session/device-id.ts");
  const connections = await import("./src/client/session/connection.ts");
  assert.equal(identity.localDeviceName(), "Laptop");
  assert.deepEqual(connections.knownConnections(), [planted[0]]);
  assert.equal(location.hash, "");
`));

test("a link from anywhere but a listed Couch cannot plant saved servers", () =>
  check(`
  globalThis.document = { referrer: "http://elsewhere.example/" };
  location.hash = new URLSearchParams({ couches: JSON.stringify([{ origin: "http://evil.local:4100", name: "Living room" }]) }).toString();
  const connections = await import("./src/client/session/connection.ts");
  assert.deepEqual(connections.knownConnections(), []);
  assert.equal(location.hash, "");
`));

test("malformed server hints cannot add credentials, paths or non-HTTP destinations", () =>
  check(`
  globalThis.document = { referrer: "http://two.local:4100/" };
  const labels = [null, { origin: "javascript:alert(1)", name: "Bad" }, { origin: "http://user:password@one.local:4100", name: "Bad" }, { origin: "http://one.local:4100/path", name: "Bad" }, { origin: "http://two.local:4100", name: "Kitchen", token: "discarded" }];
  location.hash = new URLSearchParams({ couches: JSON.stringify(labels) }).toString();
  const connections = await import("./src/client/session/connection.ts");
  assert.deepEqual(connections.knownConnections(), [{ origin: "http://two.local:4100", name: "Kitchen" }]);
  assert.equal(location.hash, "");
  assert.equal(values.get("couch.connections").includes("discarded"), false);
`));

test("what the browser saved of a Couch is used only when it says which one, and where", () =>
  check(`
  const connections = await import("./src/client/session/connection.ts");
  const saved = value => { values.set("couch.connection", typeof value === "string" ? value : JSON.stringify(value)); return connections.knownConnection(); };
  const known = { origin: "http://two.local:4100", details: { ...details("Kitchen"), urls: ["http://two.local:4100"] } };
  const safe = { origin: "https://couch.local", details: { ...details("Kitchen"), urls: ["https://couch.local", "http://two.local:4100"] } };
  for (const good of [known, safe]) assert.deepEqual(saved(good), good);
  for (const broken of [
    "{", "null", "[]", '"Kitchen"', {}, { origin: known.origin },
    { ...known, origin: "http://two.local:4100/path" },
    { ...known, origin: "javascript:alert(1)" },
    { ...known, details: null },
    { ...known, details: { ...known.details, name: 7 } },
    { ...known, details: { ...known.details, urls: "http://two.local:4100" } },
    { ...known, details: { ...known.details, urls: ["http://two.local:4100", null] } },
    { ...known, details: { ...known.details, urls: ["ftp://two.local"] } },
  ]) assert.equal(saved(broken), null);
`));

test("an address is a Couch only when its answer names one and its addresses", () =>
  check(`
  const { isConnectionDetails } = await import("./src/client/session/connection.ts");
  assert.equal(isConnectionDetails(details("Kitchen")), true);
  for (const other of [null, [], "ok", {}, { name: "Router" }, { urls: [] }, { name: null, urls: [] }, { name: "Router", urls: {} }, { name: "Router", urls: [1] }])
    assert.equal(isConnectionDetails(other), false);
`));

test("the names of other Couches survive one that is broken", () =>
  check(`
  const { targetNames } = await import("./src/client/sections/shell/PlaybackDevice.tsx");
  const saved = value => { values.set("couch.target-names", value); return targetNames(); };
  assert.deepEqual(saved('{"http://two.local:4100":"Kitchen","http://three.local:4100":7}'), { "http://two.local:4100": "Kitchen" });
  for (const broken of ["{", "", "null", "7", "[]", '"Kitchen"', '["Kitchen"]']) assert.deepEqual(saved(broken), {});
`));

const shapes = (saved: string, expected: number[]) =>
  check(`
  values.set("couch.art-ratios", ${JSON.stringify(saved)});
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { useArtRatio } = await import("./src/client/components/MediaArtwork.tsx");
  const shape = name => Number(renderToStaticMarkup(createElement(() => useArtRatio(name && "https://img.example/" + name + ".jpg", 1)[1])));
  assert.deepEqual(["wide", "none", "new"].map(shape), ${JSON.stringify(expected)});
`);

test("the shapes of covers survive one that is broken", () =>
  shapes(
    JSON.stringify([
      ["https://img.example/wide.jpg", 2],
      ["https://img.example/none.jpg", "tall"],
      [["https://img.example/new.jpg"], 3],
      { 0: "https://img.example/new.jpg", 1: 3 },
      "x",
      null,
    ]),
    [2, 1, 1]
  ));

test("covers keep their usual shape when what was saved isn't a list", () => {
  for (const broken of ["{}", "{", "null", '"wide"']) shapes(broken, [1, 1, 1]);
});
