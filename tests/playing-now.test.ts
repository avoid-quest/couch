import { expect, test } from "bun:test";
import type { ClientSessionState } from "../src/client/session/session";
import { placeName, playPlace } from "../src/client/session/play-ways";
import { placeOf, playingElsewhere } from "../src/client/session/playing-now";
import type { LiveSource } from "../src/shared/live-input";
import type { Output, PlaybackSummary } from "../src/shared/protocol";

const output = (deviceId: string, picture = false): Output => ({ deviceId, picture, sound: true });
const plays = (id: string, extra: Partial<PlaybackSummary> = {}): PlaybackSummary => ({
  id,
  title: id,
  running: true,
  status: "playing",
  outputs: [output("tv", true)],
  mode: "direct",
  plays: "media",
  ...extra,
});
const share = (id: string, extra: Partial<LiveSource> = {}): LiveSource => ({
  id,
  deviceId: "laptop",
  name: "Laptop · Screen",
  kind: "screen",
  audio: true,
  video: true,
  ...extra,
});
const found = (playbacks: PlaybackSummary[], liveSources: LiveSource[] = []) => {
  const state = { playback: "mine", playbacks, liveSources } as unknown as ClientSessionState;
  const { playbacks: others, shares } = playingElsewhere(state, "here");
  return [...others.map(({ playback }) => playback.id), ...shares.map((source) => source.id)];
};

test("Playing now leaves out what the bar shows, what is private and what no longer runs", () => {
  expect(
    found([
      plays("mine"),
      plays("film"),
      plays("secret", { private: true, title: undefined }),
      plays("waiting", { running: undefined, status: "paused" }),
    ]),
  ).toEqual(["film"]);
  // What this window looks at lost its last device: what plays stays in reach.
  expect(found([plays("mine", { running: undefined, outputs: [] }), plays("film")])).toEqual([
    "film",
  ]);
});

test("a share stands once: by its Playback while it plays, else by itself, also while nobody watches", () => {
  const screen = [share("screen")];
  expect(found([], screen)).toEqual(["screen"]);
  expect(found([plays("tv", { liveSourceId: "screen" })], screen)).toEqual(["tv"]);
  expect(found([plays("mine", { liveSourceId: "screen" })], screen)).toEqual([]);
  // Its Playback waits for a device: it can be played here.
  expect(found([plays("tv", { liveSourceId: "screen", running: undefined })], screen)).toEqual([
    "screen",
  ]);
});

test("a Live is there to join whoever else listens, and to come back to once this device does", () => {
  const gig = [share("gig", { intent: "live", kind: "microphone", video: false })];
  const live = (deviceId: string) =>
    plays("audience", { mode: "live", liveSourceId: "gig", outputs: [output(deviceId)] });
  expect(found([live("tv")], gig)).toEqual(["gig"]);
  expect(found([live("here")], gig)).toEqual(["audience"]);
  // The computer's own sound would only echo there, but an audio input can be heard on it too.
  const own = (kind: LiveSource["kind"]) => [
    share("gig", { intent: "live", deviceId: "here", kind }),
  ];
  expect(found([], own("system-audio"))).toEqual([]);
  expect(found([], own("microphone"))).toEqual(["gig"]);
});

test("a group has one name, in the bar as on Play: this device's, else where Play goes, else the picture's", () => {
  const plays = (outputs: Output[], playsOn = "here", off: string[] = []) => {
    const state = {
      devices: ["kitchen", "tv", "here"].map((id) => ({
        id,
        name: `The ${id}`,
        online: !off.includes(id),
      })),
      playsOn: { deviceId: playsOn },
      playbacks: [{ id: "film", mode: "relaxed", status: "playing", outputs }],
    } as unknown as ClientSessionState;
    const name = (ids: string[]) => placeName(state, ids, "here", "this phone");
    return { bar: name(placeOf(state, { outputs }, "here")), play: name(playPlace(state, "here")) };
  };
  const group = [output("kitchen"), output("tv", true)];
  expect(plays(group).bar).toBe("The tv + 1");
  expect(plays(group, "kitchen")).toEqual({ bar: "The kitchen + 1", play: "The kitchen + 1" });
  expect(plays([...group, output("here")], "tv")).toEqual({
    bar: "this phone + 2",
    play: "this phone + 2",
  });
  // One that's off keeps its place there, but nothing plays on it.
  expect(plays(group, "tv", ["kitchen"])).toEqual({ bar: "The tv", play: "The tv" });
  expect(plays(group, "here", ["kitchen", "tv"]).bar).toBe("The tv + 1");
});
