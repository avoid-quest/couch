import { Button, ButtonLink } from "@avoid.quest/ui";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import {
  detailHref,
  plainClick,
  useDetailNavigation,
} from "@/detail-navigation";
import { cn } from "@/lib/utils";

export function Shelf({
  title,
  label = title,
  href,
  loading = false,
  children,
}: {
  title?: string;
  label?: string;
  href?: string;
  loading?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  const row = useRef<HTMLOListElement>(null);
  const [edges, setEdges] = useState({ previous: false, next: false });
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Only the page knows how far the row reaches.
  useEffect(() => {
    const element = row.current;
    if (!element) return;
    const measure = () => {
      const previous = element.scrollLeft > 1;
      const next =
        element.scrollWidth - element.clientWidth - element.scrollLeft > 1;
      setEdges((old) =>
        old.previous === previous && old.next === next
          ? old
          : { previous, next }
      );
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    for (const child of element.children) observer.observe(child);
    element.addEventListener("scroll", measure, { passive: true });
    return () => {
      observer.disconnect();
      element.removeEventListener("scroll", measure);
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Tiles that come or go change how far it reaches.
  }, [children]);
  const advance = (direction: number) => {
    const element = row.current;
    if (!element) return;
    const gutter = parseFloat(getComputedStyle(element).paddingLeft);
    element.scrollBy({
      left: direction * (element.clientWidth - 2 * gutter),
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
  };
  return (
    <section
      aria-label={title ?? label}
      aria-busy={loading || undefined}
      className="min-w-0"
    >
      <div
        className={cn(
          "flex min-h-11 items-center justify-between gap-4",
          !title && "tv:hidden -mt-5 pointer-coarse:hidden"
        )}
      >
        {title && <ShelfHeading title={title} href={href} loading={loading} />}
        {(edges.previous || edges.next) && (
          <div className="tv:hidden ml-auto flex [@media(pointer:coarse)]:hidden">
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Previous ${title ?? label}`}
              aria-controls={id}
              disabled={!edges.previous}
              onClick={() => advance(-1)}
            >
              <ChevronLeft aria-hidden="true" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Next ${title ?? label}`}
              aria-controls={id}
              disabled={!edges.next}
              onClick={() => advance(1)}
            >
              <ChevronRight aria-hidden="true" />
            </Button>
          </div>
        )}
      </div>
      <ol ref={row} id={id} data-nav-row aria-label={label} className="shelf">
        {children}
      </ol>
    </section>
  );
}

export function Wall({
  label,
  even = false,
  children,
}: {
  label: string;
  even?: boolean;
  children: ReactNode;
}) {
  return (
    <ul
      data-nav-row
      aria-label={label}
      data-even={even || undefined}
      className="wall"
    >
      {children}
    </ul>
  );
}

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
      <h2 className="text-heading min-w-0 truncate pr-2 font-semibold">
        {title}
      </h2>
      {href && (
        <ButtonLink
          variant="ghost"
          className="text-muted-foreground -my-1 px-2"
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
      {time && (
        <p className="text-meta text-muted-foreground tabular-nums">{time}</p>
      )}
    </header>
  );
}
