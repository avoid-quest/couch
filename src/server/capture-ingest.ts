import type { WebSocket, RawData } from "ws";
import { serverNowUs } from "@sonn-audio/node-sendspin";
import { decodeCapturePacket, type CaptureAudioPacket } from "./capture-audio";

// A source that sent nothing Core could use for this long has ended.
const silentMs = 5000;

/** Runs after Core authenticates origin, publication, owner and upload token. */
export function acceptCaptureUpload(
  socket: WebSocket,
  write: (packet: CaptureAudioPacket) => boolean,
  failed: (error: string) => void,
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
  socket.on("message", (data: RawData, binary: boolean) => {
    if (stopped) return;
    try {
      const now = serverNowUs();
      // Core stood still, and its timer with it: a computer that slept doesn't go on by itself.
      if (now - heardAt > silentMs * 1000) throw new Error(silent);
      if (now - windowAt > 1e6) {
        // What was sent while Core stood still comes at once, also after a second stop.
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
      if (bytes > 1_600_000) throw new Error("The capture exceeded its upload rate limit.");
      if (!binary) {
        if (buffer.length > 1024 || ++pings > 16)
          throw new Error("Invalid capture clock exchange.");
        const message = JSON.parse(buffer.toString());
        if (message.type === "clock" && Number.isSafeInteger(message.clientUs)) {
          socket.send(JSON.stringify({ type: "clock", clientUs: message.clientUs, serverUs: now }));
          return;
        }
        if (
          message.type !== "start" ||
          generation ||
          !/^[\w-]{1,64}$/.test(message.generation) ||
          !Number.isSafeInteger(message.offsetUs) ||
          !Number.isFinite(message.rttUs) ||
          message.rttUs < 0 ||
          message.rttUs > 100_000
        )
          throw new Error("The capture clock could not be synchronized.");
        generation = message.generation;
        offset = message.offsetUs;
        arm();
        return;
      }
      if (!generation || offset === undefined)
        throw new Error("Synchronize the capture clock before sending audio.");
      const packet = decodeCapturePacket(buffer, generation, offset);
      if (packet.capturedAtUs > now + 50_000)
        throw new Error("The capture timestamp is outside the upload window.");
      // Core stood still for a moment: this is too old to be heard. A source begins with its first packet, however old.
      if (begun && packet.capturedAtUs < now - 2_000_000) return;
      if (!write(packet)) throw new Error("This timestamped source is no longer available.");
      begun = true;
      arm();
    } catch (reason) {
      fail(reason instanceof Error ? reason.message : "Invalid timestamped capture.");
    }
  });
}
