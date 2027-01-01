import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button, ButtonLink } from "@avoid.quest/ui";
import { detailHref, plainClick, useDetailNavigation } from "@/detail-navigation";

/**
 * A shelf of tiles under its heading: it slides sideways, with two buttons where a mouse needs them. A heading with `href`
 * opens all of what the shelf samples, as one focus stop between it and the shelf above.
 */
export function Shelf({
  title,
  label = title,
  href,
  heading = true,
  loading = false,
  children,
}: {
  title: string;
  label?: string;
  href?: string;
  /** Without one it goes on with what stands above it (Home's lead). */
  heading?: boolean;
  loading?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  const row = useRef<HTMLOListElement>(null);
  const [edges, setEdges] = useState({ previous: false, next: false });
  useEffect(() => {
    const element = row.current!;
    const measure = () => {
      const previous = element.scrollLeft > 1;
      const next = element.scrollWidth - element.clientWidth - element.scrollLeft > 1;
      setEdges((old) =>
        old.previous === previous && old.next === next ? old : { previous, next },
      );
    };
    // It also tells once by itself, after the browser's own layout. Measured here, at every render, each shelf would
    // have the whole page laid out at once, also while a song starts.
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    for (const child of element.children) observer.observe(child);
    element.addEventListener("scroll", measure, { passive: true });
    return () => {
      observer.disconnect();
      element.removeEventListener("scroll", measure);
    };
  }, [children]);
  const advance = (direction: number) => {
    const element = row.current!;
    const gutter = parseFloat(getComputedStyle(element).paddingLeft);
    element.scrollBy({
      left: direction * (element.clientWidth - 2 * gutter),
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
  };
  return (
    <section aria-label={title} aria-busy={loading || undefined} className="min-w-0">
      {(heading || edges.previous || edges.next) && (
        <div className="flex min-h-11 items-center justify-between gap-4">
          {heading && <ShelfHeading title={title} href={href} loading={loading} />}
          {(edges.previous || edges.next) && (
            <div className="ml-auto flex tv:hidden [@media(pointer:coarse)]:hidden">
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Previous ${title}`}
                aria-controls={id}
                disabled={!edges.previous}
                onClick={() => advance(-1)}
              >
                <ChevronLeft aria-hidden="true" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Next ${title}`}
                aria-controls={id}
                disabled={!edges.next}
                onClick={() => advance(1)}
              >
                <ChevronRight aria-hidden="true" />
              </Button>
            </div>
          )}
        </div>
      )}
      <ol ref={row} id={id} data-nav-row aria-label={label} className="shelf">
        {children}
      </ol>
    </section>
  );
}

/** All of a kind: the same tiles in lines that fill the page's width. */
export function Wall({
  label,
  even = false,
  children,
}: {
  label: string;
  /** Tiles all as wide, for pictures of many shapes. */
  even?: boolean;
  children: ReactNode;
}) {
  return (
    <ul data-nav-row aria-label={label} data-even={even || undefined} className="wall">
      {children}
    </ul>
  );
}

/** A shelf's or a list's heading. With `href` "All" beside it opens everything; `time` is a clock time after it. */
export function ShelfHeading({
  title,
  href,
  time,
  loading = false,
}: {
  title: string;
  href?: string;
  time?: string;
  loading?: boolean;
}) {
  const details = useDetailNavigation();
  return (
    <header className="flex min-h-11 min-w-0 items-center gap-1">
      <h2 className="min-w-0 truncate pr-2 text-heading font-semibold">{title}</h2>
      {href && (
        <ButtonLink
          variant="ghost"
          className="-my-1 px-2 text-muted-foreground"
          // An id restores focus here when Back returns from what it opened.
          id={`shelf-${title.toLowerCase().replace(/\W+/g, "-")}`}
          aria-label={`All of ${title}`}
          href={detailHref(href)}
          onClick={plainClick(() => details.open(href))}
        >
          All
        </ButtonLink>
      )}
      {loading && (
        <span role="status" className="sr-only">
          Loading {title}…
        </span>
      )}
      {time && <p className="text-meta text-muted-foreground tabular-nums">{time}</p>}
    </header>
  );
}
