import { Predicate } from "effect";
import { SecureRandom } from "effect/crypto";
import { spawn } from "node:child_process";
import type { HeardIn, IdentifiedSong } from "../shared/identified-song";
import type { PlaybackActor } from "../shared/protocol";
import { openDatabase } from "./sqlite";
import { ControllerError, json } from "./devices";
import { useHelper } from "./helpers";
import { createPublicMediaProxy } from "./public-media-proxy";
import { recognizeSong, SongRecognitionError } from "./song-recognition";

const sampleSeconds = 12;
const sampleRate = 16_000;
const sampleLimit = 512 * 1024;
const sampleError = () => new SongRecognitionError("Couldn't listen to this. It may be protected.");

/** One of Core's signed relay addresses, which of its sound tracks plays, and from which second to listen. */
export type AudibleSource = { source: string; audioStream?: number; position?: number };
type Sample = { pcm: Buffer; sampledAt: number };

/** Read a short independent excerpt; this never changes what plays. */
export async function sampleSound(
  { source, audioStream = 0, position }: AudibleSource,
  signal: AbortSignal,
  {
    helper = useHelper,
    proxy: createProxy = createPublicMediaProxy,
  }: { helper?: typeof useHelper; proxy?: typeof createPublicMediaProxy } = {},
): Promise<Sample> {
  signal.throwIfAborted();
  // Provisioning is shared with playback and can outlive this request. Stop
  // waiting on cancel, and release a lease that arrives after we have left.
  const executable = await new Promise<Awaited<ReturnType<typeof useHelper>>>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    void helper("ffmpeg").then(
      (lease) => {
        signal.removeEventListener("abort", abort);
        if (signal.aborted) lease.release();
        else resolve(lease);
      },
      (error) => {
        signal.removeEventListener("abort", abort);
        reject(error);
      },
    );
    if (signal.aborted) abort();
  });
  let proxy: Awaited<ReturnType<typeof createPublicMediaProxy>> | undefined;
  try {
    signal.throwIfAborted();
    proxy = await createProxy(signal, source);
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
          proxy!.url,
          // Without it FFmpeg reads an MP3 from its beginning: 100 MB for the last minutes of a radio show.
          ...(position ? ["-fflags", "+fastseek", "-ss", String(position)] : []),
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
            http_proxy: proxy!.url,
            https_proxy: proxy!.url,
            HTTP_PROXY: proxy!.url,
            HTTPS_PROXY: proxy!.url,
            all_proxy: "",
            ALL_PROXY: "",
            no_proxy: "",
            NO_PROXY: "",
          },
        },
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
        if (signal.aborted) reject(signal.reason);
        else if (failure || code !== 0 || size < sampleRate * 2 || size % 2)
          reject(failure ?? sampleError());
        else resolve(Buffer.concat(chunks));
      });
    });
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
    authorize: () => void,
  ) => () => void;
  playing: (
    playbackId: string,
    signal: AbortSignal,
  ) => Promise<{ sound: Omit<AudibleSource, "position">; heardIn: HeardIn }>;
  signal: AbortSignal;
  sample?: (sound: AudibleSource, signal: AbortSignal) => Promise<Sample>;
  recognize?: typeof recognizeSong;
}) {
  const db = openDatabase(databasePath, { timeout: 2_000 });
  // Named when only stations could be identified. What anything was heard in is still kept as a `station`, so that a
  // Couch from then reads its songs, too.
  db.exec(
    "CREATE TABLE IF NOT EXISTS radio_recognitions (id TEXT PRIMARY KEY, sampledAt INTEGER NOT NULL, entry TEXT NOT NULL)",
  );
  const kept = ({ heardIn: { title, ...place }, ...found }: IdentifiedSong) => ({
    ...found,
    ...place,
    station: { id: "", name: title },
  });
  const read = (row: string): IdentifiedSong => {
    const { station, programme, mediaId, position, ...found } = JSON.parse(row) as ReturnType<
      typeof kept
    >;
    return { ...found, heardIn: { title: station.name, programme, mediaId, position } };
  };
  // Manual requests only. One decoder/recognizer at a time bounds Core's work.
  let busy = false;
  return {
    close: () => db.close(),
    async handle(
      request: Request,
      authorize: () => void,
      requestedBy: PlaybackActor,
    ): Promise<Response> {
      let acquired = false;
      const signal = AbortSignal.any([request.signal, shutdown, AbortSignal.timeout(45_000)]);
      try {
        authorize();
        if (request.method === "GET") {
          const items = db
            .query<{ entry: string }, []>(
              "SELECT entry FROM radio_recognitions ORDER BY sampledAt DESC, id DESC",
            )
            .all()
            .flatMap((row) => {
              try {
                return [read(row.entry)];
              } catch (error) {
                console.error("An identified song couldn't be read", error);
                return [];
              }
            });
          return json({ items });
        }
        if (request.method !== "POST")
          return new Response(null, { status: 405, headers: { Allow: "GET, POST" } });
        if (
          request.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase() !==
          "application/json"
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
          throw new SongRecognitionError("Choose what plays to identify its song.", 400);
        authorize = authorizePlayback(body.playbackId, requestedBy, authorize);
        authorize();
        const requester = { ...requestedBy };
        if (busy)
          return json({ error: "A song is already being identified. Try again shortly." }, 429);
        busy = acquired = true;
        const { sound, heardIn } = await playing(body.playbackId, signal);
        signal.throwIfAborted();
        authorize();
        const { pcm, sampledAt } = await sample({ ...sound, position: heardIn.position }, signal);
        signal.throwIfAborted();
        authorize();
        const track = await recognize(pcm, signal, undefined, authorize);
        signal.throwIfAborted();
        authorize();
        const entry: IdentifiedSong = {
          id: SecureRandom.uuidV4Unsafe(),
          track,
          sampledAt,
          heardIn,
          requestedBy: requester,
        };
        db.query("INSERT INTO radio_recognitions (id, sampledAt, entry) VALUES (?, ?, ?)").run(
          entry.id,
          sampledAt,
          JSON.stringify(kept(entry)),
        );
        onChange();
        return json(entry);
      } catch (caught) {
        let error = caught;
        try {
          authorize();
        } catch (rejected) {
          error = rejected;
        }
        if (error instanceof ControllerError || error instanceof SongRecognitionError)
          return json({ error: error.message }, error.status);
        if (signal.aborted)
          return json(
            {
              error:
                signal.reason?.name === "TimeoutError"
                  ? "That took too long. Try again."
                  : "Canceled.",
            },
            signal.reason?.name === "TimeoutError" ? 504 : 499,
          );
        return json(
          {
            error:
              request.method === "GET"
                ? "Couldn't read your identified songs. Try again."
                : "Couldn't identify this song. Try again.",
          },
          502,
        );
      } finally {
        if (acquired) busy = false;
      }
    },
  };
}
