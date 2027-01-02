import { Button, ButtonLink, Skeleton, Spinner } from "@avoid.quest/ui";
import { memo } from "react";

import { ContentLink } from "@/components/ContentLink";
import { verbRow } from "@/components/DetailHeader";
import { ArtLevel, useLevel } from "@/components/Level";
import { CoverFrame } from "@/components/MediaArtwork";
import { useRelatedMenu } from "@/components/MediaContext";
import { PlayButton } from "@/components/PlayButton";
import { waysOf } from "@/components/PlayOn";
import { ItemMenu, useItemMenu } from "@/components/RowMenu";
import { detailHref, plainClick } from "@/detail-navigation";
import { cn } from "@/lib/utils";

import { coverOf, HitArt, hitRelated } from "./Hits";
import { hitSources, resultMeta } from "./search-hits";
import type { SearchHit } from "./SearchOnlineResults";

const layout =
  // oxlint-disable-next-line shadcn/no-arbitrary-values -- The words take what the cover beside them leaves.
  "grid min-w-0 grid-cols-[auto_minmax(0,1fr)] content-start items-center gap-4 md:min-h-52 md:content-center md:gap-x-8 md:gap-y-4";

const phoneText = "max-md:min-h-27";

export const BestMatch = memo(function BestMatch({ hit }: { hit: SearchHit }) {
  const main = hit.primary,
    plays = ["Play", "Play all", "Continue"].includes(main.label);
  const ways = plays ? waysOf(hit.actions) : [];
  const related = useRelatedMenu(hitRelated(hit));
  const rest = useItemMenu([
    ...hit.actions.filter(
      (action) => action.label !== main.label && !ways.includes(action)
    ),
    ...related,
  ]);
  const level = useLevel(hitSources(hit));
  return (
    <section
      data-search-top
      data-hit-id={hit.id}
      aria-label={`Best match: ${hit.title}`}
      className={layout}
    >
      <CoverFrame
        {...coverOf(hit)}
        aria-hidden="true"
        // oxlint-disable-next-line shadcn/no-arbitrary-values -- On a phone a wide cover leaves the words more than half.
        className="cover-h-24 md:cover-h-52 relative rounded-md max-md:[--cover-w:36vw] md:row-span-2"
      >
        <HitArt hit={hit} />
        <ArtLevel level={level} />
      </CoverFrame>
      <div
        className={cn(
          "grid min-w-0 content-center gap-1.5 md:self-end",
          phoneText
        )}
      >
        <h2 className="text-heading md:text-page line-clamp-2 leading-tight font-semibold break-words md:line-clamp-3">
          {main.href ? (
            <ContentLink
              href={main.href}
              className="no-underline hover:underline"
            >
              {hit.title}
            </ContentLink>
          ) : (
            hit.title
          )}
        </h2>
        <p className="text-body text-muted-foreground line-clamp-2 break-words tabular-nums">
          {resultMeta(hit)}
        </p>
      </div>
      <div
        data-nav-row
        className={cn(
          "col-span-2 min-w-0 md:col-span-1 md:col-start-2 md:self-start",
          verbRow,
          plays &&
            "max-md:[&>[data-row-options]]:ml-0! max-md:[&>[data-slot=button-group]]:flex-1 max-md:[&>p]:order-last"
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
            href={detailHref(main.href)}
            onClick={plainClick(main.run)}
          >
            {main.label}
          </ButtonLink>
        ) : (
          <Button
            data-page-first
            data-play
            disabled={main.disabled}
            onClick={main.run}
          >
            {main.label}
          </Button>
        )}
        <ItemMenu menu={rest} size="icon" title={hit.title} />
      </div>
    </section>
  );
});

export function BestMatchSkeleton({ searching }: { searching?: string }) {
  return (
    <div className={layout}>
      <Skeleton
        aria-hidden="true"
        className="size-24 md:row-span-2 md:size-52"
      />
      <div className={cn("grid content-center gap-3 md:self-end", phoneText)}>
        <Skeleton aria-hidden="true" className="h-7 w-4/5 max-w-80 md:h-9" />
        {searching ? (
          <p className="text-body text-muted-foreground flex items-center gap-2">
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
        <Skeleton className="h-11 w-32 max-md:flex-1" />
        <Skeleton className="size-11" />
      </div>
    </div>
  );
}
