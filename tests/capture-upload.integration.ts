import assert from "node:assert/strict";
import { once } from "node:events";
import type { IncomingMessage } from "node:http";
import { test } from "node:test";

import WebSocket from "ws";

import { directUploadHeader } from "../src/shared/capture";
import { resultOk } from "./hub-authority.fixture";
import { liveFixture, until } from "./live-input.fixture";
import { present } from "./values.fixture";

const typeOf = async (found: Promise<{ type: string }>) => {
  const { type } = await found;
  return type;
};

void test(
  "PCM upload belongs to one authenticated current publication request",
  { timeout: 15_000 },
  async () => {
    const fixture = await liveFixture();
    const uploads: WebSocket[] = [];
    try {
      const host = await fixture.connect(-1);
      resultOk(
        await host.command({
          type: "publishLive",
          sourceId: "audio-upload",
          uploadToken: fixture.uploadToken,
          kind: "microphone",
          audio: true,
          video: false,
          intent: "live",
          audioDelivery: "pcm",
        })
      );
      await until(() =>
        host.messages.some(
          (message) =>
            message.type === "livePeers" &&
            message.sourceId === "audio-upload" &&
            message.upload
        )
      );
      const demand = host.messages.findLast(
        (message) =>
          message.type === "livePeers" && message.sourceId === "audio-upload"
      );
      assert.ok(demand?.type === "livePeers" && demand.uploadId);
      const url = new URL(
        fixture.uploadUrl("audio-upload", fixture.uploadToken, -1)
      );
      url.searchParams.set("uploadId", demand.uploadId);
      const open = async (address = url.href) => {
        const socket = new WebSocket(address, {
          headers: { Origin: fixture.hub.origin },
        });
        uploads.push(socket);
        socket.on("error", () => {});
        await once(socket, "open");
        return socket;
      };
      const first = await open();
      const exchange = (socket: WebSocket) => {
        const { promise, resolve, reject } = Promise.withResolvers<{
          type: string;
        }>();
        const timer = setTimeout(
          () => reject(new Error("PCM clock exchange did not answer")),
          2000
        );
        socket.once("message", (data) => {
          clearTimeout(timer);
          resolve(JSON.parse(String(data)));
        });
        socket.send(JSON.stringify({ type: "clock", clientUs: 1000 }));
        return promise;
      };
      const { type } = await exchange(first);
      assert.equal(type, "clock");
      const duplicate = await open();
      const [code] = await once(duplicate, "close");
      assert.equal(
        code,
        1008,
        "a second active upload cannot reset this source's encoder"
      );
      const { type: kind } = await exchange(first);
      assert.equal(
        kind,
        "clock",
        "duplicate refusal does not poison its owner"
      );
      first.close();
      await once(first, "close");
      const replacement = await open();
      assert.equal(
        await typeOf(exchange(replacement)),
        "clock",
        "closed ownership releases for replacement"
      );
      assert.ok(
        host.state.liveSources?.some((source) => source.id === "audio-upload")
      );
      const denied = new URL(url);
      denied.searchParams.set("key", "2".repeat(64));
      const response = await fetch(denied.href.replace("ws:", "http:"), {
        headers: { Origin: fixture.hub.origin },
      });
      assert.equal(response.status, 403);
      replacement.close();
      await once(replacement, "close");
      const direct = async () => {
        const socket = new WebSocket(url, {
          headers: { Origin: fixture.hub.origin, [directUploadHeader]: "1" },
        });
        socket.on("error", () => {});
        const answered = Promise.withResolvers<IncomingMessage>();
        socket.once("unexpected-response", (_request, reply) =>
          answered.resolve(reply)
        );
        const answer = await answered.promise;
        socket.terminate();
        assert.equal(answer.statusCode, 307);
        return present(answer.headers.location);
      };
      const ticket = await direct();
      assert.notEqual(new URL(ticket).port, url.port);
      const own = await open(ticket);
      assert.equal(await typeOf(exchange(own)), "clock");
      await assert.rejects(
        once(new WebSocket(ticket), "open"),
        "a ticket admits one connection"
      );
      const second = await open(await direct());
      const [refused] = await once(second, "close");
      assert.equal(
        refused,
        1008,
        "a second ticket cannot take over the source's upload"
      );
      assert.equal(await typeOf(exchange(own)), "clock");
      const older = await direct(),
        next = await direct();
      own.close();
      await once(own, "close");
      await assert.rejects(
        once(new WebSocket(older), "open"),
        "an older ticket no longer counts"
      );
      const reader = await open(next);
      assert.equal(await typeOf(exchange(reader)), "clock");
      const unused = await direct();
      const closed = once(reader, "close");
      await host.command({ type: "endLive", sourceId: "audio-upload" });
      await closed;
      await assert.rejects(
        once(new WebSocket(unused), "open"),
        "a ticket ends with its source"
      );
      await until(() => !host.state.liveSources?.length);
      const stale = await fetch(url.href.replace("ws:", "http:"), {
        headers: { Origin: fixture.hub.origin },
      });
      assert.equal(stale.status, 403);
    } finally {
      for (const upload of uploads) upload.terminate();
      await fixture.close();
    }
  }
);
