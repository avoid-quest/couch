import { expect, test } from "bun:test";
import { forItsScreen, qualityOn, screenFor, usualQuality } from "../src/client/video-quality";
import type { Output, PlaybackSummary } from "../src/shared/protocol";

const device = { online: true, volume: 80, muted: false, sharing: { audio: true, video: true } };
const devices = [
  { ...device, id: "phone", name: "Phone" },
  { ...device, id: "tv", name: "TV", tv: true, quality: "best" as const },
  { ...device, id: "laptop", name: "Laptop" },
  { ...device, id: "host", name: "Couch", host: true as const },
];
const picture = (deviceId: string): Output => ({ deviceId, picture: true, sound: true });
const sound = (deviceId: string): Output => ({ deviceId, picture: false, sound: true });
const playing = (outputs: Output[], more: Partial<PlaybackSummary> = {}): PlaybackSummary => ({
  id: "film",
  status: "playing",
  mode: "direct",
  plays: "media",
  outputs,
  ...more,
});
// A phone that saves its data.
const phone = { usual: "480p" as const, own: "480p" as const };
const film = {
  type: "enqueueWeb" as const,
  entryId: "1",
  url: "https://example.com/film",
  quality: "480p" as const,
};
const asked = (
  action: Parameters<typeof forItsScreen>[0],
  state: Parameters<typeof screenFor>[0],
) => forItsScreen(action, phone, state, "phone");

test("each device tells the quality of its screen, and one that doesn't gets 1080p", () => {
  expect(qualityOn(devices, "phone", "phone", "480p")).toBe("480p");
  expect(qualityOn(devices, "tv", "phone", "480p")).toBe("best");
  expect(qualityOn(devices, "laptop", "phone", "best")).toBe("auto");
});

test("what a phone queues for the film on the TV is for the TV", () => {
  const outputs = [picture("tv")];
  const state = { devices, outputs, playbacks: [playing(outputs)], playsOn: { deviceId: "phone" } };
  expect(asked(film, state)).toEqual({ ...film, quality: "best" });
  expect(asked({ ...film, placement: "next" }, state)).toMatchObject({ quality: "best" });
  // Play starts on the phone itself.
  expect(asked({ ...film, playNow: true }, state)).toMatchObject({ quality: "480p" });
});

test("what a phone plays from the player it looks at is for the screen that shows it", () => {
  const outputs = [picture("tv")];
  const state = { devices, outputs, playbacks: [playing(outputs)], playsOn: { deviceId: "phone" } };
  const pressed = {
    type: "enqueueProvider" as const,
    provider: "youtube" as const,
    url: "https://www.youtube.com/watch?v=jNQXAC9IVRw",
    shape: "atom" as const,
    quality: "480p" as const,
    playNow: true,
  };
  expect(asked(pressed, state)).toMatchObject({ quality: "480p" });
  expect(asked({ ...pressed, playbackId: "film" }, state)).toMatchObject({ quality: "best" });
});

test("Play after Sound here is for the screen that keeps the picture", () => {
  const outputs = [sound("phone"), { ...picture("tv"), sound: false }];
  const state = { devices, outputs, playbacks: [playing(outputs)], playsOn: { deviceId: "phone" } };
  expect(asked({ ...film, playNow: true }, state)).toMatchObject({ quality: "best" });
  // Its screen is off, so the phone shows it.
  const off = devices.map((item) => (item.id === "tv" ? { ...item, online: false } : item));
  expect(asked({ ...film, playNow: true }, { ...state, devices: off })).toMatchObject({
    quality: "480p",
  });
});

test("Play leaves a Live on one's own device, and Queue where nothing plays is the Couch computer's", () => {
  const live = playing([picture("tv"), sound("phone")], { mode: "live" });
  const state = { devices, outputs: [], playbacks: [live], playsOn: { deviceId: "phone" } };
  expect(screenFor(state, "phone", true)).toBe("phone");
  expect(screenFor({ ...state, playbacks: [] }, "phone", false)).toBe("host");
  // A list without a device is in view: it plays where Play goes.
  expect(screenFor({ ...state, playback: "waiting", playbacks: [] }, "phone", false)).toBe("phone");
  const chosen = { ...state, playbacks: [], playsOn: { deviceId: "laptop" } };
  expect(screenFor(chosen, "phone", false)).toBe("laptop");
});

test("named devices and a quality chosen for the item come first", () => {
  const state = { devices, playsOn: { deviceId: "phone" } };
  const outputs = [{ deviceId: "laptop", picture: false }, { deviceId: "tv" }];
  expect(asked({ ...film, playNow: true, outputs }, state)).toMatchObject({ quality: "best" });
  const chosen = { ...film, quality: "720p" as const, outputs };
  expect(asked(chosen, state)).toBe(chosen);
});

test("until somebody chooses, only a TV with 4K's lines that plays it smoothly gets the best", () => {
  const hd = { width: 1920, height: 1080 };
  expect(usualQuality(true, hd, 2, true)).toBe("best");
  expect(usualQuality(true, hd, 2, false)).toBe("auto");
  expect(usualQuality(true, hd, 1.5, true)).toBe("auto");
  expect(usualQuality(false, hd, 2, true)).toBe("auto");
});
