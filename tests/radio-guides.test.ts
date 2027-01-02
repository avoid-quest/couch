import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import {
  parseGuideChannels,
  parseGuidePrograms,
} from "../src/server/iptv-feeds";
import { retryAfter } from "../src/server/providers/http";
import { createRadioGuides } from "../src/server/radio-guides";
import { readRadioSource } from "../src/server/radio-playlists";
import {
  radioNow,
  radioNext,
  radioShows,
  type RadioGuide,
  type RadioProgrammeDetails,
} from "../src/shared/radio";
import { present, standIn } from "./values.fixture";

type Asked = Parameters<ReturnType<typeof createRadioGuides>["get"]>;

const playlist = readFileSync(
  new URL("./fixtures/radio/community.m3u", import.meta.url),
  "utf8"
);
const xml = readFileSync(
  new URL("./fixtures/radio/community.xml", import.meta.url),
  "utf8"
);
const start = Date.parse("2026-10-24T23:30:00Z"),
  end = start + 3_600_000;
const now = start + 900_000;
const live: RadioProgrammeDetails = {
  stationId: "main",
  provider: "radio",
  title: "Night Shift",
  sampledAt: now - 1000,
  expiresAt: end + 900_000,
  genre: "Jazz",
  artist: "Alex",
  album: "Night series",
  artworkUrl: "https://example.com/live.jpg",
  description: "Live description",
  programmeUrl: "https://example.com/show",
  bitrate: 192,
};
const guide: RadioGuide = {
  programmes: [
    {
      id: "one",
      title: "Night Shift",
      start,
      end,
      categories: ["Experimental"],
      description: "Guide description",
    },
    {
      id: "two",
      title: "After Hours",
      start: end + 3_600_000,
      end: end + 7_200_000,
    },
  ],
  live,
};

test("a station's show changes with what's on, not with each answer or a live title's minute", () => {
  const minute = { programmes: [], live: { ...live, expiresAt: now + 59_000 } };
  const shown = radioShows({ main: guide, minute }, now);
  const renewed = {
    ...live,
    sampledAt: now + 60_000,
    expiresAt: end + 960_000,
  };
  expect(radioShows({ main: guide, minute }, now + 60_000)).toEqual(shown);
  expect(
    radioShows(
      {
        main: { ...guide, live: renewed },
        minute: { programmes: [], live: renewed },
      },
      now
    )
  ).toEqual(shown);
  const next = { ...guide, live: { ...renewed, title: "Late Show" } };
  expect(radioShows({ main: next }, now + 60_000).shows.main?.title).toBe(
    "Late Show"
  );
  expect(radioShows({ main: guide }, end).shows.main).toBeNull();
});

test("texts that no tile shows and what's on later leave a station's show as it is", () => {
  const [one, two] = guide.programmes;
  const later = {
    ...present(two),
    start: present(two).start + 1_800_000,
    end: present(two).end + 1_800_000,
  };
  const retold: RadioGuide = {
    programmes: [
      { ...present(one), description: "Told anew" },
      {
        ...later,
        title: "Later Hours",
        artworkUrl: "https://example.com/later.jpg",
      },
      {
        id: "three",
        title: "Dawn",
        start: later.end,
        end: later.end + 3_600_000,
      },
    ],
    live: {
      ...live,
      description: "Told anew",
      album: "Day series",
      bitrate: 320,
      programmeUrl: "https://example.com/other",
    },
  };
  const shown = radioShows({ main: guide }, now);
  expect(radioShows({ main: retold }, now)).toEqual(shown);
  expect(shown.next).toBe(end);
  const renamed = { ...retold, live: { ...live, title: "Late Show" } };
  expect(radioShows({ main: renamed }, now)).not.toEqual(shown);
});

test("generic radio M3U discovers a relative guide, keeps exact IDs and does not execute directives", async () => {
  const source = await readRadioSource(
    "https://community.example/list.m3u",
    "source",
    () => Promise.resolve(new Response(playlist)),
    new AbortController().signal
  );
  expect(source.discoveredGuideUrl).toBe("https://community.example/guide.xml");
  expect(source.stations).toHaveLength(3);
  const other = await readRadioSource(
    "https://community.example/list.m3u",
    "other",
    () => Promise.resolve(new Response(playlist)),
    new AbortController().signal
  );
  expect(present(other.stations[0]).id).not.toBe(
    present(source.stations[0]).id
  );
  const untrusted = await readRadioSource(
    "https://community.example/list.m3u",
    "source",
    () =>
      Promise.try(
        () =>
          new Response(
            playlist.replace("guide.xml", "http://127.0.0.1/private")
          )
      ),
    new AbortController().signal
  );
  expect(untrusted.discoveredGuideUrl).toBeNull();
  await expect(
    readRadioSource(
      "https://community.example/list.m3u",
      "source",
      () =>
        Promise.try(
          () =>
            new Response(
              playlist.replace('radio="true"', 'http-user-agent="custom"')
            )
        ),
      new AbortController().signal
    )
  ).rejects.toThrow("need settings");
});

test("shared XMLTV retains categories and optional safe artwork, permits partial radio coverage, and keeps TV strict", () => {
  const channels = [
    { id: "main", tvgId: "community.main" },
    { id: "missing", tvgId: "community.unscheduled" },
  ];
  const rows = parseGuidePrograms(xml, channels, {
    partial: true,
    base: "https://community.example/guide.xml",
  });
  expect(rows[0]).toMatchObject({
    channelId: "main",
    start,
    end,
    categories: ["Jazz", "Experimental"],
    artworkUrl: "https://community.example/art/night.jpg",
  });
  expect(present(rows[1]).artworkUrl).toBeUndefined();
  expect(present(rows[1]).start).toBe(end + 3_600_000);
  expect(
    parseGuidePrograms(xml, [{ id: "wrong", tvgId: "Community.main" }], {
      partial: true,
    })
  ).toEqual([]);
  expect(() => parseGuidePrograms(xml, channels)).toThrow("match");
  expect(() =>
    parseGuideChannels(playlist, "source", "https://example.com/list")
  ).toThrow("radio stations");
  expect(
    parseGuidePrograms('<tv><channel id="one"/></tv>', [
      { id: "one", tvgId: "one" },
    ])
  ).toEqual([]);
  expect(() =>
    parseGuidePrograms('<!DOCTYPE tv [<!ENTITY x "bad">]><tv/>', [])
  ).toThrow("DOCTYPE");
});

test("schedule precedence, enrichment matching, freshness, gaps and next entries share one rule", () => {
  const current = present(radioNow(guide, "station", now));
  expect(current).toMatchObject({
    title: "Night Shift",
    description: "Guide description",
    artworkUrl: live.artworkUrl,
    artist: "Alex",
    expiresAt: end,
    start,
    end,
  });
  expect(
    radioNow(
      {
        ...guide,
        programmes: [
          {
            ...present(guide.programmes[0]),
            artworkUrl: "https://example.com/scheduled.jpg",
          },
        ],
      },
      "station",
      now
    )?.artworkUrl
  ).toBe("https://example.com/scheduled.jpg");
  expect(
    radioNow(
      { ...guide, live: { ...live, sampledAt: start - 1 } },
      "station",
      now
    )?.artworkUrl
  ).toBeUndefined();
  expect(
    radioNow({ ...guide, live: { ...live, expiresAt: now } }, "station", now)
      ?.artworkUrl
  ).toBeUndefined();
  expect(radioNow(guide, "station", end)).toBeNull();
  expect(radioNext(guide, end)?.title).toBe("After Hours");
  const next = present(radioNow(guide, "station", end + 3_600_000));
  expect(next.title).toBe("After Hours");
  expect(next.artworkUrl).toBeUndefined();
  expect(next.genre).toBeUndefined();
  expect(radioNow({ programmes: [], live }, "station", now)).toEqual(live);
  const overlap = {
    ...guide,
    programmes: [
      ...guide.programmes,
      { id: "overlap", title: "New overlapping slot", start: now + 1000, end },
    ],
  };
  expect(radioNow(overlap, "station", now)?.expiresAt).toBe(now + 1000);
  expect(radioNow(overlap, "station", now + 1000)?.title).toBe(
    "New overlapping slot"
  );
});

test("a broad schedule slot does not replace a fresh live show's title and artwork", () => {
  const slot = {
    id: "rotation",
    title: "Rotation",
    start,
    end,
    artworkUrl: "https://example.com/slot.jpg",
    description: "Schedule slot",
    categories: ["Talk"],
  };
  const rotation: RadioGuide = {
    programmes: [slot, present(guide.programmes[1])],
    live,
  };
  const current = present(radioNow(rotation, "station", now));
  expect(current.title).toBe(live.title);
  expect(current.artworkUrl).toBe(live.artworkUrl);
  expect(current.description).toBe(live.description);
  expect(current.expiresAt).toBe(end);
  expect(
    radioNow({ ...rotation, live: { ...live, expiresAt: now } }, "station", now)
  ).toMatchObject(slot);
  expect(
    radioNow(
      { ...rotation, live: { ...live, sampledAt: start - 1 } },
      "station",
      now
    )
  ).toMatchObject(slot);
  expect(radioNow(rotation, "station", end)).toBeNull();
});

test("guide reads share cache and retry-after, restrict redirects, and explicitly allow another origin", async () => {
  let calls = 0,
    clock = now,
    mode = "limited";
  const hub = createRadioGuides({
    now: () => clock,
    signal: new AbortController().signal,
    fetch: () =>
      Promise.try(() => {
        calls++;
        if (mode === "limited")
          return new Response(null, {
            status: 429,
            headers: { "Retry-After": "300" },
          });
        if (mode === "redirect")
          return new Response(null, {
            status: 302,
            headers: { Location: "http://127.0.0.1/private" },
          });
        return new Response(xml);
      }),
  });
  const source = standIn<Asked[0]>({
    id: "source",
    url: "https://community.example/list",
    discoveredGuideUrl: "https://community.example/guide.xml",
  });
  const stations = [
    standIn<Asked[1][number]>({ id: "station", tvgId: "community.main" }),
  ];
  await Promise.all([hub.get(source, stations), hub.get(source, stations)]);
  expect(calls).toBe(1);
  clock += 60_000;
  await hub.get(source, stations);
  expect(calls).toBe(1);
  clock += 240_000;
  mode = "redirect";
  await hub.get(source, stations);
  expect(calls).toBe(2);
  mode = "ok";
  const explicit = await hub.get(
    { ...source, guideUrl: "https://another.example/guide.xml" },
    stations
  );
  expect(explicit.programmes.get("station")).toHaveLength(2);
  await hub.get(
    { ...source, guideUrl: "https://another.example/guide.xml" },
    stations
  );
  expect(calls).toBe(3);
});

test("a guide read that failed without the network is read again as soon as it is back, keeping what loaded", async () => {
  let calls = 0,
    online = false;
  const hub = createRadioGuides({
    now: () => now,
    signal: new AbortController().signal,
    fetch: () =>
      Promise.try(() => {
        calls++;
        if (!online)
          throw new TypeError("getaddrinfo ENOTFOUND community.example");
        return new Response(xml);
      }),
  });
  const source = standIn<Asked[0]>({
    id: "source",
    url: "https://community.example/list",
    discoveredGuideUrl: "https://community.example/guide.xml",
  });
  const stations = [
    standIn<Asked[1][number]>({ id: "station", tvgId: "community.main" }),
  ];
  const { programmes } = await hub.get(source, stations);
  expect(programmes.size).toBe(0);
  online = true;
  await hub.get(source, stations);
  expect(calls).toBe(1);
  hub.expire();
  const fresh = await hub.get(source, stations);
  expect(fresh.programmes.get("station")).toHaveLength(2);
  expect(calls).toBe(2);
  online = false;
  hub.expire();
  const kept = await hub.get(source, stations);
  expect(kept.programmes.get("station")).toHaveLength(2);
  expect(calls).toBe(3);
});

test("retryAfter reads delay-seconds digits or a GMT HTTP-date, held between 30 s and 15 min", () => {
  const today = Date.parse("2026-12-14T12:00:00Z");
  const cases: [string | null, number | undefined][] = [
    [null, undefined],
    ["soon", undefined],
    ["0", 30_000],
    ["45", 45_000],
    ["1e3", undefined],
    ["0x10", undefined],
    ["4.5", undefined],
    ["99999999999999999999", undefined],
    ["Mon, 14 Dec 2026 12:05:00 GMT", 300_000],
    ["Mon, 14 Dec 2026 11:00:00 GMT", 30_000],
    ["2026-12-14T12:05:00Z", undefined],
    ["Mon, 14 Dec 2026 13:05:00 +0100", undefined],
  ];
  expect(cases.map(([header]) => retryAfter(header, today))).toEqual(
    cases.map(([, ms]) => ms)
  );
});
