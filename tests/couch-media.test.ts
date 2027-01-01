import { expect, test } from "bun:test";
import type { Action } from "../src/shared/protocol";
import { CouchMedia, onlyVolume, type CouchMediaSource } from "../src/client/session/couch-media";

// CouchMedia is what Video.js's controls drive on every device. These lock that every action reaches Core as the
// command Couch's controls always sent, and that the timeline holds a seek until Core's position reaches it.
const source = (patch: Partial<CouchMediaSource> = {}): CouchMediaSource => ({
  playbackId: "playback",
  entryId: "entry",
  status: "playing",
  buffering: false,
  failed: false,
  clock: { playbackId: "playback", position: 30, duration: 100, at: Date.now(), rate: 0 },
  length: 100,
  seekable: true,
  endless: false,
  speed: 1,
  volume: 50,
  muted: false,
  tracks: [],
  loaded: null,
  local: null,
  ...patch,
});

function harness(initial = source()) {
  const sent: Action[] = [];
  const replies: ((accepted: boolean) => void)[] = [];
  const run = (action: Action) => {
    sent.push(action);
    return new Promise<boolean>((resolve) => replies.push(resolve));
  };
  let current = initial;
  const media = new CouchMedia(current, run);
  const at = (position: number, patch: Partial<CouchMediaSource> = {}) => {
    current = {
      ...current,
      ...patch,
      clock: { ...current.clock, position, at: Date.now() },
    };
    media.sync(current, run);
  };
  const reply = async (index: number, accepted = true) => {
    replies[index]!(accepted);
    await Bun.sleep(0);
  };
  const seeks = () => sent.flatMap((action) => (action.type === "seek" ? [action.position] : []));
  return { media, sent, at, reply, seeks };
}

test("Play and Pause send Core's pause command, also while a started item buffers", () => {
  for (const [status, buffering] of [
    ["playing", false],
    ["loading", true],
    ["paused", false],
  ] as const) {
    const { media, sent } = harness(source({ status, buffering }));
    // What Video.js's Play button does on a press.
    if (media.paused) void media.play();
    else media.pause();
    expect(sent).toEqual([{ type: "pause", playbackId: "playback", paused: status !== "paused" }]);
  }
});

test("Play replays an ended item from the start and retries a failed one", () => {
  const ended = harness(source({ status: "ended" }));
  void ended.media.play();
  expect(ended.sent).toEqual([{ type: "play", entryId: "entry", fromStart: true }]);
  const failed = harness(source({ status: "error", failed: true }));
  void failed.media.play();
  expect(failed.sent).toEqual([{ type: "play", entryId: "entry", fromStart: false }]);
});

test("repeated seeks add up from the last target until Core's position reaches it", async () => {
  const { media, at, reply, seeks } = harness();
  media.currentTime = media.currentTime + 10;
  await reply(0);
  at(30);
  expect(media.currentTime).toBe(40);
  media.currentTime = media.currentTime + 10;
  expect(seeks()).toEqual([40, 50]);
  at(40);
  expect(media.currentTime).toBe(50);
  await reply(1);
  at(50.5);
  expect(media.seeking).toBe(false);
  expect(media.currentTime).toBe(50.5);
  media.currentTime = 60;
  await reply(2, false);
  expect(media.currentTime).toBe(50.5);
});

test("a drag shows its target and sends one seek on release", async () => {
  const { media, seeks } = harness();
  media.scrub(true);
  for (const time of [35, 50, 72]) media.currentTime = time;
  expect(seeks()).toEqual([]);
  expect(media.currentTime).toBe(72);
  media.scrub(false);
  await Bun.sleep(5);
  expect(seeks()).toEqual([72]);
});

test("choosing subtitles sends one track command to Core; Off sends none selected", async () => {
  const { media, sent } = harness(
    source({
      tracks: [
        { id: "a", index: 0, kind: "subtitle", label: "English", language: "en", selected: true },
        { id: "b", index: 1, kind: "subtitle", label: "", language: "it", selected: false },
      ],
    }),
  );
  const [english, italian] = [...media.textTracks];
  expect(italian!.label).toBe("it");
  // Video.js shows one track and turns the others off in turn.
  italian!.mode = "showing";
  english!.mode = "disabled";
  await Bun.sleep(0);
  expect(sent).toEqual([{ type: "track", playbackId: "playback", kind: "subtitle", index: 1 }]);
  italian!.mode = "disabled";
  await Bun.sleep(0);
  expect(sent.at(-1)).toEqual({
    type: "track",
    playbackId: "playback",
    kind: "subtitle",
    index: -1,
  });
});

test("speed goes to Core, and an endless stream has no timeline to seek", () => {
  const { media, sent } = harness();
  media.playbackRate = 1.5;
  expect(sent).toEqual([{ type: "speed", playbackId: "playback", speed: 1.5 }]);
  const radio = harness(source({ endless: true, seekable: false, length: null }));
  expect(radio.media.duration).toBe(Infinity);
  expect(radio.media.seekable.length).toBe(0);
  expect(radio.media.streamType).toBe("live");
});

test("switching between two playing Playbacks tells Video.js the new one plays, so its time keeps moving", () => {
  const { media, at } = harness();
  const events: string[] = [];
  for (const type of ["emptied", "play", "playing", "pause"])
    media.addEventListener(type, () => events.push(type));
  // Video.js stops reading the time on emptied and starts again only on play or playing.
  at(5, { playbackId: "other", entryId: "other" });
  expect(events).toEqual(["emptied", "play", "playing"]);
});

test("a radio that drops while buffering waits for Try again, which Video.js's button sends as Play", () => {
  const radio = {
    endless: true,
    seekable: false,
    length: null,
    status: "loading",
    buffering: true,
  } as const;
  const { media, at, sent } = harness(source(radio));
  expect(media.paused).toBe(false);
  const events: string[] = [];
  media.addEventListener("pause", () => events.push("pause"));
  at(30, { failed: true });
  expect(events).toEqual(["pause"]);
  // What Video.js's Play button does on a press.
  if (media.paused) void media.play();
  else media.pause();
  expect(sent).toEqual([{ type: "play", entryId: "entry", fromStart: false }]);
});

test("the volume goes to Core as steps while a finger turns it, then once to count", async () => {
  const { media, sent, reply } = harness(source({ muted: true }));
  media.turnVolume("press");
  media.turnVolume("move");
  media.volume = 0.6;
  await reply(0);
  media.turnVolume("end");
  media.volume = 0.62;
  await Bun.sleep(5);
  expect(sent).toEqual([
    { type: "volume", volume: 60, moving: true },
    { type: "mute", muted: false },
    { type: "volume", volume: 62 },
  ]);
});

test("one device's volume and Mute name that device, and a level of 0 isn't heard again", async () => {
  const sent: Action[] = [];
  const media = new CouchMedia(onlyVolume("tv", 40, true), async (action) => !!sent.push(action));
  media.volume = 0;
  await Bun.sleep(5);
  media.volume = 0.32;
  await Bun.sleep(5);
  media.muted = true;
  expect(sent).toEqual([
    { type: "volume", deviceId: "tv", volume: 0 },
    { type: "volume", deviceId: "tv", volume: 32 },
    { type: "mute", deviceId: "tv", muted: false },
    { type: "mute", deviceId: "tv", muted: true },
  ]);
  expect(media.paused).toBe(true);
});

test("a sound track goes to Core once, and whoever asked hears its answer", async () => {
  const track = (index: number, selected: boolean) =>
    ({ id: `a${index}`, index, kind: "audio", label: "", language: "en", selected }) as const;
  const { media, sent, reply } = harness(source({ tracks: [track(0, true), track(1, false)] }));
  const choose = (index: number) =>
    media.answerTo(() => {
      for (const [at, sound] of [...media.audioTracks].entries()) sound.enabled = at === index;
    });
  const answer = choose(1);
  await Bun.sleep(5);
  expect(sent).toEqual([{ type: "track", playbackId: "playback", kind: "audio", index: 1 }]);
  await reply(0, false);
  expect(await answer).toBe(false);
  expect(await choose(0)).toBe(true);
  expect(sent).toHaveLength(1);
});
