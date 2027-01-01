import assert from "node:assert/strict";
import dns from "node:dns";
import { createServer, type ServerResponse } from "node:http";
import { syncBuiltinESMExports } from "node:module";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { authorityFixture, until } from "./hub-authority.fixture";
import { publicSite } from "./public-site.fixture";
import { present, listening } from "./values.fixture";

const entry = (id: string) => ({
  id,
  title: id,
  source: `web:https://songs.example/${id}`,
});

async function songs(t: TestContext) {
  const asked: string[] = [],
    broken = new Set<string>(),
    slow = new Map<string, ServerResponse | undefined>();
  const page = (id: string, response: ServerResponse) =>
    response
      .writeHead(broken.has(id) ? 500 : 200, { "Content-Type": "text/html" })
      .end(`<title>${id}</title><video src="/${id}.m3u8"></video>`);
  publicSite(t, "songs.example", (request, response) => {
    const name = present(request.url).slice(1);
    if (name.endsWith(".m3u8"))
      return response
        .writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" })
        .end(
          "#EXTM3U\n#EXT-X-TARGETDURATION:60\n#EXTINF:60,\nsong.ts\n#EXT-X-ENDLIST\n"
        );
    asked.push(name);
    if (slow.has(name)) slow.set(name, response);
    else page(name, response);
  });
  t.mock.method(dns.promises, "lookup", () =>
    Promise.resolve([{ address: "93.184.216.34", family: 4 }])
  );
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
  const commands = () =>
    window.messages.flatMap((message) =>
      message.type === "player" ? [message.command] : []
    );
  const loads = () =>
    commands().flatMap((command) => (command.type === "load" ? [command] : []));
  return {
    core,
    window,
    run,
    asked,
    broken,
    slow,
    answer: (id: string) => page(id, present(slow.get(id))),
    commands,
    loads,
    ready: () =>
      commands().flatMap((command) =>
        command.type === "next" ? [command.load] : []
      ),
    loaded: (id: string) => until(() => !!loads().at(-1)?.source.includes(id)),
    plays: async (
      position: number,
      status: "playing" | "ended" = "playing"
    ) => {
      window.report({ status, position });
      await run({ type: "mute", muted: false });
    },
  };
}
const times = (list: string[], id: string) =>
  list.filter((item) => item === id).length;

void test("a group whose first window isn't Chromium resolves each item once", async (t) => {
  const { core, window, run, asked, loaded } = await songs(t);
  await core.connect(core.devices[1], "&audio=1");
  await run({ type: "enqueue", entry: entry("one"), playNow: true });
  await run({
    type: "output",
    deviceId: present(core.devices[1]).id,
    level: 100,
  });
  await until(() => window.state.outputs?.length === 2);
  await run({ type: "enqueue", entry: entry("two"), playNow: true });
  await loaded("two");
  assert.equal(times(asked, "two"), 1);
});

void test("what comes next is resolved before the end, once, and nobody notices", async (t) => {
  const { window, run, asked, loads, loaded, plays } = await songs(t);
  await run({ type: "enqueue", entry: entry("one"), playNow: true });
  for (const id of ["two", "three"])
    await run({ type: "enqueue", entry: entry(id) });
  await loaded("one");
  await plays(39);
  assert.deepEqual(asked, ["one"]);
  const player = window.state.player;
  await plays(41);
  await until(() => asked.includes("two"));
  await plays(42);
  assert.deepEqual(window.state.player, {
    ...player,
    position: window.state.player.position,
  });
  assert.equal(window.state.currentEntryId, "one");
  assert.equal(loads().length, 1);
  await plays(60, "ended");
  await loaded("two");
  await plays(41);
  await until(() => asked.includes("three"));
  await run({
    type: "next",
    playbackId: present(window.state.player.playbackId),
  });
  await loaded("three");
  assert.deepEqual(asked, ["one", "two", "three"]);
  await run({ type: "play", entryId: "three" });
  await until(() => loads().length === 4);
  assert.equal(times(asked, "three"), 2);
});

void test("an item still being resolved when its turn comes isn't resolved again", async (t) => {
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

void test("what was resolved for a turn that changed isn't played", async (t) => {
  const { run, asked, loads, loaded, plays } = await songs(t);
  await run({ type: "enqueue", entry: entry("one"), playNow: true });
  for (const id of ["two", "three"])
    await run({ type: "enqueue", entry: entry(id) });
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

void test("what was resolved with a picture isn't played where only its sound is wanted", async (t) => {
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

void test("a failure ahead is silent and tried once, and the item is resolved at its turn", async (t) => {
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

void test("an item resolved long before its turn is resolved again", async (t) => {
  const { run, asked, loaded, plays } = await songs(t);
  await run({ type: "enqueue", entry: entry("one"), playNow: true });
  await run({ type: "enqueue", entry: entry("two") });
  await loaded("one");
  await plays(41);
  await until(() => asked.includes("two"));
  const now = Date.now;
  t.mock.method(Date, "now", () => now() + 31_000);
  await plays(42);
  await sleep(200);
  assert.equal(times(asked, "two"), 1);
  await plays(60, "ended");
  await loaded("two");
  assert.equal(times(asked, "two"), 2);
});

async function files(t: TestContext) {
  const server = createServer((_request, response) =>
    response.writeHead(200, { "Content-Type": "audio/mpeg" }).end("song")
  );
  await listening(server);
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  return (id: string) => ({
    id,
    title: id,
    source: `http://127.0.0.1:${port}/${id}.mp3`,
  });
}

void test("a song that comes next is made ready, and plays only once the last one has ended", async (t) => {
  const file = await files(t),
    { window, run, commands, ready, loaded, plays } = await songs(t);
  await run({ type: "enqueue", entry: file("one"), playNow: true });
  await run({ type: "enqueue", entry: file("two") });
  await loaded("one");
  await plays(39);
  assert.equal(ready().length, 0);
  const player = window.state.player;
  await plays(41);
  await until(() => ready().length === 1);
  await plays(42);
  assert.equal(ready().length, 1);
  assert.match(present(ready()[0]).source, /two\.mp3/u);
  assert.equal(window.state.currentEntryId, "one");
  assert.deepEqual(window.state.player, {
    ...player,
    position: window.state.player.position,
  });
  await plays(60, "ended");
  await loaded("two");
  assert.equal(window.state.player.playbackId, present(ready()[0]).playbackId);
  const load = present(commands().at(-2));
  assert.deepEqual(
    load.type === "load" && load.playbackId,
    present(ready()[0]).playbackId
  );
  assert.ok(!commands().some((command) => command.type === "stop"));
});

void test("what was made ready is forgotten with a press or another order", async (t) => {
  const file = await files(t),
    { window, run, ready, loaded, loads, plays } = await songs(t);
  const latest = async (id: string, made: number) => {
    await until(() => ready().length === made);
    assert.ok(present(ready().at(-1)).source.includes(id));
  };
  await run({ type: "enqueue", entry: file("one"), playNow: true });
  for (const id of ["two", "three"])
    await run({ type: "enqueue", entry: file(id) });
  await loaded("one");
  await plays(41);
  await latest("two", 1);
  const playbackId = present(window.state.player.playbackId);
  await run({ type: "seek", playbackId, position: 45 });
  await plays(45);
  await latest("two", 2);
  await run({ type: "remove", entryId: "two" });
  await plays(46);
  await latest("three", 3);
  await run({ type: "pause", playbackId, paused: true });
  await run({ type: "remove", entryId: "three" });
  await run({ type: "pause", playbackId, paused: false });
  await plays(60, "ended");
  assert.equal(window.state.player.status, "ended");
  assert.equal(loads().length, 1);
});

void test("what was made ready isn't used after another order or outputs, nor long after", async (t) => {
  const file = await files(t),
    { window, run, ready, loaded, loads, plays } = await songs(t);
  await run({ type: "enqueue", entry: file("one"), playNow: true });
  for (const id of ["two", "three", "four"])
    await run({ type: "enqueue", entry: file(id) });
  await loaded("one");
  await plays(41);
  await until(() => ready().length === 1);
  await run({ type: "move", entryId: "three", beforeEntryId: "two" });
  await plays(60, "ended");
  await loaded("three");
  await plays(41);
  await until(() => ready().length === 2);
  await run({ type: "output", deviceId: window.id, picture: true });
  await plays(60, "ended");
  await loaded("two");
  assert.notEqual(
    present(loads().at(-1)).playbackId,
    present(ready()[1]).playbackId
  );
  await plays(41);
  await until(() => ready().length === 3);
  const now = Date.now;
  t.mock.method(Date, "now", () => now() + 31_000);
  await plays(60, "ended");
  await loaded("four");
  assert.notEqual(
    present(loads().at(-1)).playbackId,
    present(ready()[2]).playbackId
  );
});

void test("a film and an item with a place begin as they always did", async (t) => {
  const file = await files(t),
    { run, asked, ready, loaded, plays } = await songs(t);
  await run({ type: "enqueue", entry: file("kept"), playNow: true });
  await loaded("kept");
  await plays(20);
  await run({ type: "enqueue", entry: file("one"), playNow: true });
  await run({ type: "enqueue", entry: { ...file("kept"), id: "again" } });
  await loaded("one");
  await plays(41);
  await sleep(200);
  await run({ type: "enqueue", entry: entry("film"), placement: "next" });
  await plays(42);
  await until(() => asked.includes("film"));
  await plays(43);
  assert.deepEqual(ready(), []);
});
