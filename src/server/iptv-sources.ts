import { Predicate } from "effect";
import { SecureRandom } from "effect/crypto";

import type { GuideSource } from "../shared/iptv";
import { json } from "./devices";
import {
  boundedBytes,
  GuideError,
  guideFetch,
  guideLimits,
  guideText,
  guideUrl,
  parseGuideChannels,
  parseGuidePrograms,
} from "./iptv-feeds";
import { wrongMethod } from "./messages";
import { savedChannel } from "./saved-state";
import type { Database } from "./sqlite";

type Definition = {
  id: string;
  name: string;
  playlistUrl: string;
  guideUrl: string;
};

export function createGuideSources({
  db,
  fetch: request,
  shutdown,
  assertOpen,
  onChange,
  onSourcesChanged,
}: {
  db: Database;
  fetch: typeof fetch;
  shutdown: AbortSignal;
  assertOpen: () => void;
  onChange: () => void;
  onSourcesChanged: (channelIds: string[]) => void;
}) {
  const refreshes = new Map<string, AbortController>();
  const sources = () =>
    db
      .query<
        Omit<GuideSource, "hasGuide"> & { hasGuide: number },
        []
      >(`SELECT s.id, s.name, s.updated_at AS updatedAt, s.error, s.guide_url <> '' AS hasGuide,
    (SELECT COUNT(*) FROM iptv_channels c WHERE c.source_id = s.id) AS channelCount,
    (SELECT COUNT(*) FROM iptv_programs p JOIN iptv_channels c ON p.channel_id = c.id WHERE c.source_id = s.id) AS programCount
    FROM iptv_sources s ORDER BY s.name COLLATE NOCASE, s.id`)
      .all()
      .map((source) => ({ ...source, hasGuide: !!source.hasGuide }));
  const definition = (id: string) => {
    const source = db
      .query<Definition, [string]>(
        "SELECT id, name, playlist_url AS playlistUrl, guide_url AS guideUrl FROM iptv_sources WHERE id = ?"
      )
      .get(id);
    if (!source) throw new GuideError("That source is gone.", 404);
    return source;
  };
  function publishSourcesChanged(ids: string[]) {
    try {
      onSourcesChanged(ids);
    } catch {}
    onChange();
  }

  async function refresh(
    source: Definition,
    guard: () => void,
    signal: AbortSignal,
    replacing = false
  ) {
    assertOpen();
    guard();
    refreshes.get(source.id)?.abort();
    const controller = new AbortController();
    refreshes.set(source.id, controller);
    const combined = AbortSignal.any([
      controller.signal,
      shutdown,
      signal,
      AbortSignal.timeout(20_000),
    ]);
    let changed: string[], skipped: { headers: number; duplicates: number };
    try {
      const playlist = await guideFetch(
        source.playlistUrl,
        guideLimits.playlistBytes,
        request,
        combined
      );
      const parsed = parseGuideChannels(
          Buffer.from(playlist.bytes).toString("utf8"),
          source.id,
          playlist.url
        ),
        channels = parsed.channels;
      skipped = parsed.skipped;
      const guide = source.guideUrl
        ? await guideFetch(
            source.guideUrl,
            guideLimits.xmlBytes,
            request,
            combined
          )
        : null;
      const programs = guide
        ? parseGuidePrograms(
            Buffer.from(guide.bytes).toString("utf8"),
            channels
          )
        : [];
      assertOpen();
      combined.throwIfAborted();
      guard();
      const previous = db
        .query<{ data: string }, [string]>(
          "SELECT data FROM iptv_channels WHERE source_id = ?"
        )
        .all(source.id)
        .flatMap((row) => savedChannel(row.data) ?? []);
      const currentUrls = new Map(
        channels.map((item) => [item.id, item.streamUrl])
      );
      changed = previous
        .filter((item) => currentUrls.get(item.id) !== item.streamUrl)
        .map((item) => item.id);
      db.transaction(() => {
        guard();
        if (
          !db
            .query("SELECT id FROM iptv_sources WHERE id = ?")
            .get(source.id) &&
          sources().length >= guideLimits.sources
        )
          throw new GuideError(
            "Up to eight sources fit. Remove one first.",
            409
          );
        db.query(
          "INSERT INTO iptv_sources VALUES (?, ?, ?, ?, ?, NULL) ON CONFLICT(id) DO UPDATE SET name=excluded.name, playlist_url=excluded.playlist_url, guide_url=excluded.guide_url, updated_at=excluded.updated_at, error=NULL"
        ).run(
          source.id,
          source.name,
          source.playlistUrl,
          source.guideUrl,
          Date.now()
        );
        db.query(
          "DELETE FROM iptv_programs WHERE channel_id IN (SELECT id FROM iptv_channels WHERE source_id = ?)"
        ).run(source.id);
        db.query("DELETE FROM iptv_channels WHERE source_id = ?").run(
          source.id
        );
        const insertChannel = db.query(
          "INSERT INTO iptv_channels VALUES (?, ?, ?, ?)"
        );
        for (const [index, item] of channels.entries())
          insertChannel.run(item.id, source.id, index, JSON.stringify(item));
        const insertProgram = db.query(
          "INSERT INTO iptv_programs VALUES (?, ?, ?, ?, ?, ?)"
        );
        for (const item of programs)
          insertProgram.run(
            item.id,
            item.channelId,
            item.start,
            item.end,
            item.title,
            item.description
          );
        db.exec(
          "DELETE FROM iptv_logos WHERE NOT EXISTS (SELECT 1 FROM iptv_channels c WHERE c.id = iptv_logos.id AND json_extract(c.data, '$.logoUrl') = iptv_logos.url)"
        );
      })();
    } catch (error) {
      assertOpen();
      guard();
      if (controller.signal.aborted || signal.aborted)
        throw new GuideError("Another refresh started.", 409);
      const kept = db
        .query("SELECT 1 FROM iptv_channels WHERE source_id = ? LIMIT 1")
        .get(source.id)
        ? " The channels you had are still there."
        : "";
      const message = `${error instanceof GuideError ? error.message : "Couldn't load this list."}${kept}`;
      if (!replacing) {
        db.query("UPDATE iptv_sources SET error = ? WHERE id = ?").run(
          message,
          source.id
        );
        onChange();
      }
      if (error instanceof GuideError && error.status === 409) throw error;
      throw new GuideError(message, 502);
    } finally {
      if (refreshes.get(source.id) === controller) refreshes.delete(source.id);
    }
    publishSourcesChanged(changed);
    const saved = sources().find((item) => item.id === source.id);
    if (!saved) throw new GuideError("That source is gone.", 404);
    return { source: saved, skipped };
  }

  async function body(req: Request): Promise<Record<string, unknown>> {
    if (
      req.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !==
      "application/json"
    )
      throw new GuideError("Send a JSON object.", 415);
    const bytes = await boundedBytes(
      new Response(req.body, { headers: req.headers }),
      12_000,
      AbortSignal.any([req.signal, shutdown, AbortSignal.timeout(10_000)])
    );
    let value: unknown;
    try {
      value = JSON.parse(Buffer.from(bytes).toString());
    } catch {
      throw new GuideError("Send a JSON object.");
    }
    if (!Predicate.isObject(value)) throw new GuideError("Send a JSON object.");
    return value;
  }

  async function add(req: Request, administrator: () => void) {
    administrator();
    const value = await body(req);
    administrator();
    if (sources().length >= guideLimits.sources)
      throw new GuideError("Up to eight sources fit. Remove one first.", 409);
    const source = {
      id: SecureRandom.uuidV4Unsafe(),
      name: guideText(value.name, 100),
      playlistUrl: guideUrl(value.playlistUrl),
      guideUrl:
        value.guideUrl === undefined || value.guideUrl === ""
          ? ""
          : guideUrl(value.guideUrl),
    };
    return json(await refresh(source, administrator, req.signal, true), 201);
  }

  function remove(source: Definition, administrator: () => void) {
    refreshes.get(source.id)?.abort();
    const removed = db
      .query<{ id: string }, [string]>(
        "SELECT id FROM iptv_channels WHERE source_id = ?"
      )
      .all(source.id)
      .map((item) => item.id);
    db.transaction(() => {
      administrator();
      db.query(
        "DELETE FROM iptv_programs WHERE channel_id IN (SELECT id FROM iptv_channels WHERE source_id = ?)"
      ).run(source.id);
      db.query(
        "DELETE FROM iptv_logos WHERE id IN (SELECT id FROM iptv_channels WHERE source_id = ?)"
      ).run(source.id);
      db.query("DELETE FROM iptv_channels WHERE source_id = ?").run(source.id);
      db.query("DELETE FROM iptv_sources WHERE id = ?").run(source.id);
    })();
    publishSourcesChanged(removed);
    return new Response(null, { status: 204 });
  }

  async function change(
    req: Request,
    source: Definition,
    administrator: () => void
  ) {
    const value = await body(req);
    administrator();
    definition(source.id);
    return json(
      await refresh(
        {
          id: source.id,
          name: guideText(value.name, 100),
          playlistUrl:
            value.playlistUrl === undefined || value.playlistUrl === ""
              ? source.playlistUrl
              : guideUrl(value.playlistUrl),
          guideUrl:
            value.guideUrl === null
              ? ""
              : value.guideUrl === undefined || value.guideUrl === ""
                ? source.guideUrl
                : guideUrl(value.guideUrl),
        },
        administrator,
        req.signal,
        true
      )
    );
  }

  async function answer(
    req: Request,
    path: string,
    administrator: () => void
  ): Promise<Response | undefined> {
    if (path === "/api/iptv/sources") {
      if (req.method === "GET") return json({ sources: sources() });
      if (req.method !== "POST") return wrongMethod("GET, POST");
      return add(req, administrator);
    }
    const { sourceId, refreshing } =
      /^\/api\/iptv\/sources\/(?<sourceId>[\w-]{1,80})(?<refreshing>\/refresh)?$/u.exec(
        path
      )?.groups ?? {};
    if (!sourceId) return;
    if (
      !["POST", "DELETE"].includes(req.method) ||
      (refreshing && req.method !== "POST")
    )
      return wrongMethod(refreshing ? "POST" : "POST, DELETE");
    administrator();
    const source = definition(sourceId);
    if (req.method === "DELETE") return remove(source, administrator);
    if (refreshing)
      return json(await refresh(source, administrator, req.signal));
    return change(req, source, administrator);
  }

  return { sources, answer };
}
