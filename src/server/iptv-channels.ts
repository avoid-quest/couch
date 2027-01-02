import type {
  GuideChannel,
  GuidePage,
  GuideProgram,
  GuideSource,
} from "../shared/iptv";
import type { PlaybackActor } from "../shared/protocol";
import { json } from "./devices";
import {
  GuideError,
  guideFetch,
  guideLimits,
  guideText,
  liveHlsPlaylist,
  type PrivateChannel,
} from "./iptv-feeds";
import { wrongMethod } from "./messages";
import { savedChannel } from "./saved-state";
import type { Database } from "./sqlite";

const publicChannel = ({
  streamUrl: _stream,
  logoUrl: _logo,
  ...channel
}: PrivateChannel): GuideChannel => channel;

const programSelect =
  "SELECT id, channel_id AS channelId, start, end, title, description FROM iptv_programs";

export type EnqueueChannel = (
  channel: GuideChannel,
  playNow: boolean,
  authorize: () => void,
  playedBy?: PlaybackActor,
  placement?: "next"
) => void;
type Asked = { req: Request; path: string; query: URLSearchParams };

export function createGuideChannels({
  db,
  fetch: request,
  shutdown,
  assertOpen,
  sources,
  enqueue,
}: {
  db: Database;
  fetch: typeof fetch;
  shutdown: AbortSignal;
  assertOpen: () => void;
  sources: () => GuideSource[];
  enqueue: EnqueueChannel;
}) {
  const logos = new Map<string, Promise<{ type: string; data: Uint8Array }>>();
  const channel = (id: string): PrivateChannel => {
    assertOpen();
    const row = db
      .query<{ data: string }, [string]>(
        "SELECT data FROM iptv_channels WHERE id = ?"
      )
      .get(id);
    if (!row)
      throw new GuideError("This channel is no longer in the guide.", 404);
    const saved = savedChannel(row.data);
    if (!saved) throw new GuideError("Refresh this channel's list.", 404);
    return saved;
  };
  const playing = (id: string, at: number) =>
    db
      .query<GuideProgram, [string, number, number]>(
        `${programSelect} WHERE channel_id = ? AND start <= ? AND end > ? ORDER BY start DESC LIMIT 1`
      )
      .get(id, at, at);
  async function logo(item: PrivateChannel, logoUrl: string) {
    const cached = db
      .query<{ type: string; data: Uint8Array }, [string, string]>(
        "SELECT type, data FROM iptv_logos WHERE id = ? AND url = ?"
      )
      .get(item.id, logoUrl);
    if (cached) return cached;
    let pending = logos.get(item.id);
    if (!pending) {
      if (logos.size >= 8)
        throw new GuideError("Artwork is busy. Try again shortly.", 503);
      pending = (async () => {
        const { bytes } = await guideFetch(
          logoUrl,
          256 * 1024,
          request,
          AbortSignal.any([shutdown, AbortSignal.timeout(5_000)])
        );
        const data = Buffer.from(bytes);
        const type = data
          .subarray(0, 8)
          .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
          ? "image/png"
          : data[0] === 255 && data[1] === 216 && data[2] === 255
            ? "image/jpeg"
            : data.toString("ascii", 0, 4) === "RIFF" &&
                data.toString("ascii", 8, 12) === "WEBP"
              ? "image/webp"
              : null;
        if (!type)
          throw new GuideError(
            "This logo is not a supported raster image.",
            415
          );
        assertOpen();
        if (channel(item.id).logoUrl !== logoUrl)
          throw new GuideError("The channel changed.", 409);
        db.query(
          "INSERT OR REPLACE INTO iptv_logos VALUES (?, ?, ?, ?, ?)"
        ).run(item.id, logoUrl, type, data, Date.now());
        while (
          db
            .query<{ size: number }, []>(
              "SELECT COALESCE(SUM(length(data)), 0) AS size FROM iptv_logos"
            )
            .one().size >
          16 * 1024 * 1024
        )
          db.exec(
            "DELETE FROM iptv_logos WHERE id = (SELECT id FROM iptv_logos ORDER BY updated_at LIMIT 1)"
          );
        return { type, data };
      })().finally(() => {
        logos.delete(item.id);
      });
      logos.set(item.id, pending);
    }
    return pending;
  }

  function programmeAt(id: string, at = Date.now()) {
    const now = playing(id, at);
    const next = db
      .query<{ start: number }, [string, number]>(
        "SELECT start FROM iptv_programs WHERE channel_id = ? AND start > ? ORDER BY start LIMIT 1"
      )
      .get(id, at);
    return { now, nextStart: next?.start };
  }

  function guide(query: URLSearchParams) {
    const q = guideText(query.get("q") ?? "", 100, true).toLocaleLowerCase();
    const group = guideText(query.get("group") ?? "", 200, true);
    const offset = Number(query.get("offset") ?? 0);
    if (
      !Number.isInteger(offset) ||
      offset < 0 ||
      offset > guideLimits.channels * guideLimits.sources
    )
      throw new GuideError("Invalid guide offset.");
    const at = Date.now();
    const all = db
      .query<{ data: string }, []>(
        "SELECT c.data FROM iptv_channels c JOIN iptv_sources s ON c.source_id = s.id ORDER BY s.name COLLATE NOCASE, s.id, c.position"
      )
      .all()
      .flatMap((row) => {
        const saved = savedChannel(row.data);
        return saved ? [publicChannel(saved)] : [];
      });
    const filtered = all.filter(
      (item) =>
        (!group || item.group === group) &&
        (!q || `${item.name} ${item.group}`.toLocaleLowerCase().includes(q))
    );
    const channels = filtered.slice(offset, offset + 50).map((item) => ({
      ...item,
      now: playing(item.id, at),
      next: db
        .query<GuideProgram, [string, number]>(
          `${programSelect} WHERE channel_id = ? AND start > ? ORDER BY start LIMIT 1`
        )
        .get(item.id, at),
    }));
    return json({
      channels,
      total: filtered.length,
      groups: [
        ...new Set(all.map((item) => item.group).filter(Boolean)),
      ].toSorted(),
      sources: sources(),
      at,
    } satisfies GuidePage);
  }

  async function capabilities(
    item: PrivateChannel,
    signal: AbortSignal,
    caller: () => void
  ) {
    let liveEdge: "reload" | null = null;
    try {
      const media = await guideFetch(
        item.streamUrl,
        512 * 1024,
        request,
        AbortSignal.any([signal, shutdown, AbortSignal.timeout(5_000)])
      );
      const text = Buffer.from(media.bytes).toString("utf8");
      if (
        liveHlsPlaylist(text, media.url) &&
        channel(item.id).streamUrl === item.streamUrl
      )
        liveEdge = "reload";
    } catch {}
    caller();
    return json({ liveEdge, catchup: null });
  }

  function programmes(item: PrivateChannel, query: URLSearchParams) {
    const start = Number(query.get("start") ?? Date.now());
    const end = Number(query.get("end") ?? start + 24 * 60 * 60_000);
    if (
      ![start, end].every(Number.isSafeInteger) ||
      start < 0 ||
      end <= start ||
      end - start > 7 * 24 * 60 * 60_000
    )
      throw new GuideError("Choose a guide range of at most seven days.");
    const programs = db
      .query<GuideProgram, [string, number, number]>(
        `${programSelect} WHERE channel_id = ? AND start < ? AND end > ? ORDER BY start LIMIT 501`
      )
      .all(item.id, end, start);
    return json({
      channel: publicChannel(item),
      programs: programs.slice(0, 500),
      truncated: programs.length > 500,
    });
  }

  async function picture(item: PrivateChannel, caller: () => void) {
    if (!item.logoUrl) throw new GuideError("This channel has no logo.", 404);
    const image = await logo(item, item.logoUrl);
    caller();
    return new Response(Buffer.from(image.data), {
      headers: {
        "Content-Type": image.type,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=300",
      },
    });
  }

  async function answer(
    { req, path, query }: Asked,
    caller: () => void,
    playedBy?: PlaybackActor
  ): Promise<Response | undefined> {
    if (path === "/api/iptv/guide")
      return req.method === "GET" ? guide(query) : wrongMethod("GET");
    const { channelId, part } =
      /^\/api\/iptv\/channels\/(?<channelId>[a-f0-9]{64})\/(?<part>programs|play|queue|next|logo|capabilities)$/u.exec(
        path
      )?.groups ?? {};
    if (!channelId) return;
    const item = channel(channelId);
    if (part === "play" || part === "queue" || part === "next") {
      if (req.method !== "POST") return wrongMethod("POST");
      caller();
      const current = channel(item.id);
      enqueue(
        publicChannel(current),
        part === "play",
        caller,
        playedBy,
        part === "next" ? "next" : undefined
      );
      return json({ ok: true });
    }
    if (req.method !== "GET") return wrongMethod("GET");
    if (part === "capabilities") return capabilities(item, req.signal, caller);
    return part === "programs"
      ? programmes(item, query)
      : picture(item, caller);
  }

  return { channel, programmeAt, answer };
}
