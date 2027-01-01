import { spawn } from "node:child_process";

import { Predicate } from "effect";
import { SecureRandom } from "effect/crypto";

import type { HeardIn, IdentifiedSong } from "../shared/identified-song";
import type { PlaybackActor } from "../shared/protocol";
import { ControllerError, json } from "./devices";
import { useHelper } from "./helpers";
import { logFailure } from "./log";
import { orAborted } from "./or-aborted";
import { createPublicMediaProxy } from "./public-media-proxy";
import { isActor, savedJson } from "./saved-state";
import { recognizeSong, SongRecognitionError } from "./song-recognition";
import { openDatabase } from "./sqlite";

const sampleSeconds = 12;
const sampleRate = 16_000;
const sampleLimit = 512 * 1024;
const sampleError = () =>
  new SongRecognitionError("Couldn't listen to this. It may be protected.");

export type AudibleSource = {
  source: string;
  audioStream?: number;
  position?: number;
};
const isTimeout = (reason: unknown) =>
  reason instanceof DOMException && reason.name === "TimeoutError";
const isOptional = (value: unknown, type: "string" | "number") =>
  value === undefined || typeof value === type;
type Sample = { pcm: Buffer; sampledAt: number };

async function leased(
  lease: ReturnType<typeof useHelper>,
  signal: AbortSignal
) {
  try {
    return await orAborted(lease, signal);
  } catch (error) {
    void lease.then((unused) => unused.release()).catch(() => null);
    throw error;
  }
}

export async function sampleSound(
  { source, audioStream = 0, position }: AudibleSource,
  signal: AbortSignal,
  {
    helper = useHelper,
    proxy: createProxy = createPublicMediaProxy,
  }: { helper?: typeof useHelper; proxy?: typeof createPublicMediaProxy } = {}
): Promise<Sample> {
  signal.throwIfAborted();
  const executable = await leased(helper("ffmpeg"), signal);
  let proxy: Awaited<ReturnType<typeof createPublicMediaProxy>> | undefined;
  try {
    signal.throwIfAborted();
    proxy = await createProxy(signal, source);
    const { url: proxyUrl } = proxy;
    signal.throwIfAborted();
    const sampledAt = Date.now();
    const pcm = await new Promise<Buffer>((resolve, reject) => {
      const child = spawn(
        executable.path,
        [
          "-hide_banner",
          "-nostdin",
          "-nostats",
          "-loglevel",
          "error",
          "-protocol_whitelist",
          "http,https,tcp,tls,crypto,httpproxy",
          "-format_whitelist",
          "aac,ac3,aiff,ape,asf,flac,flv,hls,matroska,webm,mov,mp3,mpeg,mpegts,ogg,wav,wv",
          "-rw_timeout",
          "10000000",
          "-http_proxy",
          proxyUrl,
          ...(position
            ? ["-fflags", "+fastseek", "-ss", String(position)]
            : []),
          "-i",
          source,
          "-map",
          `0:a:${audioStream}`,
          "-vn",
          "-sn",
          "-dn",
          "-t",
          String(sampleSeconds),
          "-ac",
          "1",
          "-ar",
          String(sampleRate),
          "-c:a",
          "pcm_s16le",
          "-f",
          "s16le",
          "pipe:1",
        ],
        {
          stdio: ["ignore", "pipe", "ignore"],
          env: {
            ...process.env,
            http_proxy: proxyUrl,
            https_proxy: proxyUrl,
            HTTP_PROXY: proxyUrl,
            HTTPS_PROXY: proxyUrl,
            all_proxy: "",
            ALL_PROXY: "",
            no_proxy: "",
            NO_PROXY: "",
          },
        }
      );
      const chunks: Buffer[] = [];
      let size = 0,
        failure: Error | undefined;
      const abort = () => {
        child.kill("SIGKILL");
      };
      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted) abort();
      child.stdout.on("data", (chunk: Buffer) => {
        if (failure) return;
        size += chunk.length;
        if (size > sampleLimit) {
          failure = sampleError();
          child.kill("SIGKILL");
        } else chunks.push(chunk);
      });
      child.once("error", () => {
        failure = sampleError();
      });
      child.once("close", (code) => {
        signal.removeEventListener("abort", abort);
        if (failure || code !== 0 || size < sampleRate * 2 || size % 2)
          reject(failure ?? sampleError());
        else resolve(Buffer.concat(chunks));
      });
    }).finally(() => signal.throwIfAborted());
    return { pcm: pcm.subarray(0, sampleSeconds * sampleRate * 2), sampledAt };
  } finally {
    executable.release();
    await proxy?.close();
  }
}

export function createSongIdentification({
  databasePath,
  onChange,
  authorizePlayback,
  playing,
  signal: shutdown,
  sample = sampleSound,
  recognize = recognizeSong,
}: {
  databasePath: string;
  onChange: () => void;
  authorizePlayback: (
    playbackId: string,
    actor: PlaybackActor,
    authorize: () => void
  ) => () => void;
  playing: (
    playbackId: string,
    signal: AbortSignal
  ) => Promise<{ sound: Omit<AudibleSource, "position">; heardIn: HeardIn }>;
  signal: AbortSignal;
  sample?: (sound: AudibleSource, signal: AbortSignal) => Promise<Sample>;
  recognize?: typeof recognizeSong;
}) {
  const db = openDatabase(databasePath, { timeout: 2_000 });
  db.exec(
    "CREATE TABLE IF NOT EXISTS radio_recognitions (id TEXT PRIMARY KEY, sampledAt INTEGER NOT NULL, entry TEXT NOT NULL)"
  );
  const kept = ({
    heardIn: { title, ...place },
    ...found
  }: IdentifiedSong) => ({
    ...found,
    ...place,
    station: { id: "", name: title },
  });
  const isKept = (value: unknown): value is ReturnType<typeof kept> =>
    Predicate.isObject(value) &&
    typeof value.id === "string" &&
    typeof value.sampledAt === "number" &&
    (value.track === null ||
      (Predicate.isObject(value.track) &&
        typeof value.track.title === "string")) &&
    isOptional(value.programme, "string") &&
    isOptional(value.mediaId, "string") &&
    isOptional(value.position, "number") &&
    Predicate.isObject(value.station) &&
    typeof value.station.name === "string" &&
    isActor(value.requestedBy);
  const read = (row: string): IdentifiedSong => {
    const value = savedJson(row);
    if (!isKept(value)) throw new Error("It isn't a song Couch identified.");
    const { station, programme, mediaId, position, ...found } = value;
    return {
      ...found,
      heardIn: { title: station.name, programme, mediaId, position },
    };
  };
  let busy = false;
  return {
    close: () => db.close(),
    async handle(
      request: Request,
      authorize: () => void,
      requestedBy: PlaybackActor
    ): Promise<Response> {
      let acquired = false;
      let allow = authorize;
      const signal = AbortSignal.any([
        request.signal,
        shutdown,
        AbortSignal.timeout(45_000),
      ]);
      try {
        authorize();
        if (request.method === "GET") {
          const items = db
            .query<{ entry: string }, []>(
              "SELECT entry FROM radio_recognitions ORDER BY sampledAt DESC, id DESC"
            )
            .all()
            .flatMap((row) => {
              try {
                return [read(row.entry)];
              } catch (error) {
                logFailure("An identified song couldn't be read", error);
                return [];
              }
            });
          return json({ items });
        }
        if (request.method !== "POST")
          return new Response(null, {
            status: 405,
            headers: { Allow: "GET, POST" },
          });
        if (
          request.headers
            .get("Content-Type")
            ?.split(";")[0]
            ?.trim()
            .toLowerCase() !== "application/json"
        )
          throw new SongRecognitionError("Send a JSON object.", 415);
        const body: unknown = await request.json().catch(() => {
          throw new SongRecognitionError("Invalid JSON body.", 400);
        });
        authorize();
        if (
          !Predicate.isObject(body) ||
          Object.keys(body).length !== 1 ||
          typeof body.playbackId !== "string"
        )
          throw new SongRecognitionError(
            "Choose what plays to identify its song.",
            400
          );
        allow = authorizePlayback(body.playbackId, requestedBy, authorize);
        allow();
        const requester = { ...requestedBy };
        if (busy)
          return json(
            { error: "A song is already being identified. Try again shortly." },
            429
          );
        busy = acquired = true;
        const { sound, heardIn } = await playing(body.playbackId, signal);
        signal.throwIfAborted();
        allow();
        const { pcm, sampledAt } = await sample(
          { ...sound, position: heardIn.position },
          signal
        );
        signal.throwIfAborted();
        allow();
        const track = await recognize(pcm, signal, undefined, allow);
        signal.throwIfAborted();
        allow();
        const entry: IdentifiedSong = {
          id: SecureRandom.uuidV4Unsafe(),
          track,
          sampledAt,
          heardIn,
          requestedBy: requester,
        };
        db.query(
          "INSERT INTO radio_recognitions (id, sampledAt, entry) VALUES (?, ?, ?)"
        ).run(entry.id, sampledAt, JSON.stringify(kept(entry)));
        onChange();
        return json(entry);
      } catch (caught) {
        let error = caught;
        try {
          allow();
        } catch (rejected) {
          error = rejected;
        }
        if (
          error instanceof ControllerError ||
          error instanceof SongRecognitionError
        )
          return json({ error: error.message }, error.status);
        if (signal.aborted)
          return isTimeout(signal.reason)
            ? json({ error: "That took too long. Try again." }, 504)
            : json({ error: "Canceled." }, 499);
        return json(
          {
            error:
              request.method === "GET"
                ? "Couldn't read your identified songs. Try again."
                : "Couldn't identify this song. Try again.",
          },
          502
        );
      } finally {
        if (acquired) busy = false;
      }
    },
  };
}
