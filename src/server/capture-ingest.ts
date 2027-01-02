import { serverNowUs } from "@sonn-audio/node-sendspin";
import { Predicate } from "effect";
import type { WebSocket, RawData } from "ws";

import { decodeCapturePacket, type CaptureAudioPacket } from "./capture-audio";

const silentMs = 5000;

export function acceptCaptureUpload(
  socket: WebSocket,
  write: (packet: CaptureAudioPacket) => boolean,
  failed: (error: string) => void
) {
  let generation: string | undefined,
    offset: number | undefined,
    pings = 0,
    bytes = 0,
    heardAt = 0,
    begun = false,
    windowAt = serverNowUs();
  let stopped = false;
  let timer: ReturnType<typeof setTimeout>;
  const fail = (error: string) => {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    failed(error);
    if (socket.readyState === 1) {
      socket.send(JSON.stringify({ type: "error", error }));
      socket.close(1008, error.slice(0, 120));
    }
  };
  const silent = "The timestamped capture stopped sending audio.";
  const arm = () => {
    clearTimeout(timer);
    heardAt = serverNowUs();
    timer = setTimeout(() => fail(silent), silentMs);
  };
  arm();
  socket.once("close", () => {
    stopped = true;
    clearTimeout(timer);
  });
  const synchronize = (buffer: Buffer, now: number) => {
    if (buffer.length > 1024 || ++pings > 16)
      throw new Error("Invalid capture clock exchange.");
    const parsed: unknown = JSON.parse(buffer.toString());
    const message: Record<string, unknown> = Predicate.isObject(parsed)
      ? parsed
      : {};
    if (message.type === "clock" && Number.isSafeInteger(message.clientUs)) {
      socket.send(
        JSON.stringify({
          type: "clock",
          clientUs: message.clientUs,
          serverUs: now,
        })
      );
      return;
    }
    const { generation: started, offsetUs, rttUs } = message;
    if (
      message.type !== "start" ||
      generation ||
      !/^[\w-]{1,64}$/u.test(String(started)) ||
      typeof offsetUs !== "number" ||
      !Number.isSafeInteger(offsetUs) ||
      typeof rttUs !== "number" ||
      !Number.isFinite(rttUs) ||
      rttUs < 0 ||
      rttUs > 100_000
    )
      throw new Error("The capture clock could not be synchronized.");
    generation = typeof started === "string" ? started : undefined;
    offset = offsetUs;
    arm();
  };
  socket.on("message", (data: RawData, binary: boolean) => {
    if (stopped) return;
    try {
      const now = serverNowUs();
      if (now - heardAt > silentMs * 1000) throw new Error(silent);
      if (now - windowAt > 1e6) {
        bytes = Math.max(bytes - (now - windowAt) * 1.6, -1600 * silentMs);
        windowAt = now;
        pings = 0;
      }
      const buffer = Buffer.isBuffer(data)
        ? data
        : data instanceof ArrayBuffer
          ? Buffer.from(data)
          : Buffer.concat(data);
      bytes += buffer.length;
      if (bytes > 1_600_000)
        throw new Error("The capture exceeded its upload rate limit.");
      if (!binary) {
        synchronize(buffer, now);
        return;
      }
      if (!generation || offset === undefined)
        throw new Error("Synchronize the capture clock before sending audio.");
      const packet = decodeCapturePacket(buffer, generation, offset);
      if (packet.capturedAtUs > now + 50_000)
        throw new Error("The capture timestamp is outside the upload window.");
      if (begun && packet.capturedAtUs < now - 2_000_000) return;
      if (!write(packet))
        throw new Error("This timestamped source is no longer available.");
      begun = true;
      arm();
    } catch (reason) {
      fail(
        reason instanceof Error
          ? reason.message
          : "Invalid timestamped capture."
      );
    }
  });
}
