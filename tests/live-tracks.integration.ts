import assert from "node:assert/strict";
import { test } from "node:test";

import { isAudioOnly } from "../src/client/sections/now/player-presentation";
import { showsPicture } from "../src/client/session/device-id";
import type { MediaTrack, SessionState } from "../src/shared/protocol";
import { resultOk } from "./hub-authority.fixture";
import { liveFixture, until } from "./live-input.fixture";
import { present } from "./values.fixture";

const audio: MediaTrack = {
  id: "audio",
  index: 0,
  kind: "audio",
  label: "Audio",
  language: "",
  selected: true,
};
const video: MediaTrack = {
  id: "video",
  index: 1,
  kind: "video",
  label: "Video",
  language: "",
  selected: true,
};
const audioOnly = (state: SessionState) =>
  isAudioOnly(
    state.playbacks?.find((playback) => playback.id === state.playback),
    state.queue.find((entry) => entry.id === state.currentEntryId),
    state.player.tracks
  );

for (const sound of [true, false]) {
  void test(
    `sound-only first, then ${sound ? "AV" : "picture-only"}: keep audio reports and show the live picture`,
    { timeout: 10_000 },
    async () => {
      const f = await liveFixture({ local: true });
      try {
        await f.receiver.command({
          type: "sharing",
          sharing: { audio: true, video: false },
        });
        await f.publish("screen");
        resultOk(
          await f.publisher.command({
            type: "playLive",
            sourceId: "screen",
            deviceId: f.receiver.id,
          })
        );
        await until(() => !!f.receiver.load()?.livePeerId);
        assert.equal(
          present(present(f.receiver.load()).liveOutput).picture,
          false
        );
        f.receiver.report({ tracks: [audio] });
        await until(() => f.receiver.state.player.tracks?.length === 1);

        const picture = await f.connect(3, `&audio=${sound ? 1 : 0}&video=1`);
        resultOk(
          await f.publisher.command({
            type: "output",
            deviceId: picture.id,
            level: sound ? 50 : undefined,
            picture: true,
          })
        );
        await until(() => !!picture.load()?.livePeerId);
        assert.equal(present(present(picture.load()).liveOutput).picture, true);
        assert.equal(present(present(picture.load()).liveOutput).sound, sound);
        picture.report({ tracks: sound ? [audio, video] : [video] });
        await picture.command({
          type: "volume",
          deviceId: picture.id,
          volume: 38,
        });
        await until(
          () =>
            picture.state.devices?.find((device) => device.id === picture.id)
              ?.volume === 38
        );
        assert.deepEqual(
          picture.state.player.tracks,
          [audio],
          "the original renderer still describes the playing sound"
        );
        assert.equal(showsPicture(picture.state), true);
        assert.equal(
          audioOnly(picture.state),
          false,
          "PlayerPage must use the source's picture, not the sound-only renderer's tracks"
        );

        const updatedAudio = { ...audio, label: "Receiver audio" };
        f.receiver.report({ tracks: [updatedAudio] });
        await until(
          () => picture.state.player.tracks?.[0]?.label === updatedAudio.label
        );
        assert.deepEqual(picture.state.player.tracks, [updatedAudio]);
        assert.equal(audioOnly(picture.state), false);

        resultOk(
          await f.publisher.command({
            type: "output",
            deviceId: picture.id,
            level: sound ? 50 : undefined,
            picture: false,
          })
        );
        await until(() => !showsPicture(picture.state));
      } finally {
        await f.close();
      }
    }
  );
}
