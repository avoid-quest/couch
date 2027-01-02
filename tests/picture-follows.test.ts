import { expect, test } from "bun:test";

import {
  heardOrSeen,
  pictureFollows,
} from "../src/client/sections/shell/picture-follows";
import type {
  MediaTrack,
  PlaybackSummary,
  PlayerState,
} from "../src/shared/protocol";
import { standIn } from "./values.fixture";

const track = (kind: "audio" | "video") =>
  standIn<MediaTrack>({ kind, selected: true });
type Plays = Pick<PlayerState, "status" | "tracks">;
const song: Plays = { status: "playing", tracks: [track("audio")] };
const film: Plays = {
  status: "playing",
  tracks: [track("audio"), track("video")],
};
const loading: Plays = { status: "loading", tracks: [] };
const playback = standIn<PlaybackSummary>({});

const byHand = (player: Plays) => ({ ...player, isByHand: true });
function opened(isTv: boolean, players: (Plays & { isByHand?: boolean })[]) {
  let wasHeard = false;
  return players.filter(({ isByHand = false, ...player }) => {
    const now = heardOrSeen(player, playback, true);
    const next = pictureFollows(wasHeard, now, { isTv, isByHand });
    wasHeard = next.wasHeard;
    return next.opens;
  }).length;
}

test("a picture that follows a song opens the player by itself on a TV, and only there", () => {
  expect(opened(true, [song, loading, film, film])).toBe(1);
  expect(opened(true, [song, film, song, film])).toBe(2);
  expect(opened(false, [song, loading, film])).toBe(0);
});

test("a film somebody left for Home stays left, also as the next one comes", () => {
  expect(opened(true, [film, loading, film])).toBe(0);
});

test("a film started by hand after a song doesn't pull back who left it, nor does what follows it", () => {
  expect(opened(true, [song, byHand(loading), byHand(film)])).toBe(0);
  expect(opened(true, [song, byHand(loading), loading, film])).toBe(0);
  expect(opened(true, [byHand(loading), byHand(song), loading, film])).toBe(1);
});

test("a device that only plays the sound opens nothing", () => {
  expect(heardOrSeen(film, playback, false)).toBeUndefined();
  expect(heardOrSeen(film, { ...playback, audioOnly: true }, true)).toBe(
    "heard"
  );
});
