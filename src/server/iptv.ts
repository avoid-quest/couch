import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { parseHlsManifest } from "@avoid.quest/sources";
import { Predicate } from "effect";
import { constVoid } from "effect/Function";

import type { DeviceIdentity } from "../shared/devices";
import type { PlaybackActor } from "../shared/protocol";
import { json } from "./devices";
import { takeHelper as leaseHelper } from "./helpers";
import { hlsPreview } from "./hls-preview";
import { createGuideChannels, type EnqueueChannel } from "./iptv-channels";
import { GuideError, guideFetch, liveHlsPlaylist } from "./iptv-feeds";
import { createGuideSources } from "./iptv-sources";
import { ADMIN_ONLY } from "./messages";
import { openDatabase } from "./sqlite";

const exec = promisify(execFile);
const linux = process.platform === "linux";
async function probed(ffmpeg: string, url: string, signal: AbortSignal) {
  try {
    const { stderr } = await exec(
      ffmpeg,
      [
        "-hide_banner",
        "-nostdin",
        "-protocol_whitelist",
        "http,https,tcp,tls",
        "-probesize",
        "1000000",
        "-analyzeduration",
        "3000000",
        "-i",
        url,
      ],
      { timeout: 10_000, signal }
    );
    return stderr;
  } catch (error) {
    return Predicate.hasProperty(error, "stderr") ? String(error.stderr) : "";
  }
}

async function transport(
  url: string,
  signal: AbortSignal,
  hevc: boolean
): Promise<{ mpegts?: true; mpv?: true; hostMpv?: true }> {
  const ffmpeg = await leaseHelper("ffmpeg");
  const probe = await probed(ffmpeg.path, url, signal).finally(() =>
    ffmpeg.release()
  );
  signal.throwIfAborted();
  if (!/^Input #0, mpegts\b/mu.test(probe)) return {};
  const hostMpv = linux && /Stream #.*: Video: hevc\b/u.test(probe);
  const mpv =
    /Stream #.*: (?:Video: mpeg[12]video|Audio: (?:ac3|eac3|mp2)\b)/u.test(
      probe
    ) ||
    (hevc && hostMpv);
  return {
    mpegts: true,
    ...(mpv ? { mpv: true } : {}),
    ...(hostMpv ? { hostMpv: true } : {}),
  };
}

export function mpvPlaylist(text: string, hevc = linux) {
  const manifest = parseHlsManifest(text);
  const variants =
    manifest.kind === "master"
      ? manifest.variants.map(({ codecs }) => codecs?.toLowerCase())
      : [];
  return (
    variants.length > 0 &&
    variants.every(
      (codecs) =>
        codecs !== undefined &&
        (/\bmp4v\.6[0-5a]\b/u.test(codecs) ||
          (/\b[ae]c-3\b/u.test(codecs) && !/\bmp4a\./u.test(codecs)) ||
          (hevc && /\b(?:hvc1|hev1)\./u.test(codecs)))
    )
  );
}

type Identity = () => DeviceIdentity | null;
export function createGuide({
  databasePath,
  fetch: request = globalThis.fetch,
  onChange = constVoid,
  onSourcesChanged = constVoid,
  enqueue = constVoid,
}: {
  databasePath: string;
  fetch?: typeof fetch;
  onChange?: () => void;
  onSourcesChanged?: (channelIds: string[]) => void;
  enqueue?: EnqueueChannel;
}) {
  const db = openDatabase(databasePath, { timeout: 2_000 });
  db.exec(`
    CREATE TABLE IF NOT EXISTS iptv_sources (id TEXT PRIMARY KEY, name TEXT NOT NULL, playlist_url TEXT NOT NULL, guide_url TEXT NOT NULL, updated_at INTEGER, error TEXT);
    CREATE TABLE IF NOT EXISTS iptv_channels (id TEXT PRIMARY KEY, source_id TEXT NOT NULL, position INTEGER NOT NULL, data TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS iptv_channel_order ON iptv_channels(source_id, position);
    CREATE TABLE IF NOT EXISTS iptv_programs (id TEXT PRIMARY KEY, channel_id TEXT NOT NULL, start INTEGER NOT NULL, end INTEGER NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS iptv_program_order ON iptv_programs(channel_id, start);
    CREATE TABLE IF NOT EXISTS iptv_logos (id TEXT PRIMARY KEY, url TEXT NOT NULL, type TEXT NOT NULL, data BLOB NOT NULL, updated_at INTEGER NOT NULL);
  `);
  const shutdown = new AbortController();
  let closed = false;
  const assertOpen = () => {
    if (closed) throw new GuideError("The guide is closing.", 503);
  };
  const { sources, answer: answerSources } = createGuideSources({
    db,
    fetch: request,
    shutdown: shutdown.signal,
    assertOpen,
    onChange,
    onSourcesChanged,
  });
  const {
    channel,
    programmeAt,
    answer: answerChannels,
  } = createGuideChannels({
    db,
    fetch: request,
    shutdown: shutdown.signal,
    assertOpen,
    sources,
    enqueue,
  });

  return {
    sources,
    programmeAt,
    async getPlayable(id: string, signal: AbortSignal, hostOutput: boolean) {
      const item = channel(id);
      signal.throwIfAborted();
      if (!new URL(item.streamUrl).pathname.toLowerCase().endsWith(".m3u8"))
        return {
          source: item.streamUrl,
          ...(await transport(
            item.streamUrl,
            AbortSignal.any([signal, shutdown.signal]),
            linux && hostOutput
          )),
        };
      let eventStart = false,
        mpv = false,
        hostMpv = false;
      let preview: ReturnType<typeof hlsPreview>;
      try {
        const media = await guideFetch(
          item.streamUrl,
          512 * 1024,
          request,
          AbortSignal.any([signal, shutdown.signal, AbortSignal.timeout(5_000)])
        );
        const text = Buffer.from(media.bytes).toString("utf8");
        preview = hlsPreview(media.url, text);
        eventStart =
          liveHlsPlaylist(text, media.url) &&
          /^#EXT-X-PLAYLIST-TYPE:EVENT\r?$/mu.test(text);
        mpv = mpvPlaylist(text, linux && hostOutput);
        hostMpv = linux && mpvPlaylist(text, true);
      } catch {}
      signal.throwIfAborted();
      shutdown.signal.throwIfAborted();
      if (channel(id).streamUrl !== item.streamUrl)
        throw new GuideError("The channel changed. Play it again.", 409);
      return {
        source: item.streamUrl,
        ...(preview ? { preview } : {}),
        ...(eventStart ? { eventStart: true } : {}),
        ...(mpv ? { mpv: true } : {}),
        ...(hostMpv ? { hostMpv: true } : {}),
      };
    },
    async handle(
      req: Request,
      identity: Identity,
      playedBy?: PlaybackActor
    ): Promise<Response> {
      const caller = () => {
        assertOpen();
        const value = identity();
        if (!value) throw new GuideError("Pair this device first.", 401);
        return value;
      };
      const administrator = () => {
        if (caller().authority === "controller")
          throw new GuideError(ADMIN_ONLY, 403);
      };
      try {
        caller();
        const { pathname: path, searchParams: query } = new URL(req.url);
        const answer =
          (await answerSources(req, path, administrator)) ??
          (await answerChannels({ req, path, query }, caller, playedBy));
        return answer ?? json({ error: "Not found." }, 404);
      } catch (error) {
        return json(
          {
            error:
              error instanceof GuideError
                ? error.message
                : "Couch couldn't do that. Try again.",
          },
          error instanceof GuideError ? error.status : 500
        );
      }
    },
    close() {
      if (closed) return;
      closed = true;
      shutdown.abort();
      db.close();
    },
  };
}
