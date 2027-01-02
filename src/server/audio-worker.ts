import { createServer } from "node:http";
import { parentPort, workerData, type MessagePort } from "node:worker_threads";

import { WebSocketServer, type RawData, type WebSocket } from "ws";

import type { LiveSource } from "../shared/live-input";
import type { PlayerState } from "../shared/protocol";
import type { CaptureAudioPacket } from "./capture-audio";
import { acceptCaptureUpload } from "./capture-ingest";
import { createScheduledAudio } from "./scheduled-audio";
import type { GroupCommand, Member } from "./scheduled-audio";

type Owned = { sourceId: string; epoch: string | undefined };
export type GroupCall =
  | { method: "create"; args: [] }
  | { method: "close"; args: [] }
  | { method: "members"; args: [Member[]] }
  | { method: "screens"; args: [string[]] }
  | { method: "send"; args: [GroupCommand] }
  | { method: "duration"; args: [string, number] };
export type ToWorker =
  | { type: "reply"; id: number; value: unknown }
  | ({ type: "group"; group: string; epoch: string } & GroupCall)
  | { type: "register"; sourceId: string; epoch: string; details?: LiveSource }
  | ({ type: "sourceMetadata"; details: LiveSource } & Owned)
  | ({ type: "write"; packet: CaptureAudioPacket } & Owned)
  | { type: "ticket"; sourceId: string; epoch: string; ticket: string }
  | ({ type: "end" } & Owned)
  | { type: "drop"; clientId: string }
  | { type: "setDelay"; clientId: string; delay: number }
  | { type: "close" };
export type FromWorker =
  | { type: "ready"; port: number }
  | { type: "child" | "childClosed"; pid: number }
  | { type: "admit"; id: number; clientId: string; loopback: boolean }
  | { type: "ffmpeg" | "ffmpegRelease"; id: number }
  | { type: "state"; group: string; epoch: string; state: PlayerState }
  | {
      type: "logError";
      group: string;
      epoch: string;
      source: string | undefined;
      error: string;
    }
  | { type: "delay"; clientId: string; delay: number }
  | ({ type: "sourceFailed"; error: string } & Owned)
  | ({ type: "written"; bytes: number } & Owned)
  | {
      type: "status";
      value: {
        clients: string[];
        delays: [string, number][];
        stalled: string[];
        started: string[];
        receivers: [string, string, string, string | undefined][];
      };
    };
type Asked = { type: "admit" | "ffmpeg"; id: number };
type Closed = { type: "childClosed"; pid: number | undefined };
const readWorkerConfig = (raw: unknown) => {
  const record = typeof raw === "object" && raw !== null ? raw : {};
  return {
    serverId:
      "serverId" in record && typeof record.serverId === "string"
        ? record.serverId
        : undefined,
    privateKey:
      "privateKey" in record && typeof record.privateKey === "string"
        ? record.privateKey
        : undefined,
    name:
      "name" in record && typeof record.name === "string" ? record.name : "",
    secret:
      "secret" in record && typeof record.secret === "string"
        ? record.secret
        : "",
  };
};
const rawDataToText = (data: RawData) =>
  Array.isArray(data)
    ? Buffer.concat(data).toString("utf8")
    : Buffer.isBuffer(data)
      ? data.toString("utf8")
      : Buffer.from(data).toString("utf8");
const readHelloClientId = (data: RawData, binary: boolean) => {
  if (binary) return undefined;
  try {
    const hello: unknown = JSON.parse(rawDataToText(data));
    if (
      typeof hello !== "object" ||
      hello === null ||
      !("type" in hello) ||
      (hello.type !== "client/hello" && hello.type !== "client/init") ||
      !("payload" in hello) ||
      typeof hello.payload !== "object" ||
      hello.payload === null ||
      !("client_id" in hello.payload) ||
      typeof hello.payload.client_id !== "string"
    )
      return undefined;
    return hello.payload.client_id;
  } catch {
    return undefined;
  }
};
const readFfmpegReply = (raw: unknown) => {
  if (typeof raw !== "object" || raw === null)
    return { path: undefined, leaseId: undefined, error: undefined };
  return {
    path: "path" in raw && typeof raw.path === "string" ? raw.path : undefined,
    leaseId:
      "leaseId" in raw && typeof raw.leaseId === "number"
        ? raw.leaseId
        : undefined,
    error:
      "error" in raw && typeof raw.error === "string" ? raw.error : undefined,
  };
};
const config = readWorkerConfig(workerData);
if (!parentPort)
  throw new Error("Audio worker must run inside a worker thread.");
const port: Pick<MessagePort, "close" | "on"> & {
  postMessage: (message: FromWorker | Asked | Closed) => void;
} = parentPort;
const pending = new Map<number, (value: unknown) => void>();
let requestId = 0;
const request = (type: Asked["type"], data: Record<string, unknown> = {}) =>
  // oxlint-disable-next-line promise/avoid-new -- an error while it is set up has to refuse it as well
  new Promise<unknown>((resolve) => {
    const id = ++requestId;
    pending.set(id, resolve);
    port.postMessage({ type, id, ...data });
  });
const registrations = new Map<string, string>();
const notify = () => {
  const status = engine.status();
  port.postMessage({
    type: "status",
    value: {
      ...status,
      receivers: status.receivers.map(([clientId, error, group]) => [
        clientId,
        error,
        group,
        groups.get(group)?.epoch,
      ]),
    },
  });
};
const engine = createScheduledAudio({
  serverId: config.serverId,
  privateKey: config.privateKey,
  name: config.name,
  admit: () => true,
  changed: notify,
  childStarted: (child) => {
    if (!child.pid) return;
    port.postMessage({ type: "child", pid: child.pid });
    child.once("close", () =>
      port.postMessage({ type: "childClosed", pid: child.pid })
    );
  },
  ffmpeg: async () => {
    const result = readFfmpegReply(await request("ffmpeg"));
    if (!result.path || result.leaseId === undefined)
      throw new Error(result.error ?? "FFmpeg unavailable");
    const { leaseId } = result;
    return {
      path: result.path,
      release: () => port.postMessage({ type: "ffmpegRelease", id: leaseId }),
    };
  },
  saveDelay: (id, delay) =>
    port.postMessage({ type: "delay", clientId: id, delay }),
  sourceFailed: (id, error) => {
    tickets.delete(id);
    port.postMessage({
      type: "sourceFailed",
      sourceId: id,
      epoch: registrations.get(id),
      error,
    });
  },
});
const uploads = new Map<string, WebSocket>();
const tickets = new Map<
  string,
  { ticket: string; epoch: string; expiresAt: number }
>();
const ticketMs = 10_000;
const takeTicket = (sourceId: string | null, ticket: string | null) => {
  if (!sourceId) return;
  const held = tickets.get(sourceId);
  if (!held || held.ticket !== ticket) return;
  tickets.delete(sourceId);
  return performance.now() < held.expiresAt ? held : undefined;
};
const groups = new Map<
  string,
  { epoch: string; group: ReturnType<typeof engine.group> }
>();
const server = createServer((_req, response) => response.writeHead(404).end());
const websocket = new WebSocketServer({
  noServer: true,
  maxPayload: 64 * 1024,
  perMessageDeflate: false,
});
server.on("upgrade", (req, socket, head) => {
  const url = req.url ? URL.parse(req.url, "http://localhost") : null;
  if (!url) return void socket.destroy();
  const sourceId = url.searchParams.get("source"),
    direct = takeTicket(sourceId, url.searchParams.get("ticket"));
  if (!direct && url.searchParams.get("secret") !== config.secret) {
    socket.destroy();
    return;
  }
  websocket.handleUpgrade(req, socket, head, (ws) => {
    ws.on("error", () => ws.terminate());
    if (sourceId) {
      const epoch = direct?.epoch ?? url.searchParams.get("epoch");
      if (
        !registrations.has(sourceId) ||
        epoch !== registrations.get(sourceId) ||
        uploads.has(sourceId)
      )
        return ws.close(1008, "Source upload is already owned or unavailable");
      uploads.set(sourceId, ws);
      ws.once("close", () => {
        if (uploads.get(sourceId) === ws) uploads.delete(sourceId);
      });
      acceptCaptureUpload(
        ws,
        (packet) =>
          uploads.get(sourceId) === ws && engine.writeSource(sourceId, packet),
        (reason) => {
          if (
            uploads.get(sourceId) === ws &&
            epoch === registrations.get(sourceId) &&
            registrations.has(sourceId)
          )
            engine.failSource(sourceId, reason);
        }
      );
      return;
    }
    const expected = url.searchParams.get("device");
    const timer = setTimeout(() => ws.terminate(), 10_000);
    ws.once("close", () => clearTimeout(timer));
    ws.once("message", (data, binary) => {
      clearTimeout(timer);
      ws.pause();
      void (async () => {
        const clientId = readHelloClientId(data, binary);
        const admitted =
          clientId &&
          (!expected || expected === clientId) &&
          (await request("admit", {
            clientId,
            loopback: url.searchParams.get("loopback") === "true",
          }));
        if (!clientId || !admitted || ws.readyState !== 1)
          return ws.terminate();
        engine.accept(ws, req, clientId);
        ws.emit("message", data, binary);
        ws.resume();
      })();
    });
  });
});
const handleGroupMessage = (message: Extract<ToWorker, { type: "group" }>) => {
  const id = message.group,
    epoch = message.epoch;
  if (message.method === "create") {
    groups.get(id)?.group.close();
    const group = engine.group(
      id,
      (state) => port.postMessage({ type: "state", group: id, epoch, state }),
      (source, error) =>
        port.postMessage({
          type: "logError",
          group: id,
          epoch,
          source,
          error,
        })
    );
    groups.set(id, { epoch, group });
    return;
  }
  const entry = groups.get(id);
  if (!entry || entry.epoch !== epoch) return;
  const { group } = entry;
  try {
    if (message.method === "members") group.members(message.args[0]);
    if (message.method === "screens") group.screens(message.args[0]);
    if (message.method === "send") group.send(message.args[0]);
    if (message.method === "duration")
      group.duration(message.args[0], message.args[1]);
  } catch (error) {
    group.broke(error);
  }
  if (message.method === "close") {
    group.close();
    groups.delete(message.group);
  }
};
const handleSourceMessage = (
  message: Extract<
    ToWorker,
    { type: "register" | "sourceMetadata" | "write" | "ticket" | "end" }
  >
) => {
  if (message.type === "register") {
    const { sourceId, epoch } = message;
    registrations.set(sourceId, epoch);
    engine.registerSource(sourceId, message.details);
    return;
  }
  if (
    !registrations.has(message.sourceId) ||
    registrations.get(message.sourceId) !== message.epoch
  )
    return;
  if (message.type === "sourceMetadata") engine.updateSource(message.details);
  else if (message.type === "write") {
    engine.writeSource(message.sourceId, message.packet);
    port.postMessage({
      type: "written",
      sourceId: message.sourceId,
      epoch: message.epoch,
      bytes: message.packet.pcm.byteLength,
    });
  } else if (message.type === "ticket")
    tickets.set(message.sourceId, {
      ticket: message.ticket,
      epoch: message.epoch,
      expiresAt: performance.now() + ticketMs,
    });
  else {
    registrations.delete(message.sourceId);
    tickets.delete(message.sourceId);
    const socket = uploads.get(message.sourceId);
    uploads.delete(message.sourceId);
    socket?.close();
    engine.endSource(message.sourceId);
  }
};
port.on("message", (message: ToWorker) => {
  if (message.type === "reply") {
    pending.get(message.id)?.(message.value);
    pending.delete(message.id);
    return;
  }
  if (message.type === "group") handleGroupMessage(message);
  else if (
    message.type === "register" ||
    message.type === "sourceMetadata" ||
    message.type === "write" ||
    message.type === "ticket" ||
    message.type === "end"
  )
    handleSourceMessage(message);
  else if (message.type === "drop") engine.drop(message.clientId);
  else if (message.type === "setDelay")
    engine.setDelay(message.clientId, message.delay);
  else if (message.type === "close") {
    for (const socket of websocket.clients) socket.terminate();
    void engine.close().then(() => server.close(() => port.close()));
  }
});
server.listen(0, "127.0.0.1", () => {
  const address = server.address();
  if (address && typeof address === "object")
    port.postMessage({ type: "ready", port: address.port });
});
