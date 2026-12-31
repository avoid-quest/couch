import { expect, test } from "bun:test";
import { forItsScreen, qualityOn, usualQuality } from "../src/client/video-quality";

test("the screen that plays decides the quality, not the phone that pressed Play", () => {
  const device = { online: true, volume: 80, muted: false };
  const devices = [
    { ...device, id: "tv", name: "TV", quality: "best" as const },
    { ...device, id: "laptop", name: "Laptop" },
  ];
  // A phone that saves its data.
  expect(qualityOn(devices, "phone", "phone", "480p")).toBe("480p");
  expect(qualityOn(devices, "tv", "phone", "480p")).toBe("best");
  // The laptop didn't say, as an older one can't.
  expect(qualityOn(devices, "laptop", "phone", "best")).toBe("auto");
});

test("Play on another device asks for its quality, unless one was chosen for the item", () => {
  const on = (id: string) => (id === "tv" ? ("best" as const) : ("auto" as const));
  const play = {
    type: "enqueueWeb" as const,
    entryId: "1",
    url: "https://example.com/film",
    quality: "480p" as const,
  };
  const speaker = { deviceId: "speaker", picture: false };
  expect(forItsScreen({ ...play, outputs: [speaker, { deviceId: "tv" }] }, "480p", on)).toEqual({
    ...play,
    outputs: [speaker, { deviceId: "tv" }],
    quality: "best",
  });
  const chosen = { ...play, quality: "720p" as const, outputs: [{ deviceId: "tv" }] };
  expect(forItsScreen(chosen, "480p", on)).toBe(chosen);
  expect(forItsScreen(play, "480p", on)).toBe(play);
});

test("until somebody chooses, only a TV with more than 1080 lines gets the best", () => {
  expect(usualQuality(true, { width: 1920, height: 1080 }, 2)).toBe("best");
  expect(usualQuality(true, { width: 1920, height: 1080 }, 1)).toBe("auto");
  expect(usualQuality(false, { width: 2560, height: 1440 }, 2)).toBe("auto");
});
