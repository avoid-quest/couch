import "./dom.fixture";
import { expect, test } from "bun:test";

import { LiveSettings } from "../src/client/sections/share/LiveInput";
import { withoutRenaming } from "../src/client/sections/share/LiveMetadata";
import type { LiveSharing } from "../src/client/session/live";
import type { LiveAudioSettings } from "../src/shared/audio-settings";
import { draw, find, network, press, until } from "./drawn.fixture";
import { standIn } from "./values.fixture";

const sharing = standIn<LiveSharing>({
  source: { id: "concert" },
  captureFormat: {
    sampleRate: 48000,
    channels: 2,
    native: {
      requestedFrames: 120,
      reportedFrames: 120,
      inputChannels: 4,
      channelMap: [0, 1],
    },
  },
});

test("a settings save sends only its change, merged into the settings current when it is sent", async () => {
  const answered = { codec: "pcm", more: "after" } as const;
  let kept: LiveAudioSettings & { more: string } = {
    codec: "auto",
    more: "before",
  };
  using web = network({
    "GET /api/settings/live-audio": () => kept,
    "POST /api/settings/live-audio": () => (kept = answered),
  });
  await using page = await draw(<LiveSettings sharing={sharing} />);
  const codec = await find("combobox", "Codec");
  const shows = (choice: string) =>
    until(() => codec.textContent.startsWith(choice), `codec "${choice}"`);
  await shows("Automatic");
  kept = { codec: "auto", more: "meanwhile" };
  await page.readAgain();
  await press(codec);
  await press(await find("option", "Opus"));
  await shows("PCM");
  expect(web.sent("POST /api/settings/live-audio")).toEqual([
    { settings: { codec: "opus", more: "meanwhile" } },
  ]);
});

test("a title that was typed and given up doesn't go out with the next Now playing", () => {
  const sent = { title: "Evening at the Loft", description: "Rita" };
  expect(
    withoutRenaming({ title: "Eveni", description: "Second set" }, sent)
  ).toEqual({
    title: "Evening at the Loft",
    description: "Second set",
  });
});
