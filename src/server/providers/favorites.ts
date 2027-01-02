import { Predicate } from "effect";

import type {
  ProviderId,
  ProviderItem,
  ProviderPage,
} from "../../shared/providers";
import { methodNotAllowed } from "../messages";
import { takeRows, type Take } from "../saved";
import { placesIn, topPlace } from "../saved-order";
import type { Database } from "../sqlite";
import { ProviderError, providerItemId } from "./http";
import { savedItem } from "./saved-item";
import type { liveTwitchChannels } from "./twitch";
import { youtubeChannelTitle } from "./youtube";

export function createFavorites({
  db,
  shutdown,
  assertOpen,
  onChange,
  liveChannels,
}: {
  db: Database;
  shutdown: AbortSignal;
  assertOpen: () => void;
  onChange: () => void;
  liveChannels: typeof liveTwitchChannels;
}) {
  let asked: { key: string; expires: number } | null = null;
  let channels: Awaited<ReturnType<typeof liveChannels>> = new Map();
  function liveNow(items: ProviderItem[]) {
    const key = JSON.stringify(
      items
        .filter((item) => item.provider === "twitch" && item.kind === "channel")
        .map((item) => item.url)
        .toSorted()
    );
    if (key === "[]") return items;
    if (asked?.key !== key || asked.expires < Date.now()) {
      asked = { key, expires: Date.now() + 20_000 };
      void liveChannels(
        items,
        AbortSignal.any([AbortSignal.timeout(3_000), shutdown])
      )
        .catch((): typeof channels => new Map())
        .then((now) => {
          if (
            shutdown.aborted ||
            JSON.stringify([...now]) === JSON.stringify([...channels])
          )
            return;
          channels = now;
          onChange();
        });
    }
    return items.map((item) =>
      item.provider === "twitch" && channels.has(item.url)
        ? { ...item, ...channels.get(item.url) }
        : item
    );
  }
  function normalizeChannel(
    provider: ProviderId,
    url: string,
    page: ProviderPage
  ) {
    const resolved = page.item;
    if (
      provider !== "youtube" ||
      !url ||
      resolved?.provider !== "youtube" ||
      resolved.kind !== "channel" ||
      !/^https:\/\/www\.youtube\.com\/channel\/UC[A-Za-z0-9_-]{22}$/u.test(
        resolved.url
      )
    )
      return;
    const id = providerItemId(provider, url);
    const row = db
      .query<{ item: string; position: number }, [string]>(
        "SELECT item, position FROM provider_favorites WHERE id = ?"
      )
      .get(id);
    if (!row) return;
    let previous: ProviderItem;
    try {
      previous = savedItem(JSON.parse(row.item));
    } catch {
      return;
    }
    if (previous.provider !== "youtube" || previous.kind !== "channel") return;
    const canonical = savedItem(resolved);
    const other =
      canonical.id === id
        ? null
        : db
            .query<{ item: string }, [string]>(
              "SELECT item FROM provider_favorites WHERE id = ?"
            )
            .get(canonical.id);
    let existing: ProviderItem | undefined;
    try {
      if (other) existing = savedItem(JSON.parse(other.item));
    } catch {}
    const title = youtubeChannelTitle(
      [previous.url, canonical.url],
      previous.title,
      canonical.title
    );
    const item = savedItem({
      ...canonical,
      ...previous,
      ...existing,
      url: canonical.url,
      title: existing
        ? youtubeChannelTitle(existing.url, existing.title, title)
        : title,
    });
    if (item.id === id && item.title === previous.title) return;
    db.transaction(() => {
      if (item.id !== id)
        db.query("DELETE FROM provider_favorites WHERE id = ?").run(id);
      db.query(
        "INSERT INTO provider_favorites (id, item, position) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET item = excluded.item"
      ).run(item.id, JSON.stringify(item), row.position);
    })();
    onChange();
  }

  const favorites = () =>
    db
      .query<{ item: string }, []>(
        "SELECT item FROM provider_favorites ORDER BY position, rowid"
      )
      .all()
      .flatMap((row) => {
        try {
          return [savedItem(JSON.parse(row.item))];
        } catch {
          return [];
        }
      });

  async function save(request: Request, authorize: () => void) {
    if (
      request.headers.get("Content-Type")?.split(";")[0]?.trim() !==
      "application/json"
    )
      throw new ProviderError("Send a JSON object.", 400);
    const body: unknown = await request.json().catch(() => {
      throw new ProviderError("Invalid JSON body.", 400);
    });
    authorize();
    if (!Predicate.isObject(body))
      throw new ProviderError("Send a JSON object.", 400);
    const item = savedItem(body.item);
    assertOpen();
    const isNew = !db
      .query("SELECT 1 FROM provider_favorites WHERE id = ?")
      .get(item.id);
    if (
      isNew &&
      db
        .query<{ count: number }, []>(
          "SELECT COUNT(*) AS count FROM provider_favorites"
        )
        .one().count >= 500
    )
      throw new ProviderError(
        "Saved is full (500). Remove something first.",
        400
      );
    db.query(
      "INSERT INTO provider_favorites (id, item, position) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET item = excluded.item"
    ).run(item.id, JSON.stringify(item), topPlace(db));
    onChange();
    return Response.json({ item, isNew });
  }

  async function answer(
    request: Request,
    path: string,
    authorize: () => void
  ): Promise<Response | undefined> {
    if (path === "/api/providers/favorites") {
      if (request.method === "GET")
        return Response.json({
          favorites: liveNow(favorites()),
          places: placesIn(db, "provider"),
        });
      if (request.method !== "POST") return methodNotAllowed("GET, POST");
      return save(request, authorize);
    }
    const id = /^\/api\/providers\/favorites\/(?<id>[\w-]{1,100})$/u.exec(path)
      ?.groups?.id;
    if (!id) return;
    if (request.method !== "DELETE") return methodNotAllowed("DELETE");
    const { changes } = db
      .query("DELETE FROM provider_favorites WHERE id = ?")
      .run(id);
    if (changes) onChange();
    return new Response(null, { status: 204 });
  }

  return {
    favorites,
    normalizeChannel,
    answer,
    take: (removed: Parameters<Take>[0]) => {
      const taken = takeRows(db, "provider_favorites", removed);
      if (!taken) return;
      onChange();
      return {
        count: taken.count,
        putBack: () => {
          taken.putBack();
          onChange();
        },
      };
    },
  };
}
