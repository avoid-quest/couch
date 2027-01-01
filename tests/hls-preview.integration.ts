import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import WebSocket from "ws";

import { createHub } from "../src/server/hub";
import { openStore } from "../src/server/store";
import type {
  Action,
  ServerMessage,
  SessionState,
} from "../src/shared/protocol";
import { publicSite } from "./public-site.fixture";
import { urlOf, textIn, bodyOf, present, statusOf } from "./values.fixture";
import { withState, type WholeMessage } from "./whole-state.fixture";

const declaration =
  '#EXT-X-IMAGE-STREAM-INF:BANDWIDTH=10,RESOLUTION=160x90,CODECS="jpeg",URI="images.m3u8"\n';
const master =
  "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000\nvideo.m3u8\n" + declaration;
const media =
  "#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6.006,\nsegment.ts\n#EXT-X-ENDLIST\n";
const images =
  "#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXT-X-IMAGES-ONLY\n#EXTINF:6.006,\n#EXT-X-TILES:RESOLUTION=160x90,LAYOUT=2x2,DURATION=2.002\npreview.jpg\n#EXT-X-ENDLIST\n";
const until = async (check: () => boolean) => {
  const end = Date.now() + 5000;
  while (!check()) {
    assert.ok(Date.now() < end, "State did not arrive");
    await sleep(10);
  }
};

for (const mode of ["vod", "live", "absent"])
  void test(`direct HTTP HLS ${mode} uses existing probe bytes and keeps preview optional`, async (t) => {
    const directory = mkdtempSync(join(tmpdir(), "couch-hls-direct-"));
    const databasePath = join(directory, "couch.sqlite"),
      deviceId = "d".repeat(43);
    const store = openStore(databasePath, true),
      token = store.pair(deviceId, "Screen");
    store.close();
    const fetcher = globalThis.fetch,
      upstream: string[] = [],
      preview: string[] = [];
    t.mock.method(
      globalThis,
      "fetch",
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = urlOf(input);
        if (!url.startsWith("https://source.example/"))
          return fetcher(input, init);
        upstream.push(url);
        const text = url.endsWith("master.m3u8")
          ? mode === "absent"
            ? master.replace(declaration, "")
            : master
          : mode === "live"
            ? media.replace("#EXT-X-ENDLIST\n", "")
            : media;
        const response = new Response(text, {
          headers: { "Content-Type": "application/vnd.apple.mpegurl" },
        });
        Object.defineProperty(response, "url", {
          value: url.replace("/original/", "/redirected/"),
        });
        return response;
      }
    );
    publicSite(t, "source.example", (request, response) => {
      preview.push(`https://source.example${request.url}`);
      assert.equal(request.headers["user-agent"], "Couch");
      assert.equal(request.headers.authorization, undefined);
      response.end(Buffer.from(images));
    });
    const hub = await createHub({
      databasePath,
      hostToken: "h".repeat(64),
      hostname: "127.0.0.1",
      port: 0,
    });
    const socket = new WebSocket(
      `${hub.origin.replace("http:", "ws:")}/api/ws?token=${token}&device=${deviceId}&audio=1&video=1`,
      { headers: { Origin: hub.origin } }
    );
    t.after(async () => {
      socket.terminate();
      await hub.close();
      rmSync(directory, { recursive: true, force: true });
    });
    const messages: WholeMessage[] = [];
    let state: SessionState | undefined;
    socket.on("message", (data) => {
      const message = withState(
        socket,
        JSON.parse(textIn(data)) as ServerMessage
      );
      messages.push(message);
      if (message.type === "state") state = message.state;
    });
    await until(() => !!state);
    const action: Action = {
      type: "enqueue",
      entry: {
        id: "hls",
        title: "HLS",
        source: "https://source.example/original/master.m3u8",
      },
      playNow: true,
      deviceId,
    };
    socket.send(JSON.stringify({ type: "command", requestId: "play", action }));
    await until(() =>
      messages.some(
        (message) =>
          message.type === "player" && message.command.type === "load"
      )
    );
    assert.equal(present(state).player.error, null);
    assert.deepEqual(upstream.slice(0, 2), [
      "https://source.example/original/master.m3u8",
      "https://source.example/redirected/video.m3u8",
    ]);
    assert.equal(preview.length, 0, "No preview request on playback startup");
    const url = `${hub.origin}/api/playback-preview?playbackId=${present(state).player.playbackId}`;
    assert.equal(await statusOf(fetch(url)), 401);
    assert.equal(preview.length, 0);
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(response.status, mode === "vod" ? 200 : 204);
    assert.deepEqual(
      preview,
      mode === "vod" ? ["https://source.example/redirected/images.m3u8"] : []
    );
    assert.ok(
      !JSON.stringify(messages).includes("images.m3u8"),
      "Session strips the Core-only descriptor"
    );
    assert.ok(
      !JSON.stringify(messages).includes("#EXTM3U"),
      "Reused manifest bodies stay private"
    );
    if (mode === "vod") {
      const metadata = await bodyOf<{
        cues: { endSec: number }[];
      }>(response);
      assert.equal(metadata.cues.at(-1)?.endSec, 6.006);
      assert.equal(metadata.cues.length, 3);
      assert.ok(!JSON.stringify(metadata).includes("source.example"));
    }
  });
