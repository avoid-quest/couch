import { expect, test } from "bun:test";

import { heardIn } from "../src/client/sections/now/player-presentation";
import type { HeardIn, IdentifiedSong } from "../src/shared/identified-song";

const noon = new Date(2026, 11, 30, 12).getTime(),
  day = 24 * 60 * 60 * 1000;
const song = (
  title: string,
  heardIn: HeardIn,
  sampledAt = noon
): IdentifiedSong => ({
  id: title,
  track: { title, provider: "shazam" },
  sampledAt,
  heardIn,
  requestedBy: { deviceId: "phone", name: "Phone" },
});
const titles = (songs: IdentifiedSong[]) =>
  songs.map(({ track }) => track?.title);

test("a station that tells no show has only the songs of today", () => {
  const songs = [
    song("today", { title: "Lyl Radio" }),
    song("last week", { title: "Lyl Radio" }, noon - 7 * day),
    song(
      "yesterday, a day's length ago",
      { title: "Lyl Radio" },
      noon - 13 * 60 * 60 * 1000
    ),
    song("another station", { title: "NTS 1" }),
  ];
  const station = { radio: true, title: "Lyl Radio" };
  expect(titles(heardIn(songs, station, noon))).toEqual(["today"]);
});

test("a station's show has its own songs, also those of its last time", () => {
  const show = { title: "Lyl Radio", programme: "Dubwise Vinyl" };
  const songs = [
    song("in it", show),
    song("its last time", show, noon - 7 * day),
    song("before it", { title: "Lyl Radio", programme: "Body State" }),
    song("without a show", { title: "Lyl Radio" }),
  ];
  const station = { radio: true, title: "Lyl Radio", show: "Dubwise Vinyl" };
  expect(titles(heardIn(songs, station, noon))).toEqual([
    "in it",
    "its last time",
  ]);
});

test("the songs of a mix stand at their places in it, and one without a place in history has none", () => {
  const mix = (position: number) => ({
    title: "Four Tet",
    mediaId: "mix",
    position,
  });
  const songs = [
    song("second", mix(600)),
    song("first", mix(20)),
    song("no id", { title: "?" }),
  ];
  expect(titles(heardIn(songs, { radio: false, mediaId: "mix" }))).toEqual([
    "first",
    "second",
  ]);
  expect(heardIn(songs, { radio: false })).toEqual([]);
});
