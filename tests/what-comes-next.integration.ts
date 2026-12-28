import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import dns from "node:dns";
import { syncBuiltinESMExports } from "node:module";
import type { ServerResponse } from "node:http";
import { authorityFixture, until } from "./hub-authority.fixture";
import { publicSite } from "./public-site.fixture";

const entry = (id: string) => ({ id, title: id, source: `web:https://songs.example/${id}` });

// Real Core between a site and a device's window. asked: the pages Core has read, each once per resolution.
// A page in `broken` answers with an error, and one in `slow` once the test says so.
async function songs(t: TestContext) {
  const asked: string[] = [],
    broken = new Set<string>(),
    slow = new Map<string, ServerResponse | undefined>();
  const page = (id: string, response: ServerResponse) =>
    response
      .writeHead(broken.has(id) ? 500 : 200, { "Content-Type": "text/html" })
      .end(`<title>${id}</title><video src="/${id}.m3u8"></video>`);
  publicSite(t, "songs.example", (request, response) => {
    const name = request.url!.slice(1);
    if (name.endsWith(".m3u8"))
      return response
        .writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" })
        .end("#EXTM3U\n#EXT-X-TARGETDURATION:60\n#EXTINF:60,\nsong.ts\n#EXT-X-ENDLIST\n");
    asked.push(name);
    if (slow.has(name)) slow.set(name, response);
    else page(name, response);
  });
  t.mock.method(dns.promises, "lookup", async () => [{ address: "93.184.216.34", family: 4 }]);
  syncBuiltinESMExports();
  const core = await authorityFixture(t);
  t.after(async () => {
    await core.close();
    syncBuiltinESMExports();
  });
  const window = await core.connect(core.devices[0], "&audio=1&video=1");
  const run = async (action: Parameters<typeof window.command>[0]) => {
    const result = await window.command(action);
    assert.ok(result.ok, result.error);
  };
  const loads = () =>
    window.messages.flatMap((message) =>
      message.type === "player" && message.command.type === "load" ? [message.command] : [],
    );
  return {
    core,
    window,
    run,
    asked,
    broken,
    slow,
    answer: (id: string) => page(id, slow.get(id)!),
    loads,
    loaded: (id: string) => until(() => !!loads().at(-1)?.source.includes(id)),
    // Core has taken the window's report once it answers the command that follows it.
    plays: async (position: number, status: "playing" | "ended" = "playing") => {
      window.report({ status, position });
      await run({ type: "mute", muted: false });
    },
  };
}
const times = (list: string[], id: string) => list.filter((item) => item === id).length;

test("a group whose first window isn't Chromium resolves each item once", async (t) => {
  const { core, window, run, asked, loaded } = await songs(t);
  await core.connect(core.devices[1], "&audio=1");
  await run({ type: "enqueue", entry: entry("one"), playNow: true });
  await run({ type: "output", deviceId: core.devices[1]!.id, level: 100 });
  await until(() => window.state.outputs?.length === 2);
  await run({ type: "enqueue", entry: entry("two"), playNow: true });
  await loaded("two");
  assert.equal(times(asked, "two"), 1);
});

test("what comes next is resolved before the end, once, and nobody notices", async (t) => {
  const { window, run, asked, loads, loaded, plays } = await songs(t);
  await run({ type: "enqueue", entry: entry("one"), playNow: true });
  for (const id of ["two", "three"]) await run({ type: "enqueue", entry: entry(id) });
  await loaded("one");
  await plays(39);
  assert.deepEqual(asked, ["one"]);
  const player = window.state.player;
  await plays(41);
  await until(() => asked.includes("two"));
  await plays(42);
  assert.deepEqual(window.state.player, { ...player, position: window.state.player.position });
  assert.equal(window.state.currentEntryId, "one");
  assert.equal(loads().length, 1);
  await plays(60, "ended");
  await loaded("two");
  // Next takes it too.
  await plays(41);
  await until(() => asked.includes("three"));
  await run({ type: "next", playbackId: window.state.player.playbackId! });
  await loaded("three");
  assert.deepEqual(asked, ["one", "two", "three"]);
  // Played again, perhaps as its link failed, it gets a new one.
  await run({ type: "play", entryId: "three" });
  await until(() => loads().length === 4);
  assert.equal(times(asked, "three"), 2);
});

test("an item still being resolved when its turn comes isn't resolved again", async (t) => {
  const { run, asked, slow, answer, loaded, plays } = await songs(t);
  slow.set("two", undefined);
  await run({ type: "enqueue", entry: entry("one"), playNow: true });
  await run({ type: "enqueue", entry: entry("two") });
  await loaded("one");
  await plays(41);
  await until(() => !!slow.get("two"));
  await plays(60, "ended");
  answer("two");
  await loaded("two");
  assert.equal(times(asked, "two"), 1);
});

test("what was resolved for a turn that changed isn't played", async (t) => {
  const { run, asked, loads, loaded, plays } = await songs(t);
  await run({ type: "enqueue", entry: entry("one"), playNow: true });
  for (const id of ["two", "three"]) await run({ type: "enqueue", entry: entry(id) });
  await loaded("one");
  await plays(41);
  await until(() => asked.includes("two"));
  await run({ type: "move", entryId: "three", beforeEntryId: "two" });
  await plays(42);
  await until(() => asked.includes("three"));
  await plays(60, "ended");
  await loaded("three");
  assert.deepEqual(asked, ["one", "two", "three"]);
  assert.equal(loads().length, 2);
});

test("what was resolved with a picture isn't played where only its sound is wanted", async (t) => {
  const { window, run, asked, loaded, plays } = await songs(t);
  await run({ type: "enqueue", entry: entry("one"), playNow: true });
  await run({ type: "enqueue", entry: entry("two") });
  await loaded("one");
  await plays(41);
  await until(() => asked.includes("two"));
  await run({ type: "output", deviceId: window.id, picture: false });
  await plays(42);
  await until(() => times(asked, "two") === 2);
  await plays(60, "ended");
  await loaded("two");
  assert.equal(times(asked, "two"), 2);
});

test("a failure ahead is silent and tried once, and the item is resolved at its turn", async (t) => {
  const { window, run, asked, broken, loaded, plays } = await songs(t);
  broken.add("two");
  await run({ type: "enqueue", entry: entry("one"), playNow: true });
  await run({ type: "enqueue", entry: entry("two") });
  await loaded("one");
  await plays(41);
  await until(() => asked.includes("two"));
  for (const position of [42, 43, 44]) await plays(position);
  assert.equal(window.state.player.status, "playing");
  assert.equal(window.state.player.error, null);
  broken.clear();
  await plays(60, "ended");
  await loaded("two");
  assert.equal(times(asked, "two"), 2);
});

test("an item resolved long before its turn is resolved again", async (t) => {
  const { run, asked, loaded, plays } = await songs(t);
  await run({ type: "enqueue", entry: entry("one"), playNow: true });
  await run({ type: "enqueue", entry: entry("two") });
  await loaded("one");
  await plays(41);
  await until(() => asked.includes("two"));
  const now = Date.now;
  t.mock.method(Date, "now", () => now() + 31_000);
  // Not before that: what is said to end soon, and doesn't, would be asked for again and again.
  await plays(42);
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(times(asked, "two"), 1);
  await plays(60, "ended");
  await loaded("two");
  assert.equal(times(asked, "two"), 2);
});
