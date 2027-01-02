import { expect, test } from "bun:test";

import { act } from "react";

import { useStationPress } from "../src/client/sections/shell/PaletteLink";
import { isMediaFileUrl } from "../src/shared/media";
import {
  bandcampFanUrl,
  linkTarget,
  pastedPage,
  liveOnPage,
  twitchChannelLogin,
  type ProviderItem,
  publicProviderMediaUrl,
  soundCloudListUrl,
  spotifyLink,
} from "../src/shared/providers";
import { renderHook } from "./hook.fixture";
import { nothing, standIn } from "./values.fixture";

test("a pasted link classifies from its URL alone", () => {
  const cases: [string, ReturnType<typeof linkTarget>][] = [
    [
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      { provider: "youtube", shape: "atom" },
    ],
    [
      "https://youtu.be/dQw4w9WgXcQ?si=share",
      { provider: "youtube", shape: "atom" },
    ],
    [
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s",
      { provider: "youtube", shape: "atom" },
    ],
    [
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI",
      { provider: "youtube", shape: "atom" },
    ],
    [
      "https://www.youtube.com/playlist?list=PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI",
      { provider: "youtube", shape: "playlist" },
    ],
    ["https://www.youtube.com/@couch", { provider: "youtube", shape: "page" }],
    [
      "https://soundcloud.com/bubble_wrap/sets/imballata-on-radio-blackout?si=x",
      { provider: "soundcloud", shape: "playlist" },
    ],
    [
      "https://soundcloud.com/bubble_wrap",
      { provider: "soundcloud", shape: "playlist" },
    ],
    [
      "https://soundcloud.com/bubble_wrap/gisela?si=x",
      { provider: "soundcloud", shape: "atom" },
    ],
    [
      "https://soundcloud.com/bubble_wrap/likes",
      { provider: "soundcloud", shape: "playlist" },
    ],
    [
      "https://soundcloud.com/bubble_wrap/albums",
      { provider: "soundcloud", shape: "page" },
    ],
    ["https://soundcloud.com/bubble_wrap/followers", undefined],
    ["https://soundcloud.com/discover", undefined],
    [
      "https://nilsfrahm.bandcamp.com/album/all-melody",
      { provider: "bandcamp", shape: "playlist" },
    ],
    [
      "https://nilsfrahm.bandcamp.com/track/sunson",
      { provider: "bandcamp", shape: "atom" },
    ],
    [
      "https://bandcamp.com/umbertopasinetti",
      { provider: "bandcamp", shape: "playlist" },
    ],
    [
      "https://bandcamp.com/umbertopasinetti/wishlist",
      { provider: "bandcamp", shape: "playlist" },
    ],
    [
      "https://hyperdub.bandcamp.com/music",
      { provider: "bandcamp", shape: "page" },
    ],
    ["https://hyperdub.bandcamp.com", { provider: "bandcamp", shape: "page" }],
    ["https://bandcamp.com/discover", undefined],
    ["https://www.twitch.tv/videos/1990742383", undefined],
    ["https://clips.twitch.tv/AmazonianPluckyTofuKappaPride", undefined],
    [
      "https://www.twitch.tv/monstercat/clip/AmazonianPluckyTofuKappaPride",
      undefined,
    ],
    ["https://www.twitch.tv/monstercat", { provider: "twitch", shape: "page" }],
    [
      "https://open.spotify.com/intl-it/album/4aawyAB9vmqN3uQ7FjRGTy",
      { provider: "spotify", shape: "playlist" },
    ],
    [
      "https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC?si=x",
      { provider: "spotify", shape: "atom" },
    ],
    ["https://open.spotify.com/show/4rOoJ6Egrf8K2IrywzwOMk", undefined],
    [
      "https://open.spotify.com/intl-it/artist/2enCZC6FjkZDdEW7rKBfw0",
      { provider: "spotify", shape: "playlist" },
    ],
    [
      "https://lyl.live/episode/dj-ale",
      { provider: "archives", shape: "atom" },
    ],
    [
      "https://lyl.live/shows/residents?styles=Baile%20Funk",
      { provider: "archives", shape: "playlist" },
    ],
    [
      "https://radioblackout.org/shows/arsider/",
      { provider: "archives", shape: "playlist" },
    ],
    [
      "https://www.nts.live/shows/minimal-effort",
      { provider: "archives", shape: "playlist" },
    ],
    ["https://radio.syg.ma/shows", { provider: "archives", shape: "page" }],
    ["https://lyl.live", { provider: "archives", shape: "station" }],
    ["https://radioblackout.org/", { provider: "archives", shape: "station" }],
    ["https://radioalhara.net/", { provider: "archives", shape: "station" }],
    [
      "https://www.mixcloud.com/lylradio/",
      { provider: "mixcloud", shape: "playlist" },
    ],
    ["https://user:secret@www.youtube.com/watch?v=dQw4w9WgXcQ", undefined],
  ];
  for (const [url, target] of cases)
    expect([url, linkTarget(url)]).toEqual([url, target]);
});

test("list links normalize to their canonical public page", () => {
  expect(
    soundCloudListUrl("https://m.soundcloud.com/Bubble_Wrap/sets/x/")
  ).toBe("https://soundcloud.com/Bubble_Wrap/sets/x");
  expect(
    soundCloudListUrl("https://soundcloud.com/a/sets/x?secret_token=s-1")
  ).toBeUndefined();
  expect(soundCloudListUrl("https://soundcloud.com/a/b")).toBeUndefined();
  expect(bandcampFanUrl("https://www.bandcamp.com/Fan_1/wishlist/")).toEqual({
    url: "https://bandcamp.com/fan_1/wishlist",
    fan: "fan_1",
    list: "wishlist",
  });
  expect(bandcampFanUrl("https://artist.bandcamp.com/fan")).toBeUndefined();
  expect(
    spotifyLink("https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M")
  ).toEqual({
    url: "https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M",
    kind: "playlist",
    id: "37i9dQZF1DXcBWIGoYBM5M",
  });
  expect(
    spotifyLink("https://open.spotify.com:444/track/4uLU6hMCjMI75M1A2tKUQC")
  ).toBeUndefined();
  expect(
    publicProviderMediaUrl(
      "https://open.spotify.com/intl-it/track/4uLU6hMCjMI75M1A2tKUQC?si=x"
    )
  ).toBe("https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC");
  expect(
    publicProviderMediaUrl(
      "https://open.spotify.com/album/4aawyAB9vmqN3uQ7FjRGTy"
    )
  ).toBeUndefined();
});

const plays = (url: string) => !linkTarget(url) && isMediaFileUrl(url);
test("a pasted file of media on a site Couch doesn't know plays as itself; any other link goes through its page", () => {
  for (const url of [
    "https://media.example/film.mp4",
    "https://media.example/Film%20Night.AVI",
    "https://media.example/live/index.m3u8?token=x",
    "https://media.example/song.flac",
  ])
    expect(plays(url)).toBe(true);
  for (const url of [
    "https://media.example/watch",
    "https://media.example/mp4",
    "https://media.example/page.html",
    "https://media.example/live/manifest.mpd",
    "https://media.example/archive.mp4/",
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  ])
    expect(plays(url)).toBe(false);
});

const page = (url: string) => pastedPage(url, linkTarget(url));
test("a pasted video's title is read from its own page: without its list, or without RaiPlay's tracking", () => {
  expect(
    page(
      "https://www.youtube.com/watch?v=aqz-KE-bpKQ&list=PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG&index=3"
    )
  ).toBe("https://www.youtube.com/watch?v=aqz-KE-bpKQ");
  for (const url of [
    "https://www.youtube.com/watch?list=PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG",
    "https://www.youtube.com/watch?v=bad&list=PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG",
  ])
    expect(page(url)).toBe(url);
  expect(
    page(
      "https://www.raiplay.it/video/2024/01/Blob-abc.html?wt_mc=2.www.wzp.raiplay_vod#t"
    )
  ).toBe("https://www.raiplay.it/video/2024/01/Blob-abc.html");
});

const item = (live: boolean) => standIn<ProviderItem>({ live });
test("a pasted Twitch channel plays while its page marks it live; a directory or a category is no channel", () => {
  expect(twitchChannelLogin("https://www.twitch.tv/NTS_Radio/")).toBe(
    "nts_radio"
  );
  for (const url of [
    "https://www.twitch.tv/directory",
    "https://www.twitch.tv/directory/category/music",
    "https://www.twitch.tv/videos/123",
    "https://www.twitch.tv/",
    "https://www.youtube.com/@couch",
  ])
    expect(twitchChannelLogin(url)).toBeUndefined();
  expect(liveOnPage({ items: [item(true), item(false)] })).toBe(true);
  expect(liveOnPage({ items: [item(false), item(false)] })).toBe(false);
  expect(liveOnPage({ items: [] })).toBe(false);
});

test("a station's link pressed before its source answers opens once it does, unless another link was typed", () => {
  const opened: string[] = [];
  let press = nothing;
  type Link = { url: string; station?: string | null };
  const palette = renderHook(
    ({ url, station }: Link) => {
      [, press] = useStationPress(url, station, (found) =>
        opened.push(found ?? `page of ${url}`)
      );
    },
    standIn<Link>({ url: "nts" })
  );
  act(() => press());
  expect(opened).toEqual([]);
  palette.render({ url: "nts", station: "NTS 1" });
  palette.render({ url: "nts", station: "NTS 1 again" });
  expect(opened).toEqual(["NTS 1"]);
  palette.render({ url: "blog" });
  act(() => press());
  palette.render({ url: "blog", station: null });
  expect(opened).toEqual(["NTS 1", "page of blog"]);
  palette.render({ url: "lyl" });
  act(() => press());
  palette.render({ url: "lylo" });
  palette.render({ url: "lyl", station: "LYL" });
  expect(opened).toHaveLength(2);
  palette.end();
});

test("what isn't an address leads nowhere, as in an empty search field", () => {
  for (const text of ["", "https://", "big buck bunny", "https://[", "ftp://x"])
    expect([text, linkTarget(text)]).toEqual([text, undefined]);
});
