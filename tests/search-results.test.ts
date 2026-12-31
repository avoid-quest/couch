import { expect, test } from "bun:test";
import { answering, foldCopies, linkOf, searchRelevance, typedRow } from "../src/client/search";
import { completeScope } from "../src/client/search-palette";
import type { SearchHit } from "../src/client/sections/find/SearchOnlineResults";
import { leadingHit, scopedHits, topRank } from "../src/client/sections/find/search-hits";
import { radioMatches, type RadioStation } from "../src/shared/radio";
import { searchWords } from "@avoid.quest/sources";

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
  expect(searchWords("Ghettology #3 – DJ ALÉ")).toEqual(["ghettology", "3", "dj", "ale"]);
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
  const upload = { ...hit("YouTube", "dj ale"), url: "https://youtu.be/x", duration: 3630 };
  const other = { ...hit("YouTube", "DJ Alé"), url: "https://youtu.be/y", duration: 1800 };
  const folded = foldCopies([episode, mixcloud, soundcloud, upload, other]);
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
  // The same title and length by someone else is another recording.
  const intro = (source: string, by: string, duration: number) => ({
    ...hit(source, "Intro"),
    meta: `${by} · ${source}`,
    duration,
  });
  expect(
    foldCopies([intro("SoundCloud", "Arsider", 45), intro("Bandcamp", "Sensato", 60)]),
  ).toHaveLength(2);
  expect(
    foldCopies([intro("SoundCloud", "Arsider", 45), intro("YouTube", "Arsider - Topic", 60)]),
  ).toHaveLength(1);
  // An uncredited one between two artists' recordings joins neither.
  expect(
    foldCopies([
      intro("SoundCloud", "Arsider", 45),
      intro("Bandcamp", "Sensato", 60),
      { ...hit("YouTube", "Intro"), duration: 50 },
    ]).map((each) => each.source),
  ).toEqual(["SoundCloud", "Bandcamp", "YouTube"]);
});

test("a copy out of the chosen kind never folds away the one in it", () => {
  const video = { ...hit("YouTube", "Night Drive"), kind: "Video", duration: 240 };
  const track = { ...hit("SoundCloud", "Night Drive"), kind: "Music", duration: 245 };
  const summaries = {
    YouTube: { count: 1, hits: [video], loading: false, error: false },
    SoundCloud: { count: 1, hits: [track], loading: false, error: false },
  };
  const order = ["YouTube", "SoundCloud"];
  expect(scopedHits(order, summaries, "All").map((each) => each.source)).toEqual(["YouTube"]);
  expect(scopedHits(order, summaries, "All", "music").map((each) => each.source)).toEqual([
    "SoundCloud",
  ]);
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
  const rank = topRank("khruangbin");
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
    leadingHit(hits, rank),
    leadingHit(hits.toReversed(), rank),
  ];
  expect(leads(channel, artist)).toEqual([artist, artist]);
  expect(leads(live, artist)).toEqual([artist, artist]);
  expect(leads(artist, album)).toEqual([album, album]);
  // A channel that isn't live gives way to anything of that name but a stranger's playlist.
  expect(leads(channel, episode)).toEqual([episode, episode]);
  expect(leads(channel, playlist)).toEqual([channel, channel]);
  // What shows gives way only to a stronger match.
  expect(leadingHit([album, artist], rank, artist)).toBe(artist);
  expect(leadingHit([channel, artist], rank, channel)).toBe(artist);
});
