import { expect, test } from "bun:test";
import { newestLast, newestPart } from "../src/client/sections/home/newest-list";
import type { ProviderItem } from "../src/shared/providers";

const item = (title: string, url: string, kind: ProviderItem["kind"] = "collection") =>
  ({ id: url, provider: "raiplay", kind, title, url }) satisfies ProviderItem;
const rai = (path: string) => `https://www.raiplay.it/programmi/${path}`;
const newest = (page: string, ...items: ProviderItem[]) =>
  newestPart({ item: item("The page", page), items })?.title;

test("a page that lists what's new itself is read as it is", () => {
  const show = "https://radioblackout.org/podcast/un-mese-in-vetrina/";
  expect(
    newest("https://radioblackout.org/shows/arsider/", item("Un mese in vetrina", show, "media")),
  ).toBeUndefined();
  // A Bandcamp fan's albums are what's new, not parts of the page, whatever their titles.
  const album = item("Fargo Season 2", "https://jeffrusso.bandcamp.com/album/fargo-season-2");
  expect(newest("https://bandcamp.com/fan", album)).toBeUndefined();
  expect(newest(show)).toBeUndefined();
});

test("a YouTube channel is read from its Videos", () => {
  const channel = "https://www.youtube.com/channel/UCSMOQeBJ2RAnuFungnQOxLg";
  expect(
    newest(
      channel,
      item("Videos", `${channel}/videos`),
      item("Playlists", `${channel}/playlists`),
      item("Shorts", `${channel}/shorts`),
    ),
  ).toBe("Videos");
});

test("a RaiPlay programme is read from its first set, past the episode that leads its page", () => {
  expect(
    newest(
      rai("blob"),
      item("Blob", "https://www.raiplay.it/video/2026/12/Blob.html", "media"),
      item("Puntate", rai("blob/ContentSet-9b430f17.json")),
      item("Speciali", rai("blob/ContentSet-b2a97710.json")),
    ),
  ).toBe("Puntate");
});

test("a series is read from its latest season, whatever order its seasons and clips come in", () => {
  expect(
    newest(
      rai("marefuori"),
      // The episode that leads the page can name its season too.
      item("Mare fuori - Stagione 2", "https://www.raiplay.it/video/2020/09/MF-S2E1.html", "media"),
      item("Episodi - Stagione 1", rai("marefuori/ContentSet-3abf9ae7.json")),
      item("Episodi - Stagione 2", rai("marefuori/ContentSet-5b5ed38e.json")),
      item("Clip", rai("marefuori/ContentSet-0c0a0b0e.json")),
      item("Clip - Stagione 2", rai("marefuori/ContentSet-0d0a0b0f.json")),
    ),
  ).toBe("Episodi - Stagione 2");
});

test("a catalogue's episodes are turned round, but not a long list read in pages, or its titles", () => {
  const episodes = [item("S02E01", "https://example.com/1", "media")];
  expect(newestLast("streamingcommunity", { items: episodes })).toBe(true);
  expect(newestLast("animeunity", { items: episodes, nextCursor: "121" })).toBe(false);
  expect(newestLast("animesaturn", { items: [item("A series", "https://example.com/2")] })).toBe(
    false,
  );
  expect(newestLast("archives", { items: episodes })).toBe(false);
});
