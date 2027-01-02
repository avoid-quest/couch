import assert from "node:assert/strict";
import { channel } from "node:diagnostics_channel";
import { IncomingMessage, ServerResponse } from "node:http";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import WebSocket from "ws";

import { openStore } from "../src/server/store";
import { parseCommand } from "../src/server/validation";
import { resultRefused, resultOk } from "./hub-authority.fixture";
import { liveFixture, until } from "./live-input.fixture";
import { present, statusOf, bodyOf } from "./values.fixture";
import type { WholeMessage } from "./whole-state.fixture";

const rejectedUpload = (url: string, origin: string) => {
  const { promise, resolve, reject } = Promise.withResolvers<number>();
  const socket = new WebSocket(url, { headers: { Origin: origin } });
  socket.once("open", () => {
    socket.terminate();
    reject(new Error("Unapproved uploader was admitted."));
  });
  socket.once("unexpected-response", (_request, response) => {
    response.resume();
    socket.terminate();
    resolve(present(response.statusCode));
  });
  socket.on("error", () => {});
  return promise;
};

void test(
  "capture upload is paired, secret-bound and owned by the exact publishing window",
  { timeout: 15_000 },
  async () => {
    const f = await liveFixture();
    try {
      const told = async () => {
        const connection = await f.api("/api/connection");
        const { player } = await bodyOf<{ player: string }>(connection);
        return player;
      };
      assert.equal(await told(), "idle");
      await f.publish("screen");
      assert.equal(f.publisher.state.playbacks?.length, 0);
      assert.equal(
        await told(),
        "playing",
        "native update guards must see a publisher even without receivers"
      );
      resultRefused(
        await f.publisher.command({
          type: "playLive",
          sourceId: "screen",
          deviceId: f.receiver.id,
        })
      );
      assert.equal(
        JSON.stringify(f.receiver.state).includes(f.uploadToken),
        false
      );
      assert.equal(
        await rejectedUpload(
          f.uploadUrl("screen", "2".repeat(64)),
          f.hub.origin
        ),
        403
      );
      assert.equal(
        await rejectedUpload(
          f.uploadUrl("screen", f.uploadToken, 1),
          f.hub.origin
        ),
        403
      );
      assert.equal(
        await rejectedUpload(
          f
            .uploadUrl("screen", f.uploadToken)
            .replace(/token=[^&]+/u, "token=wrong"),
          f.hub.origin
        ),
        401
      );
      assert.equal(
        await rejectedUpload(
          f.uploadUrl("screen", f.uploadToken),
          "https://unrelated.invalid"
        ),
        403
      );
      const sameDevice = await f.connect(0);
      resultRefused(
        await sameDevice.command({ type: "endLive", sourceId: "screen" })
      );
      resultRefused(
        await f.receiver.command({ type: "endLive", sourceId: "screen" })
      );
      f.publisher.socket.terminate();
      await until(() => !f.receiver.state.liveSources?.length);
      assert.equal(await told(), "idle");
      assert.equal(
        await rejectedUpload(
          f.uploadUrl("screen", f.uploadToken),
          f.hub.origin
        ),
        403
      );
    } finally {
      await f.close();
    }
  }
);

const newest = async (link: string) => {
  const response = await fetch(link),
    segment = (response.ok ? await response.text() : "")
      .match(/segment-\d{9}\.ts/gu)
      ?.at(-1);
  return {
    playlist: response.status,
    segment,
    status: segment ? await statusOf(fetch(new URL(segment, link))) : 0,
  };
};
const after = async (link: string, segment = "") => {
  const deadline = Date.now() + 5_000;
  for (;;) {
    const current = await newest(link);
    if (current.segment && current.segment > segment) return current;
    if (Date.now() > deadline)
      throw new Error("The capture wrote no new segment.");
    await sleep(50);
  }
};
const loadCount = (client: { messages: WholeMessage[] }) =>
  client.messages.filter(
    (message) => message.type === "player" && message.command.type === "load"
  ).length;
const coreLink = /\/api\/live\/media\/[^"]*\/core\//u;

void test(
  "each screen's live link names its Device and stops serving it once unpaired, while the others play on",
  { timeout: 20_000 },
  async () => {
    const f = await liveFixture({ local: true });
    const core: number[] = [],
      responses = channel("http.server.response.finish");
    const observe = (message: unknown) => {
      assert.ok(message instanceof Object);
      assert.ok("request" in message && "response" in message);
      const { request, response } = message;
      assert.ok(request instanceof IncomingMessage);
      assert.ok(response instanceof ServerResponse);
      if (coreLink.test(request.url ?? "")) core.push(response.statusCode);
    };
    responses.subscribe(observe);
    let feeding: ReturnType<typeof setInterval> | undefined;
    try {
      await f.publish("screen");
      feeding = setInterval(() => {
        const upload = f.uploads.get("screen");
        if (upload?.readyState === WebSocket.OPEN)
          upload.send(Buffer.from("fixture capture"));
      }, 100);
      await f.receiver.command({
        type: "sharing",
        sharing: { audio: true, video: true },
      });
      const other = await f.connect(2, "&audio=1&video=1"),
        removed = await f.connect(3, "&audio=1&video=1");
      await f.speaker(1);
      resultOk(
        await f.publisher.command({
          type: "playLive",
          sourceId: "screen",
          deviceId: removed.id,
        })
      );
      await until(() => !!removed.load());
      const direct = present(removed.load());
      assert.ok(direct.livePeerId);
      assert.equal(direct.source, "");
      assert.equal(direct.hls, undefined);
      removed.report();
      resultOk(await f.publisher.command({ type: "inSync", inSync: true }));
      for (const client of [f.receiver, other])
        resultOk(
          await f.publisher.command({
            type: "output",
            deviceId: client.id,
            level: 50,
            picture: true,
          })
        );
      const screens = [removed, f.receiver, other];
      await until(() =>
        screens.every(
          (client) => client.load()?.hls === true && !!client.load()?.follow
        )
      );
      for (const client of screens) client.report();
      await until(() => f.heard(1) > 0);
      const links = screens.map((client) => present(client.load()).source),
        saved = present(links[0]),
        receiving = present(links[1]),
        watching = present(links[2]);
      assert.equal(new Set(links).size, 3, "each screen has its own link");
      for (const [index, client] of screens.entries())
        assert.ok(present(links[index]).includes(`/${client.id}/`));
      for (const link of links)
        assert.deepEqual(
          await newest(link).then(({ playlist, status }) => [playlist, status]),
          [200, 200]
        );
      assert.ok(
        core.length && core.every((status) => status === 200),
        "Core's decoder reads its own link"
      );
      assert.equal(
        await statusOf(
          fetch(saved.replace(`/${removed.id}/`, `/${f.receiver.id}/`))
        ),
        404
      );
      assert.equal(
        await statusOf(
          fetch(receiving.replace(`/${f.receiver.id}/`, "/core/"))
        ),
        404
      );
      const before = await newest(saved),
        loads = screens.slice(1).map(loadCount),
        { playbackId } = f.receiver.state.player;

      const removal = await fetch(`${f.hub.origin}/api/devices/${removed.id}`, {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${"h".repeat(64)}`,
          Origin: f.hub.origin,
        },
      });
      assert.equal(removal.status, 200);
      await until(
        () =>
          !f.receiver.state.outputs?.some(
            (output) => output.deviceId === removed.id
          )
      );
      const fresh = await after(receiving, before.segment);
      assert.equal(await statusOf(fetch(saved)), 404);
      assert.equal(
        await statusOf(fetch(new URL(present(fresh.segment), saved))),
        404
      );
      assert.equal(fresh.status, 200);
      assert.equal(await statusOf(after(watching, before.segment)), 200);
      const heard = f.heard(1);
      await until(() => f.heard(1) > heard);
      assert.deepEqual(
        screens.slice(1).map(loadCount),
        loads,
        "the others play on without a new load"
      );
      assert.equal(f.receiver.state.player.playbackId, playbackId);
      for (const client of [f.publisher, f.receiver, other, removed])
        assert.equal(
          coreLink.test(JSON.stringify(client.messages)),
          false,
          "Core's link never reaches a Device"
        );

      clearInterval(feeding);
      resultOk(
        await f.publisher.command({ type: "endLive", sourceId: "screen" })
      );
      assert.equal(await statusOf(fetch(receiving)), 404);
    } finally {
      responses.unsubscribe(observe);
      clearInterval(feeding);
      await f.close();
    }
  }
);

void test(
  "live playback uses ordinary controls and queue without persisting its ephemeral entry",
  { timeout: 15_000 },
  async () => {
    const f = await liveFixture();
    try {
      await f.publish("mic", "microphone");
      await f.receiver.command({
        type: "sharing",
        sharing: { audio: true, video: false },
      });
      await f.publisher.command({
        type: "playLive",
        sourceId: "mic",
        deviceId: f.receiver.id,
      });
      await until(() => !!f.receiver.load());
      const load = present(f.receiver.load());
      resultOk(
        await f.publisher.command({
          type: "pause",
          playbackId: load.playbackId,
          paused: true,
        })
      );
      const preferences = f.publisher.state.preferences;
      resultRefused(
        await f.publisher.command({
          type: "audioDelay",
          playbackId: load.playbackId,
          delay: 0.08,
        })
      );
      resultRefused(
        await f.publisher.command({
          type: "speed",
          playbackId: load.playbackId,
          speed: 2,
        })
      );
      assert.deepEqual(
        f.publisher.state.preferences,
        preferences,
        "unsupported Direct RTC controls must not change saved preferences"
      );
      const result = await f.publisher.command({
        type: "enqueue",
        entry: {
          id: "normal",
          title: "Normal",
          source: `${f.hub.origin}/api/health`,
        },
      });
      assert.equal(result.ok, true, result.error ?? "");
      assert.deepEqual(
        f.publisher.state.queue.map((entry) => entry.id),
        [f.publisher.state.currentEntryId, "normal"]
      );
      const saved = openStore(f.databasePath, true);
      try {
        assert.deepEqual(
          saved
            .playbackIds()
            .flatMap((id) => saved.playback(id).queue)
            .map((entry) => entry.id),
          ["normal"]
        );
      } finally {
        saved.close();
      }
      assert.equal(
        await statusOf(
          f.api("/api/playlists", { name: "Next", scope: "upNext" })
        ),
        201
      );
      const stops = () =>
        f.receiver.messages.filter(
          (message) =>
            message.type === "player" && message.command.type === "stop"
        ).length;
      const stopsBeforeEnd = stops();
      assert.equal(stopsBeforeEnd, 0);
      await f.publisher.command({ type: "endLive", sourceId: "mic" });
      await until(() => !f.publisher.state.liveSources?.length);
      assert.deepEqual(
        f.publisher.state.queue.map((entry) => entry.id),
        ["normal"]
      );
      assert.equal(f.publisher.state.currentEntryId, null);
      await until(() => stops() > stopsBeforeEnd);
    } finally {
      await f.close();
    }
  }
);

void test(
  "ordinary Play replaces a live item in the same playback and preserves its output mix",
  { timeout: 15_000 },
  async () => {
    const f = await liveFixture();
    try {
      await f.publish("system", "system-audio");
      await f.receiver.command({
        type: "sharing",
        sharing: { audio: true, video: false },
      });
      await f.publisher.command({
        type: "playLive",
        sourceId: "system",
        deviceId: f.receiver.id,
      });
      await until(() => !!f.receiver.load());
      const other = await f.connect(2, "&audio=1");
      await f.publisher.command({
        type: "output",
        deviceId: other.id,
        level: 50,
      });
      await f.publisher.command({ type: "allSpeakers", level: 35 });
      await f.publisher.command({ type: "playsOn", deviceId: f.receiver.id });
      const playback = f.publisher.state.playback,
        outputs = f.publisher.state.outputs;
      resultOk(
        await f.publisher.command({
          type: "enqueue",
          entry: {
            id: "normal",
            title: "Normal",
            source: `${f.hub.origin}/api/health`,
          },
          playNow: true,
        })
      );
      assert.equal(f.publisher.state.playback, playback);
      assert.deepEqual(f.publisher.state.outputs, outputs);
      assert.equal(f.publisher.state.mixTrim, 35);
      await f.publisher.command({ type: "endLive", sourceId: "system" });
      assert.equal(
        f.publisher.state.currentEntryId,
        "normal",
        "ending retired capture cannot stop ordinary media"
      );
      assert.deepEqual(
        f.publisher.state.queue.map((entry) => entry.id),
        ["normal"]
      );
      assert.equal(
        f.publisher.state.playbacks?.find((item) => item.id === playback)
          ?.liveSourceId,
        undefined
      );
    } finally {
      await f.close();
    }
  }
);

void test(
  "Move here rejects a system-audio input on the same capturing device",
  { timeout: 15_000 },
  async () => {
    const f = await liveFixture();
    try {
      await f.publish("system", "system-audio");
      await f.receiver.command({
        type: "sharing",
        sharing: { audio: true, video: false },
      });
      await f.publisher.command({
        type: "playLive",
        sourceId: "system",
        deviceId: f.receiver.id,
      });
      await until(() => !!f.receiver.load());
      f.receiver.report();
      await until(() => f.publisher.state.player.status === "playing");
      const result = await f.publisher.command({
        type: "solo",
        deviceId: f.publisher.id,
      });
      assert.equal(result.ok, false);
      assert.match(present(result.error), /Publisher shares this/u);
      assert.equal(f.publisher.state.outputs?.[0]?.deviceId, f.receiver.id);
    } finally {
      await f.close();
    }
  }
);

void test(
  "replaying an ephemeral entry retains the saved queue's previous cursor",
  { timeout: 15_000 },
  async () => {
    const f = await liveFixture();
    const store = openStore(f.databasePath, true);
    try {
      const queue = [
        { id: "before", title: "Before", source: "https://example.com/before" },
        {
          id: "live",
          title: "Input",
          source: "live:input",
          live: true,
          liveSourceId: "input",
        },
        { id: "after", title: "After", source: "https://example.com/after" },
      ];
      const saved = store.playback("cursor-test");
      saved.saveQueue(queue, "live");
      saved.saveQueueCursor("live");
      assert.equal(saved.queueCursorEntryId(), "before");
      assert.deepEqual(
        store.playback("cursor-test").queue.map((entry) => entry.id),
        ["before", "after"]
      );
    } finally {
      store.close();
      await f.close();
    }
  }
);

const command = (action: unknown) =>
  JSON.stringify({ type: "command", requestId: "1", action });
void test("controller input cannot forge a live reference or expose malformed upload credentials", () => {
  assert.throws(() =>
    parseCommand(
      command({
        type: "enqueue",
        entry: {
          id: "forged",
          title: "Forged",
          source: "https://example.com/media",
          liveSourceId: "screen",
        },
      })
    )
  );
  for (const uploadToken of [undefined, "", "short", "z".repeat(64)])
    assert.throws(() =>
      parseCommand(
        command({
          type: "publishLive",
          sourceId: "screen",
          uploadToken,
          kind: "screen",
          audio: true,
          video: true,
        })
      )
    );
});
