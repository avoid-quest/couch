import { createSocket } from "node:dgram";
import { once } from "node:events";
import { promisify } from "node:util";
import { crc32 } from "node:zlib";

import { constVoid } from "effect/Function";

import type { LanNetwork } from "./lan-listener";
import { logFailure } from "./log";

export async function serveLiveStun(network: LanNetwork, port: number) {
  const socket = createSocket("udp4");
  socket.on("message", (request, peer) => {
    if (
      request.length < 20 ||
      request.length > 1024 ||
      request.readUInt16BE(0) !== 1 ||
      request.readUInt32BE(4) !== 0x2112a442 ||
      request.readUInt16BE(2) !== request.length - 20 ||
      request.length % 4
    )
      return;
    for (let offset = 20; offset < request.length;) {
      if (offset + 4 > request.length) return;
      const type = request.readUInt16BE(offset),
        length = request.readUInt16BE(offset + 2);
      const next = offset + 4 + Math.ceil(length / 4) * 4;
      if (next > request.length || type < 0x8000) return;
      if (
        type === 0x8028 &&
        (length !== 4 ||
          next !== request.length ||
          request.readUInt32BE(offset + 4) !==
            (crc32(request.subarray(0, offset)) ^ 0x5354554e) >>> 0)
      )
        return;
      offset = next;
    }
    const response = Buffer.alloc(40);
    response.writeUInt16BE(0x0101, 0);
    response.writeUInt16BE(20, 2);
    request.copy(response, 4, 4, 20);
    response.writeUInt16BE(0x0020, 20);
    response.writeUInt16BE(8, 22);
    response[25] = 1;
    response.writeUInt16BE(peer.port ^ 0x2112, 26);
    const address = peer.address
      .split(".")
      .reduce((value, part) => (value * 256 + Number(part)) >>> 0, 0);
    response.writeUInt32BE((address ^ 0x2112a442) >>> 0, 28);
    response.writeUInt16BE(0x8028, 32);
    response.writeUInt16BE(4, 34);
    response.writeUInt32BE(
      (crc32(response.subarray(0, 32)) ^ 0x5354554e) >>> 0,
      36
    );
    socket.send(response, peer.port, peer.address, constVoid);
  });
  try {
    socket.bind(port, network.address);
    await once(socket, "listening");
  } catch (error) {
    socket.close();
    throw error;
  }
  socket.removeAllListeners("error");
  socket.on("error", (error) =>
    logFailure("Couch: live address discovery failed.", error)
  );
  const close = promisify((done: () => void) => void socket.close(done));
  let stopping: Promise<void> | undefined;
  return {
    port: socket.address().port,
    stop: () => (stopping ??= close()),
  };
}
