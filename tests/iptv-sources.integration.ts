import assert from "node:assert/strict";
import { test } from "node:test";

import { createGuide } from "../src/server/iptv";
import { urlOf, present, statusOf, bodyOf } from "./values.fixture";

void test("an edit with a null guide URL removes the guide and its programmes; a blank one keeps it", async () => {
  const now = new Date(),
    stamp = (offset: number) =>
      new Date(now.getTime() + offset)
        .toISOString()
        .replace(/[-:T]/gu, "")
        .slice(0, 14) + " +0000";
  const xmltv = `<tv><channel id="one"><display-name>One</display-name></channel><programme channel="one" start="${stamp(-3_600_000)}" stop="${stamp(3_600_000)}"><title>News</title></programme></tv>`;
  const guide = createGuide({
    databasePath: ":memory:",
    fetch: (input) =>
      Promise.try(
        () =>
          new Response(
            urlOf(input).endsWith(".xml")
              ? xmltv
              : '#EXTM3U\n#EXTINF:-1 tvg-id="one",One\nhttps://media.example/live.m3u8\n'
          )
      ),
  });
  const call = (path: string, body?: unknown) =>
    guide.handle(
      new Request(
        `http://couch.local/api/iptv${path}`,
        body === undefined
          ? undefined
          : {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            }
      ),
      () => ({ device: null, authority: "host", claimAvailable: false })
    );
  const listed = async () =>
    present(
      (
        (await bodyOf(call("/sources"))) as {
          sources: { hasGuide: boolean; programCount: number }[];
        }
      ).sources[0]
    );
  try {
    const created = await call("/sources", {
      name: "TV",
      playlistUrl: "https://media.example/channels.m3u",
      guideUrl: "https://media.example/guide.xml",
    });
    const { source } = await bodyOf<{ source: { id: string } }>(created);
    assert.deepEqual(await listed(), {
      ...(await listed()),
      hasGuide: true,
      programCount: 1,
    });
    assert.equal(JSON.stringify(await listed()).includes("guide.xml"), false);
    const response = await call("/guide");
    const { channels: guided } = await bodyOf<{
      channels: { id: string }[];
    }>(response);
    assert.equal(guide.programmeAt(present(guided[0]).id).now?.title, "News");
    assert.equal(
      await statusOf(
        call(`/sources/${source.id}`, { name: "TV", guideUrl: "" })
      ),
      200
    );
    const { programCount } = await listed();
    assert.equal(programCount, 1);
    assert.equal(
      await statusOf(
        call(`/sources/${source.id}`, { name: "TV", guideUrl: null })
      ),
      200
    );
    assert.deepEqual(await listed(), {
      ...(await listed()),
      hasGuide: false,
      programCount: 0,
    });
    const answer = await call("/guide");
    const { channels } = await bodyOf<{
      channels: { now: unknown; next: unknown }[];
    }>(answer);
    assert.deepEqual(
      channels.map((item) => [item.now, item.next]),
      [[null, null]]
    );
  } finally {
    guide.close();
  }
});
