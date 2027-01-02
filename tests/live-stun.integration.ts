import assert from "node:assert/strict";
import { createSocket } from "node:dgram";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { crc32 } from "node:zlib";

import { createHub } from "../src/server/hub";
import { selectLan } from "../src/server/lan-listener";
import { serveLiveStun } from "../src/server/live-stun";
import { present, bodyOf } from "./values.fixture";

const bytesOf = async (event: Promise<unknown[]>) => {
  const [bytes] = await event;
  assert.ok(Buffer.isBuffer(bytes));
  return bytes;
};

void test("LAN STUN returns the receiver's real address and port", async () => {
  const server = await serveLiveStun(
    { name: "test", address: "127.0.0.1", netmask: "255.0.0.0" },
    0
  );
  const client = createSocket("udp4");
  try {
    client.bind(0, "127.0.0.1");
    await once(client, "listening");
    const request = Buffer.from(
      "000100002112a4420102030405060708090a0b0c",
      "hex"
    );
    const reply = once(client, "message", {
      signal: AbortSignal.timeout(1000),
    });
    client.send(request, server.port, "127.0.0.1");
    const response = await bytesOf(reply);
    assert.equal(response.readUInt16BE(0), 0x0101);
    assert.equal(response.readUInt16BE(2), response.length - 20);
    assert.deepEqual(response.subarray(4, 20), request.subarray(4, 20));
    assert.equal(response.readUInt16BE(20), 0x0020);
    assert.equal(response.readUInt16BE(22), 8);
    assert.equal(response[25], 1);
    assert.equal(response.readUInt16BE(26) ^ 0x2112, client.address().port);
    assert.equal((response.readUInt32BE(28) ^ 0x2112a442) >>> 0, 0x7f000001);
    assert.equal(response.readUInt16BE(32), 0x8028);
    assert.equal(
      response.readUInt32BE(36),
      (crc32(response.subarray(0, 32)) ^ 0x5354554e) >>> 0
    );
  } finally {
    client.close();
    await server.stop();
  }
});

const outsideAddress = Object.values(networkInterfaces())
  .flatMap((entries) => entries ?? [])
  .find((entry) => entry.family === "IPv4" && !entry.internal)?.address;
void test(
  "LAN STUN accepts routed peers and ignores malformed discovery",
  { skip: !outsideAddress },
  async () => {
    const server = await serveLiveStun(
      { name: "test", address: "127.0.0.1", netmask: "255.255.255.255" },
      0
    );
    const local = createSocket("udp4"),
      outside = createSocket("udp4");
    try {
      local.bind(0, "127.0.0.1");
      outside.bind(0, outsideAddress);
      await Promise.all([once(local, "listening"), once(outside, "listening")]);
      const replies: string[] = [];
      local.on("message", (response) =>
        replies.push(response.toString("hex", 8, 20))
      );
      const signal = AbortSignal.timeout(10_000),
        routed = once(outside, "message", { signal }),
        answered = once(local, "message", { signal });
      const request = Buffer.from(
        "000100002112a4420102030405060708090a0b0c",
        "hex"
      );
      outside.send(request, server.port, "127.0.0.1");
      for (const malformed of [
        request.subarray(0, 19),
        Buffer.alloc(20),
        Buffer.concat([request, Buffer.alloc(4)]),
        Buffer.from(
          "000100082112a4420102030405060708090a0b0c0006000461626364",
          "hex"
        ),
      ])
        local.send(malformed, server.port, "127.0.0.1");
      local.send(
        Buffer.from("000100002112a442ffffffffffffffffffffffff", "hex"),
        server.port,
        "127.0.0.1"
      );
      const reply = await bytesOf(routed);
      assert.equal(
        reply.toString("hex", 8, 20),
        request.toString("hex", 8, 20)
      );
      await answered;
      assert.deepEqual(replies, ["f".repeat(24)]);
    } finally {
      local.close();
      outside.close();
      await server.stop();
    }
  }
);

const lan = Object.entries(networkInterfaces()).flatMap(([name, entries]) => {
  try {
    return [selectLan({ [name]: entries }, name)];
  } catch {
    return [];
  }
})[0];
void test(
  "Core advertises LAN STUN only while sharing is listening and closes UDP with it",
  { skip: !lan, timeout: 10000 },
  async (t) => {
    const directory = await mkdtemp(join(tmpdir(), "couch-live-stun-"));
    const previousInterface = process.env.COUCH_LAN_INTERFACE,
      previousAddress = process.env.COUCH_LAN_ADDRESS;
    process.env.COUCH_LAN_INTERFACE = present(lan).name;
    process.env.COUCH_LAN_ADDRESS = present(lan).address;
    const hostToken = "h".repeat(64);
    const undo = new AsyncDisposableStack();
    t.after(() => undo.disposeAsync());
    undo.defer(async () => {
      if (previousInterface === undefined)
        delete process.env.COUCH_LAN_INTERFACE;
      else process.env.COUCH_LAN_INTERFACE = previousInterface;
      if (previousAddress === undefined) delete process.env.COUCH_LAN_ADDRESS;
      else process.env.COUCH_LAN_ADDRESS = previousAddress;
      await rm(directory, { recursive: true, force: true });
    });
    const hub = await createHub({
      databasePath: join(directory, "couch.sqlite"),
      hostToken,
      hostname: "127.0.0.1",
      port: 0,
      managedLan: true,
      remoteControlEnabled: true,
    });
    undo.defer(() => hub.close());
    const client = createSocket("udp4");
    try {
      const connection = () =>
        bodyOf<object[]>(
          fetch(`${hub.origin}/api/live/ice-servers`, {
            headers: { Authorization: `Bearer ${hostToken}` },
          })
        );
      let servers = await connection();
      const deadline = Date.now() + 2000;
      while (!servers.length && Date.now() < deadline) {
        await sleep(10);
        servers = await connection();
      }
      assert.deepEqual(servers, [
        { urls: `stun:${present(lan).address}:${hub.server.port}` },
      ]);
      client.bind(0, present(lan).address);
      await once(client, "listening");
      const reply = once(client, "message", {
        signal: AbortSignal.timeout(1000),
      });
      client.send(
        Buffer.from("000100002112a4420102030405060708090a0b0c", "hex"),
        hub.server.port,
        present(lan).address
      );
      const response = await bytesOf(reply);
      assert.equal(response.readUInt16BE(26) ^ 0x2112, client.address().port);
      const off = await fetch(`${hub.origin}/api/settings/sharing`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${hostToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ enabled: false }),
      });
      assert.equal(off.status, 200);
      assert.deepEqual(await connection(), []);
      const replacement = await serveLiveStun(present(lan), hub.server.port);
      await replacement.stop();
    } finally {
      client.close();
    }
  }
);
