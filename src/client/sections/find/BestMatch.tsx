import { Skeleton, Spinner, Button } from "@avoid.quest/ui";
import { artAspect } from "@/art-shape";
import { ButtonLink } from "@/components/ButtonLink";
import { ContentLink } from "@/components/ContentLink";
import { verbRow } from "@/components/DetailHeader";
import { ArtLevel, useLevel } from "@/components/Level";
import { MediaArtwork } from "@/components/MediaArtwork";
import { useRelatedMenu } from "@/components/MediaContext";
import { PlayButton } from "@/components/PlayButton";
import { waysOf } from "@/components/PlayOn";
import { ItemMenu, useItemMenu } from "@/components/RowMenu";
import { detailHref } from "@/detail-navigation";
import { cn } from "@/lib/utils";
import { hitRelated } from "./Hits";
import { hitSources, resultMeta, shapeOf } from "./search-hits";
import type { SearchHit } from "./SearchOnlineResults";

const layout =
  "grid min-w-0 grid-cols-[auto_minmax(0,1fr)] content-start items-center gap-4 md:min-h-52 md:content-center md:gap-x-8 md:gap-y-4";

// On a phone a title and the line under it take up to two lines each: room for that is kept, whatever comes, so nothing
// below moves.
const phoneText = "max-md:min-h-27";

/**
 * The hit that answers the search best: its picture whole, its title and one line about it, then its main verb (focused
 * first on the TV) and its menu. On a phone the picture is small, so the first screen holds results too.
 */
export function BestMatch({ hit }: { hit: SearchHit }) {
  const main = hit.primary,
    // Join and Open have no other place to play: their verbs stay in "…".
    plays = ["Play", "Play all", "Resume"].includes(main.label);
  const ways = plays ? waysOf(hit.actions) : [];
  const related = useRelatedMenu(hitRelated(hit));
  const rest = useItemMenu([
    ...hit.actions.filter((action) => action.label !== main.label && !ways.includes(action)),
    ...related,
  ]);
  const level = useLevel(hitSources(hit));
  const shape = shapeOf(hit);
  return (
    <section
      data-search-top
      data-hit-id={hit.id}
      aria-label={`Best match: ${hit.title}`}
      className={layout}
    >
      <div
        aria-hidden="true"
        className={cn(
          "relative h-24 overflow-hidden rounded-md md:row-span-2 md:h-52",
          artAspect[shape],
          // As high as a square it would leave the title no room on a phone.
          shape === "video" && "max-md:h-auto max-md:w-[36vw]",
          shape === "round" && "rounded-full",
        )}
      >
        <MediaArtwork
          thumbnail={hit.thumbnail}
          images={hit.images}
          title={hit.title}
          collection={!!hit.collection && hit.collection !== "Album"}
          className="aspect-auto size-full object-cover"
        />
        <ArtLevel level={level} className="max-md:size-6 max-md:text-xs" />
      </div>
      <div className={cn("grid min-w-0 content-center gap-1.5 md:self-end", phoneText)}>
        <h2 className="line-clamp-2 md:line-clamp-3 font-display text-2xl leading-tight font-semibold tracking-tight break-words md:text-4xl">
          {main.href ? (
            <ContentLink href={main.href} className="no-underline hover:underline">
              {hit.title}
            </ContentLink>
          ) : (
            hit.title
          )}
        </h2>
        <p className="line-clamp-2 text-body text-muted-foreground break-words tabular-nums">
          {resultMeta(hit)}
        </p>
      </div>
      <div
        data-nav-row
        className={cn(
          "col-span-2 min-w-0 md:col-span-1 md:col-start-2 md:self-start",
          verbRow,
          plays &&
            "max-md:[&>[data-row-options]]:ml-0! max-md:[&>[data-slot=button-group]]:flex-1 max-md:[&>p]:order-last",
        )}
      >
        {plays ? (
          <PlayButton
            pageFirst
            title={hit.title}
            label={main.label}
            disabled={main.disabled}
            onPlay={main.run}
            actions={ways}
          />
        ) : main.href && !main.disabled ? (
          <ButtonLink
            data-page-first
            data-play
            size="lg"
            href={detailHref(main.href)}
            onClick={(event) => {
              if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
                return;
              event.preventDefault();
              main.run();
            }}
          >
            {main.label}
          </ButtonLink>
        ) : (
          <Button data-page-first data-play size="lg" disabled={main.disabled} onClick={main.run}>
            {main.label}
          </Button>
        )}
        <ItemMenu menu={rest} size="icon-lg" title={hit.title} className="opacity-100" />
      </div>
    </section>
  );
}

/** Its place while it is chosen, so nothing below moves when it comes; and here one looks, so it says what is going on. */
export function BestMatchSkeleton({ searching }: { searching?: string }) {
  return (
    <div className={layout}>
      <Skeleton aria-hidden="true" className="size-24 rounded-md md:row-span-2 md:size-52" />
      <div className={cn("grid content-center gap-3 md:self-end", phoneText)}>
        <Skeleton aria-hidden="true" className="h-7 w-4/5 max-w-80 md:h-9" />
        {searching ? (
          <p className="flex items-center gap-2 text-body text-muted-foreground">
            <Spinner aria-hidden="true" className="size-4" />
            {searching}
          </p>
        ) : (
          <Skeleton aria-hidden="true" className="h-4 w-2/5 max-w-64" />
        )}
      </div>
      <div
        aria-hidden="true"
        className="col-span-2 flex gap-2 md:col-span-1 md:col-start-2 md:self-start"
      >
        <Skeleton className="h-11 w-32 rounded-full max-md:flex-1" />
        <Skeleton className="size-11 rounded-full" />
      </div>
    </div>
  );
}
