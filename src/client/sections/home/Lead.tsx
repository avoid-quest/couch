import type { CSSProperties, ReactNode } from "react";
import { Skeleton } from "@avoid.quest/ui";
import type { ArtShape } from "@/art-shape";
import { useItemLight } from "@/components/AmbientLight";
import { ArtLevel, useLevel } from "@/components/Level";
import { MediaArtwork, useArtRatio } from "@/components/MediaArtwork";
import { MediaList } from "@/components/MediaRow";
import { ItemMenu, useItemMenu, type MenuAction } from "@/components/RowMenu";
import { useRelatedMenu, type Related } from "@/components/MediaContext";
import { shapeRatio } from "@/components/Stage";
import { ButtonLink } from "@/components/ButtonLink";
import { coverAt } from "@/cover";
import { detailHref, useDetailNavigation } from "@/detail-navigation";
import type { CoverSizes } from "../../../shared/media";

// Beside the lead stand three; five when a shelf below it would hold only one or two.
export const besideLead = (count: number) => (count > 6 ? 3 : 5);
/** A row beside the lead: its title is cut after a line, so they stand no taller than it. */
export const besideRow = "border-b-0 py-1 [&_[data-play]]:px-1 [&_[data-play]>span]:line-clamp-1";

/**
 * The first thing on Home, large: its picture opens its Details, its verbs stand under its title, and what follows it in
 * the same row stands beside it (`beside`), on a phone in the shelf below.
 */
export function Lead({
  label,
  title,
  meta,
  thumbnail,
  images,
  shape,
  source,
  href,
  menu,
  related,
  progress,
  children,
  beside,
}: {
  label: string;
  title: string;
  meta?: string;
  thumbnail?: string;
  images?: CoverSizes;
  shape: ArtShape;
  source?: string | readonly (string | undefined)[];
  /** Its Details. */
  href: string;
  menu: MenuAction[];
  related?: Related;
  progress?: ReactNode;
  /** Its verbs. */
  children: ReactNode;
  beside?: ReactNode;
}) {
  const details = useDetailNavigation();
  const options = useItemMenu([...menu, ...useRelatedMenu(related)]);
  const level = useLevel(source);
  const light = useItemLight(coverAt(thumbnail, images, 16));
  const [picture, ratio] = useArtRatio(thumbnail, shapeRatio[shape], images);
  return (
    <section
      data-home-lead
      data-nav-row
      data-wide={ratio > 1.3 || undefined}
      aria-label={label}
      style={{ "--art-ratio": ratio } as CSSProperties}
    >
      <div
        ref={picture}
        data-tile
        {...options.item}
        onPointerEnter={light.onPointerEnter}
        onFocus={light.onFocus}
        className={`relative ${options.item.className ?? ""}`}
      >
        <ButtonLink
          variant="ghost"
          data-media-tile
          {...options.target}
          aria-label={`Details ${title}`}
          href={detailHref(href)}
          className="block h-auto w-full rounded-md border-0 p-0"
          onClick={(event) => {
            if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
              return;
            event.preventDefault();
            details.open(href);
          }}
        >
          <span
            data-tile-art
            className="relative block aspect-(--art-ratio) overflow-hidden rounded-md"
          >
            <MediaArtwork
              priority
              thumbnail={thumbnail}
              images={images}
              title={title}
              className="size-full object-cover"
            />
            <ArtLevel level={level} className="size-10 text-lg" />
          </span>
        </ButtonLink>
        <ItemMenu
          data-tile-menu
          menu={options}
          title={title}
          tabIndex={-1}
          className="absolute top-1.5 right-1.5 size-8 bg-black/65 text-white backdrop-blur-sm aria-expanded:bg-black/85 dark:hover:bg-black/85 hover:text-white touch:size-11"
        />
      </div>
      <div className="grid min-w-0 content-center gap-3">
        <div className="grid gap-1.5">
          <h2
            title={title}
            className="line-clamp-3 font-display text-page font-semibold text-balance max-md:text-2xl wrap-anywhere"
          >
            {title}
          </h2>
          {meta && <p className="text-body text-pretty text-muted-foreground">{meta}</p>}
        </div>
        {progress}
        <div className="flex flex-wrap items-center gap-1.5 pt-1 max-md:[&>[data-size=lg]]:flex-1">
          {children}
        </div>
      </div>
      {beside && (
        <MediaList aria-label={`More of ${label}`} className="border-t-0 max-md:hidden">
          {beside}
        </MediaList>
      )}
    </section>
  );
}

/** The lead's place while nobody knows yet what leads. */
export function LeadSkeleton({ label }: { label: string }) {
  return (
    <section data-home-lead data-wide aria-label={label} aria-busy className="[--art-ratio:1.7778]">
      <Skeleton className="aspect-video w-full rounded-md" />
      <div className="grid content-center gap-3">
        <Skeleton className="h-9 w-4/5" />
        <Skeleton className="h-5 w-2/5" />
        <Skeleton className="mt-1 h-11 w-36" />
      </div>
      <span role="status" className="sr-only">
        Loading {label}…
      </span>
    </section>
  );
}
