import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { catalogueTransport } from "../src/server/providers/http";
import { openStore } from "../src/server/store";
import { authorityFixture, resultOk, until } from "./hub-authority.fixture";
import { bodyOf } from "./values.fixture";

const season = "https://ww8.123moviesfree.net/season/example-season-1-123/";
const info = `${"a".repeat(16)}-${"b".repeat(24)}-${"c".repeat(66)}`;
const page = `<div id=mid data-mid=123 data-mode=serie></div><h1>Example - Season 1</h1>
  <button class=server id=srv-1></button>${[1, 2, 3].map((id) => `<button class=episode id=ep-${id}></button>`).join("")}`;

void test("an episode from Up next that plays to its end has the one after it in Continue", async (t) => {
  t.mock.method(catalogueTransport, "fetch", (input: string | URL | Request) =>
    Promise.try(() => {
      const { hostname, pathname } = new URL(
        input instanceof Request ? input.url : input
      );
      if (hostname.endsWith("123moviesfree.net")) return new Response(page);
      if (pathname.startsWith("/get/"))
        return Response.json({ code: 200, mode: "direct", info });
      if (pathname.endsWith(".m3u8"))
        return new Response(
          "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1400000\n720/index.m3u8\n"
        );
      return Response.json([]);
    })
  );
  const couch = await authorityFixture(t);
  t.after(couch.close);
  await couch.hub.close();
  const store = openStore(couch.databasePath);
  store.saveContinueFilled();
  store.playback("evening").saveQueue([
    { id: "before", title: "Before", source: "http://127.0.0.1:9/before.mp4" },
    {
      id: "episode",
      title: "Episode 1",
      source: `web:${season}?episode=1`,
      collection: { title: "Example - Season 1", url: season, index: 0 },
    },
  ]);
  store.close();
  await couch.restart();
  const window = await couch.connect(couch.devices[0], "&audio=1&video=1");
  const loads = () =>
    window.messages.filter(
      (message) => message.type === "player" && message.command.type === "load"
    ).length;
  resultOk(await window.command({ type: "play", entryId: "before" }));
  await until(() => loads() === 1);
  resultOk(
    await window.command({
      type: "next",
      playbackId: window.state.player.playbackId ?? "",
    })
  );
  await until(() => loads() === 2);
  for (const [status, position] of [
    ["playing", 1200],
    ["ended", 1260],
  ] as const)
    window.report({ status, position, duration: 1260 });
  const held = async () => {
    const answer = await couch.api("/api/progress/history?unfinished");
    const { items } = await bodyOf<{ items: { title: string }[] }>(answer);
    return items.map(({ title }) => title);
  };
  const deadline = Date.now() + 5_000;
  let titles = await held();
  while (!titles.length && Date.now() < deadline) {
    await sleep(20);
    titles = await held();
  }
  assert.deepEqual(titles, ["Example - Season 1 — Episode 2"]);
});
