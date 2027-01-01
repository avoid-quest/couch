import { expect, test } from "bun:test";

import {
  guideFetch,
  parseGuideChannels,
  parseGuidePrograms,
} from "../src/server/iptv-feeds";
import { present } from "./values.fixture";

test("a channel list keeps playable channels and counts those needing headers or repeating a tvg-id", () => {
  const list = [
    "#EXTM3U",
    '#EXTINF:-1 tvg-id="one" group-title="News",One',
    "https://example.com/one.m3u8",
    '#EXTINF:-1 tvg-id="two" http-user-agent="Mozilla/5.0",Two',
    "#EXTVLCOPT:http-user-agent=Mozilla/5.0",
    "https://example.com/two.m3u8",
    '#EXTINF:-1 tvg-id="one",One again',
    "https://example.com/one-again.m3u8",
    '#EXTINF:-1 tvg-id="three" tvg-name="News, TV",',
    "relative/three.m3u8",
  ].join("\n");
  const { channels, skipped } = parseGuideChannels(
    list,
    "source",
    "https://example.com/list.m3u"
  );
  expect(channels.map((channel) => [channel.tvgId, channel.streamUrl])).toEqual(
    [
      ["one", "https://example.com/one.m3u8"],
      ["three", "https://example.com/relative/three.m3u8"],
    ]
  );
  expect(channels[1]?.name).toBe("News, TV");
  expect(skipped).toEqual({ headers: 1, duplicates: 1 });
});

test("optional malformed categories do not discard radio or television programmes", () => {
  const invalid = `<category/><category lang="en"/><category>  </category><category>${"x".repeat(501)}</category><category>bad&#x7f;label</category>`;
  const xml = `<tv><channel id="one"/>
    <programme channel="one" start="20261023090000 +0000" stop="20261023100000 +0000"><title>Morning</title>${invalid}<category lang="en"> Jazz </category><category>jazz</category><category>Experimental</category></programme>
    <programme channel="one" start="20261023100000 +0000" stop="20261023110000 +0000"><title>Next</title>${invalid}</programme>
  </tv>`;
  for (const partial of [false, true]) {
    const programmes = parseGuidePrograms(
      xml,
      [{ id: "station", tvgId: "one" }],
      { partial }
    );
    expect(programmes.map((programme) => programme.title)).toEqual([
      "Morning",
      "Next",
    ]);
    expect(present(programmes[0]).categories).toEqual(["Jazz", "Experimental"]);
    expect(present(programmes[1]).categories).toBeUndefined();
  }
  expect(() =>
    parseGuidePrograms(xml.replace("<title>Morning</title>", ""), [
      { id: "station", tvgId: "one" },
    ])
  ).toThrow("can't read this guide");
});

test("what is wrong with a guide or a list is named, not the person's own link", () => {
  const guide = (rows: string) => () =>
    parseGuidePrograms(`<tv><channel id="one"/>${rows}</tv>`, [
      { id: "station", tvgId: "one" },
    ]);
  expect(
    guide(
      '<programme channel="one" start="20261323100000 +0000" stop="20261323110000 +0000"><title>Bad</title></programme>'
    )
  ).toThrow("one of its times is wrong");
  expect(guide('<channel id="one"/>')).toThrow("two channels have the same id");
  expect(() =>
    parseGuidePrograms('<tv><channel id="one"/></tv>', [
      { id: "station", tvgId: "one" },
      { id: "other", tvgId: "two" },
    ])
  ).toThrow("Some of these channels are missing");
  expect(() =>
    parseGuideChannels(
      '#EXTM3U\n#EXTINF:-1 tvg-id="one",One\nrtmp://tv.example/one',
      "list",
      "https://tv.example/list.m3u"
    )
  ).toThrow("This list has a channel");
});

test("a discovered guide stays on its playlist's origin and a redirect loop stops", async () => {
  const signal = new AbortController().signal;
  const moved = (location: string) =>
    (() =>
      Promise.resolve(
        new Response(null, {
          status: 302,
          headers: { Location: location },
        })
      )) as typeof fetch;
  await expect(
    guideFetch(
      "https://tv.example/guide.xml",
      1024,
      moved("https://other.example/guide.xml"),
      signal,
      "https://tv.example"
    )
  ).rejects.toThrow(
    "The guide is on another website. Enter its link yourself."
  );
  await expect(
    guideFetch(
      "https://tv.example/guide.xml",
      1024,
      moved("/again.xml"),
      signal,
      "https://tv.example"
    )
  ).rejects.toThrow("This link leads nowhere. Check it.");
  const { url } = await guideFetch(
    "https://tv.example/guide.xml",
    1024,
    ((input: RequestInfo | URL) =>
      Promise.try(() =>
        String(input).endsWith("/guide.xml")
          ? new Response(null, {
              status: 301,
              headers: { Location: "/epg.xml" },
            })
          : new Response("<tv></tv>")
      )) as typeof fetch,
    signal,
    "https://tv.example"
  );
  expect(url).toBe("https://tv.example/epg.xml");
});
