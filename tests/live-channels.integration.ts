import assert from "node:assert/strict";
import { test } from "node:test";

import { resultOk } from "./hub-authority.fixture";
import { liveFixture, until } from "./live-input.fixture";
import { present, statusOf } from "./values.fixture";

async function granted(link: string, rendition: string) {
  assert.ok(link.includes(`/${rendition}/`), link);
  assert.equal(await statusOf(fetch(link)), 200);
  assert.equal(
    await statusOf(fetch(new URL("segment-000000000.ts", link))),
    200
  );
  for (const other of ["av", "audio", "video"].filter(
    (value) => value !== rendition
  )) {
    const forged = link.replace(`/${rendition}/`, `/${other}/`);
    assert.equal(
      await statusOf(fetch(forged)),
      404,
      "a rendition cannot reuse another rendition's signature"
    );
    assert.equal(
      await statusOf(fetch(new URL("segment-000000000.ts", forged))),
      404
    );
    assert.equal(
      await statusOf(fetch(new URL(`../${other}/stream.m3u8`, link))),
      404
    );
    assert.equal(
      await statusOf(fetch(new URL(`%2e%2e%2f${other}%2fstream.m3u8`, link))),
      404
    );
  }
}
async function revoked(link: string) {
  assert.equal(await statusOf(fetch(link)), 404);
  assert.equal(
    await statusOf(fetch(new URL("segment-000000000.ts", link))),
    404
  );
}

void test(
  "fallback grants only selected channels and revokes saved links while other receivers keep the shared source",
  { timeout: 20_000 },
  async () => {
    const f = await liveFixture();
    try {
      await f.publish("screen");
      await f.receiver.command({
        type: "sharing",
        sharing: { audio: true, video: true },
      });
      resultOk(
        await f.publisher.command({
          type: "playLive",
          sourceId: "screen",
          deviceId: f.receiver.id,
        })
      );
      await until(() => !!f.receiver.load()?.livePeerId);
      f.receiver.socket.send(
        JSON.stringify({
          type: "liveFailed",
          peerId: present(f.receiver.load()).livePeerId,
          error: "Unreachable.",
        })
      );
      await until(() => !!f.receiver.load()?.hls);
      const av = present(f.receiver.load()).source;
      await granted(av, "av");
      f.receiver.report();
      await until(() => f.publisher.state.player.status === "playing");

      const other = await f.connect(2, "&audio=1&video=1");
      resultOk(
        await f.publisher.command({
          type: "output",
          deviceId: other.id,
          picture: true,
          level: 50,
        })
      );
      await until(() => !!other.load()?.livePeerId);
      other.socket.send(
        JSON.stringify({
          type: "liveFailed",
          peerId: present(other.load()).livePeerId,
          error: "Unreachable.",
        })
      );
      await until(() => !!other.load()?.hls);
      const shared = present(other.load()).source;
      await granted(shared, "av");

      resultOk(
        await f.publisher.command({
          type: "output",
          deviceId: f.receiver.id,
          picture: false,
        })
      );
      await until(() => present(f.receiver.load()).source.includes("/audio/"));
      const audio = present(f.receiver.load()).source;
      await granted(audio, "audio");
      await revoked(av);
      await granted(shared, "av");
      assert.equal(
        await statusOf(
          fetch(audio.replace(`/${f.receiver.id}/`, `/${other.id}/`))
        ),
        404
      );
      assert.equal(
        await statusOf(fetch(audio.replace(`/${f.receiver.id}/`, "/core/"))),
        404
      );

      resultOk(
        await f.publisher.command({
          type: "output",
          deviceId: f.receiver.id,
          picture: true,
          level: 0,
        })
      );
      await until(() => present(f.receiver.load()).source.includes("/video/"));
      const video = present(f.receiver.load()).source;
      await granted(video, "video");
      await revoked(audio);
      await revoked(av);
      await granted(shared, "av");

      resultOk(await f.publisher.command({ type: "inSync", inSync: true }));
      await until(() => !!f.receiver.load()?.follow && !!other.load()?.follow);
      await granted(present(f.receiver.load()).source, "video");
      await granted(present(other.load()).source, "video");
      await revoked(shared);
      await revoked(audio);
      resultOk(
        await f.publisher.command({
          type: "output",
          deviceId: f.receiver.id,
          picture: false,
          level: 50,
        })
      );
      await revoked(video);
      assert.equal(
        f.uploads.size,
        1,
        "channel/mode changes reuse the source's single upload"
      );
    } finally {
      await f.close();
    }
  }
);
