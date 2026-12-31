import { useRef, useState, type ReactElement } from "react";
import type { ArtShape } from "@/art-shape";
import { BigPicture, BigPictureSkeleton } from "@/components/BigPicture";
import { ContentLink } from "@/components/ContentLink";
import { verbRow } from "@/components/DetailHeader";
import { useRelatedMenu, type Related } from "@/components/MediaContext";
import { PlayButton } from "@/components/PlayButton";
import { waysOf } from "@/components/PlayOn";
import { ItemMenu, useItemMenu, type MenuAction } from "@/components/RowMenu";
import { SaveToggle } from "@/components/SaveToggle";
import { ShelfHeading } from "@/components/Shelf";
import { isTvPresentation } from "@/session/presentation";
import { isMoved } from "@/light";
import type { CoverSizes } from "../../../shared/media";

/** An item that can stand large at the top of Home, and its tile in the row under it. */
export type Leading = {
  id: string;
  title: string;
  line?: string;
  thumbnail?: string;
  images?: CoverSizes;
  shape: ArtShape;
  logo?: boolean;
  /** Its Details, behind its title. */
  href: string;
  play: { label: string; run: () => void; disabled?: boolean };
  menu: MenuAction[];
  related?: Related;
  tile: ReactElement;
};

// A pointer on its way across the row changes nothing.
const restsMs = 90;

/**
 * The top of Home: the first of a row, large, and the row itself under it. The tile one points at, or that has the focus,
 * takes the large place and keeps it, so that its buttons can be reached.
 */
export function Lead({
  label,
  heading,
  href,
  items,
}: {
  label: string;
  /** The row's name, where its tiles don't tell what they are. */
  heading?: string;
  /** All of the row. */
  href?: string;
  items: [Leading, ...Leading[]];
}) {
  const [pointed, setPointed] = useState<string>();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const asked = useRef<string>(undefined);
  const list = useRef<HTMLOListElement>(null);
  const shown = items.find((item) => item.id === pointed) ?? items[0];
  const point = (target: EventTarget) => {
    const tile = target instanceof Element && target.closest("[data-tile]");
    const item = tile && items[[...(list.current?.children ?? [])].indexOf(tile)];
    if (!item || item.id === asked.current) return;
    asked.current = item.id;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setPointed(item.id), restsMs);
  };
  return (
    <BigPicture
      as="h2"
      aria-label={label}
      data-home-lead
      thumbnail={shown.thumbnail}
      images={shown.images}
      shape={shown.shape}
      logo={shown.logo}
      title={shown.title}
      titled={
        <ContentLink
          href={shown.href}
          className="no-underline"
          // On a TV its Details are in the "…".
          tabIndex={isTvPresentation() ? -1 : undefined}
        >
          {shown.title}
        </ContentLink>
      }
      line={shown.line}
      below={
        <div className="min-w-0">
          {heading && <ShelfHeading title={heading} href={href} />}
          <ol
            ref={list}
            aria-label={label}
            data-nav-row
            className="shelf"
            // Only a hand that moves chooses: scrolled under a still pointer, the large picture stays.
            onPointerMove={(event) =>
              event.pointerType === "mouse" && isMoved(event) && point(event.target)
            }
            onPointerLeave={() => {
              clearTimeout(timer.current);
              asked.current = shown.id;
            }}
            onFocus={(event) => point(event.target)}
          >
            {items.map((item) => item.tile)}
          </ol>
        </div>
      }
    >
      <Verbs item={shown} />
    </BigPicture>
  );
}

function Verbs({ item }: { item: Leading }) {
  const options = useItemMenu([...item.menu, ...useRelatedMenu(item.related)]);
  const save = item.menu.find(({ label }) => ["Save", "Remove from Saved"].includes(label));
  return (
    <div data-nav-row className={verbRow}>
      <PlayButton
        pageFirst
        besideMenu
        title={item.title}
        label={item.play.label}
        disabled={item.play.disabled}
        onPlay={item.play.run}
        actions={waysOf(item.menu)}
      />
      {save && (
        <SaveToggle
          saved={save.label !== "Save"}
          disabled={save.disabled}
          onClick={() => save.run?.()}
        />
      )}
      <ItemMenu variant="secondary" menu={options} title={item.title} />
    </div>
  );
}

/** Its place while nobody knows yet what leads. */
export const LeadSkeleton = () => <BigPictureSkeleton />;
