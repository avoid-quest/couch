import { expect, test } from "bun:test";
import { hasWords, keptFor, orderPast, type Kept } from "../src/client/sections/saved/kept";
import { createProviders } from "../src/server/providers";
import type { ProviderId, ProviderItem } from "../src/shared/providers";

const page = (
  provider: ProviderId,
  kind: ProviderItem["kind"],
  url: string,
  at?: number,
): Kept => ({
  key: url,
  kind: "provider",
  item: { id: url, provider, kind, title: url.split("/").at(-1) ?? "", url },
  at,
});
const later = (title: string, url: string, at: number, duration?: number): Kept => ({
  key: title,
  kind: "later",
  item: { id: title, title, url, duration },
  at,
});
const all: Kept[] = [
  later("Così fan tutte", "https://www.youtube.com/watch?v=abcdefghijk", 5, 7200),
  later("Texas Sun", "https://open.spotify.com/track/24ntSW3QVJzR79lHAAOTaY", 9, 250),
  page("youtube", "channel", "https://www.youtube.com/@kexp", 7),
  page("soundcloud", "collection", "https://soundcloud.com/floatingpoints"),
  page("bandcamp", "collection", "https://khruangbin.bandcamp.com/album/mordechai", 3),
  page("animeunity", "collection", "https://www.animeunity.so/anime/12-one-piece", 1),
  {
    key: "list",
    kind: "list",
    item: {
      id: "list",
      name: "Sunday slow",
      revision: 1,
      updatedAt: 6,
      source: null,
      entryCount: 5,
      totalDuration: 1000,
    },
    at: 6,
  },
  {
    key: "played",
    kind: "played",
    item: {
      mediaId: "played",
      title: "Played",
      position: 0,
      duration: 60,
      watched: true,
      lastPlayedAt: 99,
    },
    at: 99,
  },
];
const keys = (...how: [Parameters<typeof keptFor>[1], Parameters<typeof keptFor>[2], string?]) =>
  keptFor(all, how[0], how[1], how[2] ?? "").map((kept) =>
    kept.key.split("/").at(-1)?.replace("watch?v=", ""),
  );

test("each thing in Saved has one filter, and All holds everything but what was only played", () => {
  expect(keys("videos", "own")).toEqual(["Così fan tutte", "12-one-piece"]);
  expect(keys("music", "own")).toEqual(["Texas Sun", "mordechai"]);
  expect(keys("channels", "own")).toEqual(["@kexp", "floatingpoints"]);
  expect(keys("lists", "own")).toEqual(["list"]);
  expect(keys("played", "own")).toEqual(["played"]);
  expect(keys(undefined, "own")).toHaveLength(all.length - 1);
});

test("what has no time or no length comes last, in its own order", () => {
  expect(keys(undefined, "newest")).toEqual([
    "Texas Sun",
    "@kexp",
    "list",
    "Così fan tutte",
    "mordechai",
    "12-one-piece",
    // Saved before Couch remembered when.
    "floatingpoints",
  ]);
  expect(keys(undefined, "shortest").slice(0, 4)).toEqual([
    "Texas Sun",
    "list",
    "Così fan tutte",
    "@kexp",
  ]);
});

test("a search finds every word, wherever it stands and without its accents", () => {
  expect(keys(undefined, "own", "tutte cosi")).toEqual(["Così fan tutte"]);
  expect(keys(undefined, "own", "spotify")).toEqual(["Texas Sun"]);
  expect(keys("music", "own", "cosi")).toEqual([]);
});

test("identified songs are searched like the rest", () => {
  expect(hasWords("Halo Beyoncé Radio Alhara", "beyonce halo")).toBe(true);
  expect(hasWords("Halo Beyoncé Radio Alhara", "beyonce hello")).toBe(false);
});

test("Move goes past the next one that is shown, whatever a filter leaves out in between", () => {
  const own = keptFor(all, "channels", "own", "");
  const [artist] = own.slice(-1);
  const kexp = own[0];
  if (!artist || !kexp) throw new Error("Two channels are saved.");
  const channels = all.flatMap((kept) => (kept.kind === "provider" ? [kept.item.id] : []));
  const [first, second, ...rest] = channels;
  // Past Mordechai and One Piece, which aren't channels, if they stood in between.
  const between = [
    kexp,
    ...all.filter((kept) => kept.kind === "provider" && kept !== kexp && kept !== artist),
    artist,
  ];
  const moved = orderPast(between, own, artist, -1);
  expect(moved?.slice(0, 2)).toEqual([second, first]);
  expect(moved?.toSorted()).toEqual([first, second, ...rest].flatMap((id) => id ?? []).toSorted());
  expect(orderPast(between, own, artist, 1)).toBeUndefined();
});

test("a channel keeps when it was saved, also through Undo and when it is saved again", async () => {
  const providers = createProviders({ databasePath: ":memory:" });
  const item: ProviderItem = {
    id: "",
    provider: "youtube",
    kind: "channel",
    title: "KEXP",
    url: "https://www.youtube.com/@kexp",
  };
  const save = (savedAt?: number) =>
    providers.handle(
      new Request("http://couch/api/providers/favorites", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ item, savedAt }),
      }),
    );
  const savedAt = async () => {
    const answer = await providers.handle(new Request("http://couch/api/providers/favorites"));
    const saved = (await answer.json()) as { savedAt: Record<string, number> };
    return Object.values(saved.savedAt)[0];
  };
  await save(1234);
  await save();
  expect(await savedAt()).toBe(1234);
  providers.close();
});
