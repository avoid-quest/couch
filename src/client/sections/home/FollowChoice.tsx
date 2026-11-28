import { useQuery } from "@tanstack/react-query";
import { providerPageQuery } from "@/api/providers";
import { MediaArtwork } from "@/components/MediaArtwork";
import { useShell } from "@/sections/shell/shell-context";
import { useSessionGate } from "@/session/session-context";
import type { ProviderId } from "../../../shared/providers";

// The catalogues that list a series' episodes oldest first; a followed section shows them newest first.
export const oldestFirst: ProviderId[] = [
  "streamingcommunity",
  "movies123",
  "animesaturn",
  "animeunity",
];

/**
 * One list Add to Home can follow, as it stands now: its name, what it holds first (newest first, as its section will
 * show it) and its first pictures, read from the list's own page.
 */
export function FollowChoice({
  provider,
  url,
  name,
}: {
  provider: ProviderId;
  url: string;
  name: string;
}) {
  const { credentials } = useShell();
  const { connected } = useSessionGate();
  const page = useQuery({
    ...providerPageQuery(credentials, provider, { url }),
    enabled: connected,
  });
  const items = (page.data?.items ?? []).filter((item) => item.kind === "media");
  const newest = oldestFirst.includes(provider) ? [...items].reverse() : items;
  return (
    <span className="grid min-w-0 flex-1 gap-1.5 py-1 text-left whitespace-normal">
      <span className="font-medium break-words">{name}</span>
      {newest[0] && (
        <span className="line-clamp-2 text-meta text-muted-foreground">
          Now first: {newest[0].title}
        </span>
      )}
      {newest.some((item) => item.thumbnail) && (
        <span aria-hidden="true" className="flex gap-1.5">
          {newest
            .filter((item) => item.thumbnail)
            .slice(0, 3)
            .map((item) => (
              <span key={item.id} className="w-16 shrink-0 overflow-hidden rounded-sm bg-muted">
                <MediaArtwork named thumbnail={item.thumbnail} title={item.title} />
              </span>
            ))}
        </span>
      )}
    </span>
  );
}

/** What Add to Home adds, as its header shows it: its picture beside its name and where it comes from. */
export function FollowTarget({
  title,
  source,
  thumbnail,
}: {
  title: string;
  source: string;
  thumbnail?: string;
}) {
  return (
    <span className="flex min-w-0 items-center gap-3">
      {thumbnail && (
        <span aria-hidden="true" className="w-20 shrink-0 overflow-hidden rounded-sm bg-muted">
          <MediaArtwork named thumbnail={thumbnail} title={title} />
        </span>
      )}
      <span className="grid min-w-0">
        <span className="font-heading text-base font-semibold break-words">
          Add {title} to Home
        </span>
        <span className="text-meta font-normal text-muted-foreground">On {source}</span>
      </span>
    </span>
  );
}
