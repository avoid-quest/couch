import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { answering, foldCopies, searchRelevance } from "../src/client/search";
import { houseSource, linkOf, typedRow } from "../src/client/search-route";
import { completeScope } from "../src/client/search-scope";
import answers from "./fixtures/search-answers.json";
import { providerNames, type ProviderId, type ProviderItem } from "../src/shared/providers";
import { collectionLabel, type SearchHit } from "../src/client/sections/find/SearchOnlineResults";
import {
  bestMatch,
  groupHits,
  leadingHit,
  readyGroups,
  topRank,
  useSearchGroups,
  whoMayLead,
} from "../src/client/sections/find/search-groups";
import { isCalled } from "../src/client/sections/find/called";
import { matchesHidden } from "../src/shared/hidden";
import { radioMatches, type RadioStation } from "../src/shared/radio";

test("one-character words participate in close and strong matches", () => {
  const x = searchRelevance("x");
  expect(x.close({ title: "Unrelated", meta: "YouTube" })).toBe(false);
  expect(x.strong({ title: "X" })).toBe(true);
  const query = searchRelevance("a b", true);
  expect(query.strong({ title: "A beautiful day" })).toBe(true);
  expect(searchRelevance("a b").strong({ title: "A beautiful day" })).toBe(false);
  expect(query.close({ title: "Radio", meta: "NTS" })).toBe(false);
  expect(searchRelevance("nts").close({ title: "Quints", meta: "" })).toBe(false);
  expect(searchRelevance("café").strong({ title: "Café live" })).toBe(true);
});

test("a Radio search finds a station by part of its name, while other hits still need whole words", () => {
  expect(searchRelevance("cashm").close({ title: "Cashmere Radio", meta: "", kind: "Radio" })).toBe(
    true,
  );
  expect(
    searchRelevance("radio cashm").close({ title: "Cashmere Radio", meta: "", kind: "Radio" }),
  ).toBe(true);
  expect(searchRelevance("cashm").close({ title: "Cashmere Radio", meta: "" })).toBe(false);
  expect(
    searchRelevance("northw").close({ title: "Cashmere Radio", meta: "", kind: "Radio" }),
  ).toBe(false);
});

test("radio relevance includes metadata omitted from its caption, without matching the next show", () => {
  const hit = {
    title: "NTS Radio",
    meta: "Early Bird, Jazz",
    radio: {
      id: "station",
      title: "NTS Radio",
      url: "https://example.com/radio",
      host: "Alex",
      tags: ["Talk"],
      categories: ["Experimental"],
      group: "Community network",
      next: { start: 0, title: "Afternoon selections" },
    },
  };
  for (const query of ["Alex", "Talk", "Experimental", "Community"])
    expect(searchRelevance(query).close(hit)).toBe(true);
  expect(searchRelevance("Alex").strong(hit)).toBe(false);
  expect(searchRelevance("Afternoon").close(hit)).toBe(false);
});

test("case and accents fold, so a plain query finds an accented title", () => {
  expect(searchRelevance("dj ale").strong({ title: "DJ Alé" })).toBe(true);
  expect(searchRelevance("DJ alé").strong({ title: "dj ale live" })).toBe(true);
  expect(completeScope("Ràdio")?.label).toBe("Radio");
});

test("a word of a script without spaces is found inside a name", () => {
  expect(searchRelevance("掘").close({ title: "Diggin掘 w/ Kun", meta: "HKCR" })).toBe(true);
  expect(searchRelevance("丛林").strength("北京丛林探险队 P.J.E.T.")).toBe(2);
  expect(searchRelevance("掘").close({ title: "Museifu Dystopia", meta: "HKCR" })).toBe(false);
});

test("what the sources found shows when no hit has every word, once all of them have answered", () => {
  const { close } = searchRelevance("techno mix playlist");
  const mix = { title: "Techno Mix 2026" };
  const playlist = { title: "Techno mix, the playlist" };
  const shown = (hits: { title: string }[], answered: boolean) =>
    hits.filter(answering(hits, close, answered));
  expect(shown([mix], true)).toEqual([mix]);
  expect(shown([mix], false)).toEqual([]);
  expect(shown([mix, playlist], true)).toEqual([playlist]);
});

test("title strength: the query itself, then every word, then some word", () => {
  const { strength } = searchRelevance("dj ale");
  expect(strength("DJ Alé")).toBe(3);
  expect(strength("DJ Alé (One Off Lyon)")).toBe(2);
  expect(strength("Alessandro's DJ set")).toBe(1);
  // While typing, the last word may still be the start of one.
  expect(searchRelevance("dj ale", true).strength("Alessandro's DJ set")).toBe(2);
  expect(searchRelevance("ale dj", true).strength("Alessandro's DJ set")).toBe(1);
  expect(strength("DJ Spel")).toBe(1);
  expect(strength("Ghettology")).toBe(0);
});

const hit = (source: string, title: string) =>
  ({ id: `${source}:${title}`, source, title }) as unknown as SearchHit;

test("the same recording from several sources shows once, with the others in its meta", () => {
  const episode = {
    ...hit("Radio archives", "DJ Alé"),
    url: "https://lyl.live/episode/dj-ale",
    duration: 3600,
    copies: [
      "https://www.mixcloud.com/lylradio/dj-al%C3%A9-dj-al%C3%A9-22102026/",
      "https://soundcloud.com/lyl_radio/dj-ale",
    ],
  };
  const mixcloud = {
    ...hit("Mixcloud", "DJ Alé - DJ Alé (22.10.2026)"),
    url: "https://www.mixcloud.com/lylradio/dj-alé-dj-alé-22102026/",
  };
  const soundcloud = {
    ...hit("SoundCloud", "DJ Alé"),
    url: "https://soundcloud.com/lyl_radio/dj-ale?utm_source=x",
  };
  const by = { creator: { title: "DJ Alé", url: "https://lyl.live/dj-ale" } };
  const upload = {
    ...hit("YouTube", "dj ale"),
    url: "https://youtu.be/x",
    duration: 3630,
    creator: { title: "DJ Ale - Topic", url: "https://www.youtube.com/@djale" },
  };
  const other = { ...hit("YouTube", "DJ Alé"), url: "https://youtu.be/y", duration: 1800 };
  const folded = foldCopies([{ ...episode, ...by }, mixcloud, soundcloud, upload, other]);
  expect(folded.map((each) => [each.source, each.also])).toEqual([
    ["Radio archives", ["Mixcloud", "SoundCloud", "YouTube"]],
    ["YouTube", undefined],
  ]);
  expect(folded[1]!.url).toBe("https://youtu.be/y");
  // The station's own episode stands for its copies, even when a copy came first.
  expect(
    foldCopies([mixcloud, episode, soundcloud]).map((each) => [each.source, each.also]),
  ).toEqual([["Radio archives", ["Mixcloud", "SoundCloud"]]]);
  // Copies that came first under other titles all fold into the episode naming them.
  expect(
    foldCopies([mixcloud, soundcloud, episode]).map((each) => [each.source, each.also]),
  ).toEqual([["Radio archives", ["Mixcloud", "SoundCloud"]]]);
  // A YouTube copy is its video, not every YouTube page.
  const named = { ...episode, copies: ["https://www.youtube.com/watch?v=aaaaaaaaaaa"] };
  const watch = (id: string) => ({
    ...hit("YouTube", `Upload ${id}`),
    url: `https://www.youtube.com/watch?v=${id}`,
  });
  expect(
    foldCopies([named, watch("aaaaaaaaaaa"), watch("bbbbbbbbbbb")]).map((each) => each.source),
  ).toEqual(["Radio archives", "YouTube"]);
  // A video's ID keeps its case.
  expect(foldCopies([named, watch("aaaaaaaaaaA")]).map((each) => each.source)).toEqual([
    "Radio archives",
    "YouTube",
  ]);
});

test("only a certain copy folds: the same title, artist and length", () => {
  const song = (source: string, by: string, duration: number) => ({
    ...hit(source, "Hope"),
    meta: by ? `${by} · ${source}` : source,
    duration,
  });
  const rows = (...hits: ReturnType<typeof song>[]) => foldCopies(hits).length;
  expect(rows(song("SoundCloud", "Arsider", 252.84), song("Spotify", "Arsider", 252.81))).toBe(1);
  expect(rows(song("SoundCloud", "Arsider", 45), song("Bandcamp", "Sensato", 45))).toBe(2);
  expect(rows(song("SoundCloud", "Arsider", 111), song("Spotify", "Arsider", 116.6))).toBe(2);
  // Nobody says who this one is by.
  expect(rows(song("SoundCloud", "Arsider", 45), song("YouTube", "", 45))).toBe(2);
});

const summariesOf = (...hits: SearchHit[]) =>
  Object.fromEntries(
    [...new Set(hits.map((each) => each.source))].map((source) => {
      const own = hits.filter((each) => each.source === source);
      return [source, { count: own.length, hits: own, loading: false, error: false }];
    }),
  );
const everything = { source: "All" };

test("a copy out of the chosen kind never folds away the one in it", () => {
  const by = { title: "Kavinsky", url: "https://example.com/kavinsky" };
  const film = { ...hit("YouTube", "Night Drive"), kind: "Video", duration: 540, creator: by };
  const mix = { ...hit("SoundCloud", "Night Drive"), kind: "Music", duration: 541, creator: by };
  const shown = (kind?: "mixes") =>
    groupHits(summariesOf(film as SearchHit, mix as SearchHit), {
      query: "night drive",
      scope: { source: "All", kind },
    }).groups.flatMap(({ id, hits }) => hits.map((each) => [id, each.source]));
  expect(shown()).toEqual([["videos", "YouTube"]]);
  expect(shown("mixes")).toEqual([["mixes", "SoundCloud"]]);
});

test("a kind holds its best answers first, whoever they came from, and what shows stays first", () => {
  const album = (source: string, title: string, by: string) =>
    ({
      ...hit(source, title),
      kind: "Music",
      collection: source === "Bandcamp" ? "Album" : "List",
      url: `https://open.spotify.com/album/${title.replaceAll(" ", "").padEnd(22, "0")}`,
      meta: `${by} · ${source}`,
    }) as SearchHit;
  const hits = [
    album("Bandcamp", "Mordechai", "Khruangbin"),
    album("Bandcamp", "Khruangbin covers", "Somebody"),
    album("Spotify", "Ali", "Khruangbin"),
    album("Spotify", "Kind of Blue", "Miles Davis"),
  ];
  const search = { query: "khruangbin", scope: everything };
  const titles = (shown?: string[]) =>
    groupHits(summariesOf(...hits), search, [], shown)
      .groups.find(({ id }) => id === "albums")
      ?.hits.map(({ title }) => title);
  expect(titles()).toEqual(["Mordechai", "Ali", "Khruangbin covers"]);
  expect(titles(["Bandcamp:Khruangbin covers"])).toEqual(["Khruangbin covers", "Mordechai", "Ali"]);
  expect(groupHits(summariesOf(...hits), search).loose.map(({ title }) => title)).toEqual([
    "Kind of Blue",
  ]);
});

test("a mistyped word still finds the song, behind what was typed right", () => {
  const { match, close } = searchRelevance("texas sunn khruangbin");
  const song = { title: "Texas Sun", meta: "Khruangbin, Leon Bridges" };
  expect(close(song)).toBe(true);
  expect(match(song)).toBeGreaterThan(0);
  expect(match(song)).toBeLessThan(match({ title: "Texas Sunn", meta: "Khruangbin covers" }));
  // Short words are too alike to tell, and two mistakes are another word.
  expect(searchRelevance("nts").close({ title: "NTX" })).toBe(false);
  expect(searchRelevance("khruangbin").close({ title: "Khruangbin2" })).toBe(false);
  const found = (query: string, ...titles: string[]) =>
    groupHits(summariesOf(...titles.map((title) => hit("StreamingCommunity", title))), {
      query,
      scope: everything,
    }).groups.flatMap(({ hits }) => hits.map((each) => each.title));
  expect(found("blender", "Fender Bender", "Blender")).toEqual(["Blender"]);
  expect(found("kruangbin", "Khruangbin", "Kruangbin")).toEqual(["Kruangbin", "Khruangbin"]);
});

test("kinds show from the top down, and a slow source holds up only its own kind", () => {
  const of = (id: "songs" | "videos" | "mixes", ...titles: string[]) => ({
    id,
    hits: titles.map((title) => hit("Any", title)),
  });
  const ids = (...args: Parameters<typeof readyGroups>) => readyGroups(...args).map(({ id }) => id);
  const groups = [of("songs", "a"), of("videos"), of("mixes", "b")];
  // YouTube may still have videos, which stand over the mixes.
  expect(ids(groups, ["YouTube"], 700)).toEqual(["songs"]);
  expect(ids(groups, [], 0)).toEqual(["songs", "mixes"]);
  expect(ids(groups, ["YouTube"], 1500)).toEqual(["songs", "mixes"]);
  // The best match is still to come, and may be one of them.
  expect(ids(groups, [], 700, [], false)).toEqual([]);
  // What the house has shows as it is read, and nothing stands below it until all of it is.
  const house = [{ id: "house" as const, hits: [hit("Any", "d")] }, ...groups];
  expect(ids(house, ["Saved and played"], 0)).toEqual(["house"]);
  expect(ids(house, [], 0)).toEqual(["house", "songs", "mixes"]);
  // A film site that hangs holds up neither the mixes nor what is on top.
  const films = [of("songs", "a"), of("films"), of("mixes", "b")];
  expect(ids(films, ["StreamingCommunity"], 0)).toEqual(["songs"]);
  expect(ids(films, ["StreamingCommunity"], 700)).toEqual(["songs", "mixes"]);
  // Late, they come in below what already shows.
  const late = [of("songs", "a"), of("videos", "c"), of("mixes", "b")];
  expect(ids(late, [], 1500, ["songs", "mixes"])).toEqual(["songs", "mixes", "videos"]);
});

test("a station matches every word of the query in any order, accents folded", () => {
  const station = { id: "lyl", name: "Lyl Radio", url: "https://example.com/live" } as RadioStation;
  const show = { title: "DJ Alé", artist: "DJ Alé", categories: ["Baile Funk"] };
  expect(radioMatches(station, "dj ale", show)).toBe(true);
  expect(radioMatches(station, "ale lyl", show)).toBe(true);
  expect(radioMatches(station, "funk ALÉ", show)).toBe(true);
  expect(radioMatches(station, "dj spel", show)).toBe(false);
  expect(radioMatches(station, "dj ale")).toBe(false);
});

test("a hit by the searched artist or from the searched album counts as close", () => {
  const { close } = searchRelevance("devi tensione");
  expect(
    close({
      title: "Verme",
      creator: { title: "Devi Tensione", url: "https://open.spotify.com/artist/x" },
    }),
  ).toBe(true);
  expect(
    close({
      title: "Tendo #1",
      context: { title: "Devi Tensione Live", url: "https://example.com/a" },
    }),
  ).toBe(true);
  expect(close({ title: "Verme" })).toBe(false);
  // A submitted name is whole words: "dj ale" is not DJ Alex.
  expect(searchRelevance("dj ale").close({ title: "Voices In My Head w/ DJ Alex" })).toBe(false);
  expect(searchRelevance("dj ale", true).close({ title: "Dj Alexis" })).toBe(true);
  // A space finishes the word being typed.
  expect(searchRelevance("DJ alé ", true).close({ title: "Dj Alexis" })).toBe(false);
  // One shared word isn't enough: another artist with one of the words waits under the fold.
  expect(close({ title: "Aisha Devi", meta: "NTS" })).toBe(false);
  expect(
    close({
      title: "Alta Tensione",
      creator: { title: "Ultima Frontiera", url: "https://open.spotify.com/artist/y" },
    }),
  ).toBe(false);
});

test("the searched artist's own album is credited, and their name alone or someone else's playlist isn't", () => {
  const { credited } = searchRelevance("miles davis kind of blue");
  const miles = { title: "Miles Davis", url: "https://open.spotify.com/artist/m" };
  expect(credited({ title: "Kind Of Blue", creator: miles })).toBe(true);
  expect(credited({ title: "Kind of Blue", meta: "Miles Davis" })).toBe(true);
  expect(
    credited({
      title: "Miles Davis - Kind Of Blue",
      creator: { title: "aliocha", url: "https://open.spotify.com/user/a" },
    }),
  ).toBe(false);
  expect(searchRelevance("miles davis").credited({ title: "So What", creator: miles })).toBe(false);
  // An uploader named by one word of the query isn't the artist asked for.
  expect(
    searchRelevance("dj ale").credited({
      title: "Set De Afro Dj Ale Para Malandros Y Fresas",
      creator: { title: "Ale", url: "https://soundcloud.com/ale" },
    }),
  ).toBe(false);
  // The artist and the title can share a word.
  const band = { title: "The Band", url: "https://open.spotify.com/artist/b" };
  expect(
    searchRelevance("the band the weight").credited({ title: "The Weight", creator: band }),
  ).toBe(true);
});

test("a known host pasted without its scheme is its https link, and words never are", () => {
  for (const link of [
    "soundcloud.com/bubble_wrap/sets/imballata-on-radio-blackout",
    "www.nts.live/shows/minimal-effort",
    "lyl.live/shows/residents?styles=Baile%20Funk",
    "open.spotify.com/intl-it/artist/2enCZC6FjkZDdEW7rKBfw0",
    "twitch.tv/monstercat/clip/SassyObliquePandaChefFrank",
    "radioalhara.net",
  ])
    expect(linkOf(link)).toBe(`https://${link}`);
  expect(linkOf("https://example.com/a")).toBe("https://example.com/a");
  for (const words of ["devi tensione", "dj.ale", "example.com/a", "soundcloud"])
    expect(linkOf(words)).toBeUndefined();
});

test("an artist's name in another order still credits their release", () => {
  const { credited } = searchRelevance("Davis, Miles Kind of Blue");
  expect(credited({ title: "Kind Of Blue", meta: "Miles Davis" })).toBe(true);
  expect(credited({ title: "Kind of Blue (Side Two)", meta: "someone" })).toBe(false);
});

test("Enter in Search opens the results for what was typed, and does a pasted link's first verb", () => {
  for (const typed of ["nts", "dj ale ", "Cashmere Radio"])
    expect(typedRow(typed, true)).toBeUndefined();
  expect(typedRow("https://www.youtube.com/watch?v=dQw4w9WgXcQ", true)).toBe("link:play");
  expect(typedRow(" https://www.youtube.com/@couch ", true)).toBe("link:open");
  expect(typedRow("https://www.youtube.com/watch?v=dQw4w9WgXcQ", false)).toBeUndefined();
});

test("an artist search leads with the artist, not a radio archive's episode named after them", () => {
  const rank = topRank("nils frahm");
  const artist = {
    ...hit("Spotify", "Nils Frahm"),
    kind: "Music",
    meta: "",
    collection: "Channel",
  } as SearchHit;
  const episode = {
    ...hit("Radio archives", "Nils Frahm"),
    kind: "Radio",
    meta: "NTS, 17 Oct 2013",
  } as SearchHit;
  expect(rank(artist)).toBeGreaterThan(rank(episode));
  // Alone, the episode still leads.
  expect(rank(episode)).toBeGreaterThan(0);
  // An archive's show of that name keeps its place among equal titles.
  const show = { ...episode, collection: "Programme" } as SearchHit;
  expect(rank(show)).toBe(rank({ ...show, source: "Mixcloud" } as SearchHit));
});

test("a playlist somebody named like the search leads neither a radio episode nor a show of that name", () => {
  const rank = topRank("dj ale");
  const episode = hit("Radio archives", "DJ Alé");
  const show = { ...episode, collection: "List" } as SearchHit;
  const spotify = (kind: string) =>
    ({
      ...hit("Spotify", "dj ale"),
      collection: "List",
      url: `https://open.spotify.com/${kind}/2enCZC6FjkZDdEW7rKBfw0`,
    }) as SearchHit;
  for (const playlist of [
    spotify("playlist"),
    { ...hit("SoundCloud", "dj ale"), collection: "List" } as SearchHit,
  ]) {
    expect(rank(playlist)).toBeLessThan(rank(episode));
    expect(rank(playlist)).toBeLessThan(rank(show));
    // Alone, it still leads.
    expect(rank(playlist)).toBeGreaterThan(0);
  }
  // An artist's album of that name isn't a stranger's playlist.
  expect(rank(spotify("album"))).toBeGreaterThan(rank(episode));
});

test("the same hits lead with the same one whoever answered first, and the one shown stays on a tie", () => {
  const channel = {
    ...hit("Twitch", "Khruangbin"),
    kind: "Channels",
    collection: "Channel",
    live: false,
  } as SearchHit;
  const artist = {
    ...hit("Spotify", "Khruangbin"),
    kind: "Music",
    collection: "List",
    url: "https://open.spotify.com/artist/2mVVjNmdjXZZDvhgQWiakk",
  } as SearchHit;
  const album = {
    ...hit("Bandcamp", "Khruangbin"),
    kind: "Music",
    collection: "Album",
  } as SearchHit;
  const episode = {
    ...hit("Radio archives", "Khruangbin"),
    kind: "Music",
    live: false,
  } as SearchHit;
  const playlist = {
    ...hit("Spotify", "Khruangbin"),
    kind: "Music",
    collection: "List",
    url: "https://open.spotify.com/playlist/2enCZC6FjkZDdEW7rKBfw0",
  } as SearchHit;
  const live = { ...channel, live: true } as SearchHit;
  const leads = (...hits: SearchHit[]) => [
    leadingHit(hits, "khruangbin"),
    leadingHit(hits.toReversed(), "khruangbin"),
  ];
  const song = {
    ...hit("Spotify", "Friday Morning"),
    kind: "Music",
    meta: "Khruangbin · Spotify",
  } as SearchHit;
  expect(leads(channel, artist)).toEqual([artist, artist]);
  expect(leads(live, artist)).toEqual([artist, artist]);
  // Somebody is only called so, until their own source has what they made.
  expect(leads(artist, album)).toEqual([album, album]);
  expect(leads(artist, album, song, { ...song, id: "2" })).toEqual([artist, artist]);
  // A channel that isn't live gives way to anything of that name but a stranger's playlist.
  expect(leads(channel, episode)).toEqual([episode, episode]);
  expect(leads(channel, playlist)).toEqual([channel, channel]);
});

// What 14 sources really answered (31 December 2026): of each, what is called like the search or is by
// somebody called so, and the first two others that answer it.
type Answer = [
  title: string,
  url: string,
  kind?: "media" | "collection" | "channel",
  creator?: string | null,
  subtitle?: string | null,
  duration?: number | null,
  live?: boolean,
];
const recorded: Record<string, Record<string, Answer[]>> = answers;
const music = ["bandcamp", "soundcloud", "mixcloud", "spotify", "archives"];
function recordedHits(query: string, without: string[] = []) {
  const hits = Object.entries(recorded[query] ?? {})
    .filter(([id]) => !without.includes(id))
    .flatMap(([id, found]) =>
      found.map(([title, url, kind = "media", creator, subtitle, duration, live], index) => {
        const base = { id: `${id}:${index}`, title, url };
        if (id === "avoid" || id === "directory") {
          const source = id === "avoid" ? "avoid radio" : "Radio directory";
          return { ...base, source, meta: source, kind: "Radio", live: true };
        }
        const provider = id as ProviderId;
        const source = providerNames[provider];
        return {
          ...base,
          source,
          meta: [subtitle, source].filter(Boolean).join(" · "),
          kind: music.includes(id)
            ? "Music"
            : kind !== "media"
              ? "Channels"
              : live
                ? "Stream"
                : "Video",
          collection: collectionLabel({ provider, kind, url } as ProviderItem),
          creator: creator ? { title: creator, url } : undefined,
          duration,
          live,
        };
      }),
    ) as SearchHit[];
  return groupHits(summariesOf(...hits), { query, scope: everything }).groups.flatMap(
    (group) => group.hits,
  );
}
const leadOf = (query: string, without?: string[]) => {
  const lead = leadingHit(recordedHits(query, without), query);
  return lead && `${lead.title}, ${lead.source}`;
};

test("what leads is what people mean, on what the sources really answered", () => {
  expect(Object.fromEntries(Object.keys(recorded).map((query) => [query, leadOf(query)]))).toEqual({
    "1979": "1979, Bandcamp",
    radiohead: "Radiohead, Spotify",
    "paranoid android": "Paranoid Android, Bandcamp",
    "portishead glory box": "Glory Box, Spotify",
    heat: "Heat, 123MoviesFree",
    "the bear": "The Bear, StreamingCommunity",
    // No archive has a show of exactly that name: NTS's is "The NTS Breakfast Show".
    "the breakfast show": "The Breakfast Show, Bandcamp",
    "radio popolare": "Radio Popolare, Radio directory",
    // A house without a list of TV channels has no Rai 1 of its own.
    "rai 1": "RAI 1, Bandcamp",
    ambient: "AMBIENT, Spotify",
    // The setting of that name stands over it (useHouseThings).
    bluetooth: "BLUETOOTH, Spotify",
    "la vita è bella": "La vita è bella, StreamingCommunity",
    bjork: "Björk, Spotify",
    radiohed: "Radiohead, Spotify",
    sleep: "Sleep, StreamingCommunity",
    u: "U, Radio archives",
    interstellar: "Interstellar, StreamingCommunity",
    "nts 2": "NTS Radio | Channel 2, avoid radio",
    game: "GAME, Spotify",
    "soundcloud.com/lyl_radio": undefined,
    nts: "NTS Radio | Channel 1, avoid radio",
  });
  // Which of them made it.
  expect(leadingHit(recordedHits("paranoid android"), "paranoid android")?.creator?.title).toBe(
    "Radiohead",
  );
});

test("the slowest sources don't change what leads", () => {
  // But for one letter: an archive has a show called "U".
  for (const query of Object.keys(recorded).filter((query) => query !== "u"))
    expect([query, leadOf(query, ["youtube", "archives"])]).toEqual([query, leadOf(query)]);
});

test("the best match waits for artists and films, and then stays for the search", () => {
  const song = { ...hit("SoundCloud", "Radiohead"), kind: "Music", duration: 200 } as SearchHit;
  const artist = {
    ...hit("Spotify", "Radiohead"),
    kind: "Music",
    collection: "List",
    url: "https://open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb",
  } as SearchHit;
  const works = ["Creep", "Karma Police"].map(
    (title) =>
      ({ ...hit("Spotify", title), kind: "Music", meta: "Radiohead · Spotify" }) as SearchHit,
  );
  const all = [song, artist, ...works];
  const query = "radiohead";
  expect(bestMatch([song], { query, asking: ["Spotify"], elapsed: 700 })).toBeUndefined();
  expect(bestMatch(all, { query, asking: ["YouTube"], elapsed: 700 })).toBe(artist);
  // A source that hangs doesn't keep the place empty, and coming late it takes nothing away.
  expect(bestMatch([song], { query, asking: ["Spotify"], elapsed: 1500 })).toBeUndefined();
  expect(bestMatch([song], { query, asking: ["Spotify"], elapsed: 3000 })).toBe(song);
  const before = { best: song, isHeld: true };
  expect(bestMatch(all, { query, before, asking: [], elapsed: 1500 })).toBe(song);
  // While typing goes on it follows the text.
  expect(bestMatch(all, { query, before: { best: song }, asking: [], elapsed: 1500 })).toBe(artist);
});

const spotifyArtist = (title: string) =>
  ({
    ...hit("Spotify", title),
    kind: "Music",
    collection: "List",
    url: "https://open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb",
  }) as SearchHit;
const spotifySong = (title: string, by: string) =>
  ({
    ...hit("Spotify", title),
    kind: "Music",
    meta: `${by} · Spotify`,
    duration: 200,
  }) as SearchHit;
const film = (title: string) =>
  ({ ...hit("StreamingCommunity", title), kind: "Video" }) as SearchHit;

test("each rule of what leads holds against what the next ones would say", () => {
  // An artist and a title, before somebody's film of the whole text.
  const release = spotifySong("Glory Box", "Portishead");
  expect(leadingHit([film("Portishead Glory Box"), release], "portishead glory box")).toBe(release);
  // An artist of exactly that name, before a series.
  const band = spotifyArtist("Twin Peaks");
  const byThem = ["Making Breakfast", "Flavor"].map((title) => spotifySong(title, "Twin Peaks"));
  const series = film("Twin Peaks");
  expect(leadingHit([series, band, ...byThem], "twin peaks")).toBe(band);
  // One result by them can be a stranger's.
  expect(leadingHit([series, band, ...byThem.slice(1)], "twin peaks")).toBe(series);
  // A film of exactly that name, before an artist of nearly that name.
  const heart = [
    spotifyArtist("Heart"),
    ...["Alone", "Barracuda"].map((t) => spotifySong(t, "Heart")),
  ];
  expect(leadingHit([...heart, film("Heat")], "heat")?.title).toBe("Heat");
  expect(leadingHit(heart, "heat")?.title).toBe("Heart");
});

test("the best match waits for the house's own lists, and not for a film site that hangs", () => {
  const song = { ...hit("SoundCloud", "NTS 2"), kind: "Music", duration: 200 } as SearchHit;
  const query = "nts 2";
  for (const source of ["avoid radio", "Radio playlists", "Live TV"])
    expect(bestMatch([song], { query, asking: [source], elapsed: 700 })).toBeUndefined();
  const hangs = { asking: ["StreamingCommunity"], elapsed: 700 };
  const band = spotifyArtist("Twin Peaks");
  const byThem = ["Making Breakfast", "Flavor"].map((title) => spotifySong(title, "Twin Peaks"));
  expect(bestMatch([band, ...byThem], { query: "twin peaks", ...hangs })).toBe(band);
  expect(bestMatch([film("Heat")], { query: "heat", ...hangs })).toBeDefined();
  // A film would come before this one.
  expect(bestMatch([song], { query, ...hangs })).toBeUndefined();
});

test("what only the end of an address names is told apart", () => {
  const upload = (url: string) => ({ ...hit("YouTube", url), url });
  const show = (copy: string) => ({
    ...hit("Radio archives", "A show"),
    url: "https://www.nts.live/shows/a",
    copies: [copy],
  });
  const rows = (copy: string, url: string) => foldCopies([show(copy), upload(url)]).length;
  const list = (id: string) => `https://www.youtube.com/playlist?list=${id}`;
  expect(rows(list("PLa"), list("PLb"))).toBe(2);
  expect(rows(list("PLa"), `${list("PLa")}&si=shared`)).toBe(1);
  const styles = (name: string) => `https://lyl.live/shows/residents?styles=${name}`;
  expect(rows(styles("Ambient"), styles("Jazz"))).toBe(2);
  expect(rows(styles("Ambient"), `${styles("Ambient")}&utm_source=x`)).toBe(1);
  // A video is itself in any list.
  const video = "https://www.youtube.com/watch?v=aaaaaaaaaaa";
  expect(rows(video, `${video}&list=PLa&index=3`)).toBe(1);
});

test("what the house has comes first and once, and leads by its whole name", () => {
  const url = "https://soundcloud.com/khruangbin/texas-sun";
  const verb = (label: string) => ({ label, run: () => {} });
  const online = {
    ...hit("SoundCloud", "Texas Sun"),
    kind: "Music",
    url,
    duration: 252,
    actions: [verb("Play"), verb("Hide")],
  } as SearchHit;
  const own = { ...online, id: "played:1", held: true, actions: [verb("Continue")] } as SearchHit;
  const other = { ...own, id: "played:2", title: "Jazz", url: `${url}-2` } as SearchHit;
  const search = { query: "texas sun", scope: everything };
  const { groups, loose } = groupHits(summariesOf(online), search, [own, other]);
  const shown = groups.flatMap(({ id, hits }) => hits.map((each) => [id, each.id]));
  expect(shown).toEqual([["house", "played:1"]]);
  expect(loose).toEqual([]);
  // It keeps its own verbs, and gains what only the source gives.
  expect(groups[1]?.hits[0]?.actions.map(({ label }) => label)).toEqual(["Continue", "Hide"]);
  // Nothing here answers, so the house shows none of it, even where nobody else does.
  expect(
    groupHits({}, { query: "blender", scope: everything }, [own], [], true).groups.flatMap(
      ({ hits }) => hits,
    ),
  ).toEqual([]);
  expect(leadingHit([online, own], "texas sun")).toBe(own);
  // A chosen kind takes it in among the rest.
  const ofKind = groupHits({}, { query: "texas sun", scope: { source: "All", kind: "songs" } }, [
    own,
  ]);
  expect(ofKind.groups.find(({ id }) => id === "songs")?.hits).toHaveLength(1);
});

const playable = (id: string, title: string, url: string, more: Partial<SearchHit> = {}) =>
  ({
    ...hit("StreamingCommunity", title),
    id,
    url,
    kind: "Video",
    actions: [{ label: "Play", run: () => {} }],
    ...more,
  }) as SearchHit;
const shownIds = (found: ReturnType<typeof groupHits>) =>
  found.groups.flatMap(({ id, hits }) => hits.map((each) => `${id} ${each.id}`));

test("each played episode is its own, and a played film or a saved station stands once", () => {
  const site = "https://streamingcommunityz.tours/it";
  const episodes = [1, 2].map((number) =>
    playable(`played:${number}`, "The Bear", `${site}/watch/5669?e=90${number}`, { held: true }),
  );
  const film = playable("played:film", "The Bear", `${site}/watch/112`, { held: true });
  const online = playable("sc:112", "The Bear", `${site}/titles/112-the-bear`);
  const radio = { id: "nts-1", title: "NTS", url: "https://example.com/live" };
  const station = playable("station:1", "The Bear FM", "", {
    held: true,
    kind: "Radio",
    radio,
    source: "Radio",
  });
  const same = playable("avoid:1", "The Bear FM", "", {
    kind: "Radio",
    radio,
    source: "avoid radio",
  });
  const found = groupHits(summariesOf(online, same), { query: "the bear", scope: everything }, [
    ...episodes,
    film,
    station,
  ]);
  expect(shownIds(found).toSorted()).toEqual([
    "house played:1",
    "house played:2",
    "house played:film",
    "house station:1",
  ]);
});

test("a song Couch identified isn't a result of its own search, and never leads one", () => {
  const identified = {
    ...hit("", "Texas Sun"),
    id: "identified:1",
    kind: "Music",
    held: true,
    identified: true,
    creator: { title: "Khruangbin", url: "" },
  } as SearchHit;
  const song = { ...hit("SoundCloud", "Texas Sun"), kind: "Music", duration: 252 } as SearchHit;
  const search = (query: string) =>
    groupHits(summariesOf(song), { query, scope: everything }, [identified]);
  expect(shownIds(search("texas sun"))).toContain("house identified:1");
  expect(shownIds(search("khruangbin texas sun"))).not.toContain("house identified:1");
  expect(leadingHit([identified, song], "texas sun")).toBe(song);
});

test("what the house played leads by its name, before a film and an artist of that name", () => {
  const own = playable("played:1", "Heat", "https://soundcloud.com/somebody/heat", {
    held: true,
    source: "SoundCloud",
    kind: "Music",
  });
  const film = playable("sc:1", "Heat", "https://streamingcommunityz.tours/it/titles/7-heat");
  expect(leadingHit([film, own], "heat")).toBe(own);
  const station = playable("station:1", "NTS Radio | Channel 2", "", {
    held: true,
    source: "Radio",
    kind: "Radio",
    live: true,
  });
  const song = { ...hit("Spotify", "NTS 2"), kind: "Music", duration: 200 } as SearchHit;
  expect(leadingHit([song, station], "nts 2")).toBe(station);
  expect(bestMatch([own], { query: "heat", asking: ["Spotify"], elapsed: 0 })).toBe(own);
});

test("a series leads before an episode left halfway, whoever answered first", () => {
  const site = "https://streamingcommunityz.tours/it";
  const episode = playable("played:1", "Harbour", `${site}/watch/7?e=70`, {
    held: true,
    isEpisode: true,
  });
  const series = playable("sc:7", "Harbour", `${site}/titles/7-harbour`, { collection: "List" });
  const query = "harbour";
  const source = "StreamingCommunity";
  // The house answers first, or the site does: neither decides before the other.
  expect(bestMatch([episode], { query, asking: [source], elapsed: 0 })).toBeUndefined();
  expect(bestMatch([series], { query, asking: [houseSource], elapsed: 700 })).toBeUndefined();
  for (const hits of [
    [episode, series],
    [series, episode],
  ])
    expect(bestMatch(hits, { query, asking: [], elapsed: 300 })).toBe(series);
  // Saved it is the house's own, and leads at once.
  const saved = { ...series, id: "saved:7", held: true };
  expect(bestMatch([episode, saved], { query, asking: [source], elapsed: 0 })).toBe(saved);
});

test("the house's own lists decide together what leads, not the first of them to be read", () => {
  const station = playable("station:1", "Harbour", "", {
    held: true,
    source: "Radio",
    kind: "Radio",
  });
  const song = playable("played:2", "Harbour", "https://soundcloud.com/somebody/harbour", {
    held: true,
    source: "SoundCloud",
    kind: "Music",
  });
  const query = "harbour";
  expect(bestMatch([station], { query, asking: [houseSource], elapsed: 0 })).toBeUndefined();
  const lead = bestMatch([song, station], { query, asking: ["Spotify"], elapsed: 0 });
  expect(lead).toBeDefined();
  expect(bestMatch([station, song], { query, asking: ["Spotify"], elapsed: 0 })).toBe(lead);
  // What shows stays, under somebody's pointer or not.
  const before = { best: lead, isHeld: true };
  expect(bestMatch([station, song], { query, before, asking: [], elapsed: 900 })).toBe(lead);
});

/** What a search shows at its first draw, from what the house and its sources have said by then. */
function firstDraw(options: Partial<Parameters<typeof useSearchGroups>[0]>) {
  let drawn: ReturnType<typeof useSearchGroups> | undefined;
  function Search() {
    drawn = useSearchGroups({
      summaries: {},
      house: [],
      query: "harbour",
      asked: "harbour",
      scope: everything,
      asking: [],
      ...options,
    });
    return null;
  }
  renderToStaticMarkup(createElement(Search));
  return {
    best: drawn?.best?.id,
    below: drawn?.groups.flatMap(({ hits }) => hits.map(({ id }) => id)),
  };
}
const harbour = (id: string, more: Partial<SearchHit> = {}) =>
  playable(id, "Harbour", `https://streamingcommunityz.tours/it/watch/${id.length}`, more);

test("what the house has of that name leads at every letter, while the history is read again", () => {
  const house = [harbour("saved", { held: true })];
  const asking = [houseSource, "StreamingCommunity"];
  expect(firstDraw({ house, asking, typing: true })).toEqual({ best: "saved", below: [] });
  // On the page it waits for the rest of the house, and isn't a row that would go up from under a finger.
  expect(firstDraw({ house, asking })).toEqual({ best: undefined, below: [] });
  expect(firstDraw({ house, asking: asking.slice(1) })).toEqual({ best: "saved", below: [] });
});

test("an episode left halfway never leads, whoever answered first", () => {
  const house = [harbour("episode", { held: true, isEpisode: true })];
  const other = { ...hit("YouTube", "Harbour at night"), kind: "Video" } as SearchHit;
  expect(firstDraw({ house })).toEqual({ best: undefined, below: ["episode"] });
  expect(firstDraw({ house, summaries: summariesOf(other) })).toEqual({
    best: other.id,
    below: ["episode"],
  });
  // The house first: then it stands below already.
  const before = { ids: ["episode"], groups: [] };
  const query = "harbour";
  expect(whoMayLead([...house, other], { query, before }).candidates).toEqual([other]);
});

test("what leads still does once somebody saves it", () => {
  const query = "harbour";
  const online = { ...harbour("sc:7"), title: "Harbour Lights" };
  const saved = { ...online, id: "saved:7", held: true };
  const other = { ...hit("YouTube", "Harbour Lights live"), kind: "Video" } as SearchHit;
  const before = { ids: [], best: online, isHeld: true };
  const { candidates } = whoMayLead([saved, other], { query, before });
  expect(bestMatch(candidates, { query, before, asking: [], elapsed: 900 })).toBe(saved);
});

test("hiding a film reaches it at the address it was played from, and a word everything", () => {
  const site = "https://streamingcommunityz.tours/it";
  const rule = (kind: "item" | "word", value: string) => [
    { id: "1", kind, value, label: "", createdAt: 0 },
  ];
  const played = {
    provider: "streamingcommunity",
    url: `${site}/watch/112`,
    title: "Interstellar",
  };
  const hidden = `streamingcommunity:${site}/titles/112-interstellar`;
  expect(matchesHidden(rule("item", hidden), played)).toBe(true);
  expect(matchesHidden(rule("item", hidden), { ...played, url: `${site}/watch/113` })).toBe(false);
  expect(matchesHidden(rule("word", "stellar"), played)).toBe(true);
});

test("a saved playlist takes only itself out of the others, and only its own verbs", () => {
  const list = (id: string, more: Partial<SearchHit> = {}) =>
    playable(id, "Jazz", `https://www.youtube.com/playlist?list=${id}`, {
      source: "YouTube",
      kind: "Channels",
      collection: "List",
      actions: [{ label: `Hide ${id}`, run: () => {} }],
      ...more,
    });
  const saved = { ...list("PLa", { held: true, actions: [] }), id: "kept:PLa" };
  const found = groupHits(
    summariesOf(list("PLa"), list("PLb"), list("PLc")),
    { query: "jazz", scope: everything },
    [saved],
  );
  expect(shownIds(found)).toEqual(["house kept:PLa", "videos PLb", "videos PLc"]);
  expect(found.groups[1]?.hits[0]?.actions.map(({ label }) => label)).toEqual(["Hide PLa"]);
});

test("a saved station leads at once by the words of its name, before it could show below", () => {
  const station = playable("station:1", "NTS Radio | Channel 2", "", {
    held: true,
    source: "Radio",
    kind: "Radio",
    live: true,
  });
  const song = spotifySong("NTS 2", "A stranger");
  const waiting = { query: "nts 2", asking: ["Spotify", "avoid radio"], elapsed: 0 };
  expect(bestMatch([station], waiting)).toBe(station);
  expect(bestMatch([song, station], waiting)).toBe(station);
});

test("a TV channel of the house leads by the words of its name", () => {
  const channel = {
    ...hit("Live TV", "Rai 1 HD (1080p)"),
    kind: "Stream",
    live: true,
  } as SearchHit;
  expect(leadingHit([...recordedHits("rai 1"), channel], "rai 1")).toBe(channel);
});

test("only a setting's or a device's own name leads, not a word people look for it with", () => {
  expect(isCalled("text size", ["Text size"])).toBe(true);
  expect(isCalled("sleep", ["Keep the screen awake while playing"])).toBe(false);
  expect(isCalled("screan", ["Screen"])).toBe(false);
  expect(isCalled("kitchen", ["Kitchen speaker", "Kitchen "])).toBe(true);
});
