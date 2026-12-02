import { useLayoutEffect, type RefObject } from "react";

/**
 * The box's items that it would cut wait unseen, whole, as the prototype's side player does; prose marked
 * `data-lines` shows the whole lines that fit instead (two at least), ending on an ellipsis. With none left the box
 * hides too. Measured again whenever the box or an item resizes, and when `key` (what the items are) changes.
 */
export function useUncut(box: RefObject<HTMLElement | null>, items: string, key: string) {
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const fit = () => {
      const all = [...element.querySelectorAll<HTMLElement>(items)];
      for (const item of all) {
        item.hidden = false;
        item.style.removeProperty("-webkit-line-clamp");
      }
      const limit = () => element.getBoundingClientRect().bottom + 1;
      const fits = (item: HTMLElement) => item.getBoundingClientRect().bottom <= limit();
      // Prose keeps the lines that fit where two or more do.
      const shorten = (item: HTMLElement) => {
        if (!item.matches("[data-lines]")) return false;
        const lines = Math.floor(
          (limit() - item.getBoundingClientRect().top) /
            parseFloat(getComputedStyle(item).lineHeight),
        );
        if (!(lines >= 2)) return false;
        item.style.setProperty("-webkit-line-clamp", String(lines));
        return fits(item);
      };
      for (const item of all) item.hidden = !fits(item) && !shorten(item);
      // A box that shares its column's room shrinks as its items leave: the last ones left go too until the rest fits.
      const shown = all.filter((item) => !item.hidden);
      while (shown.length && !fits(shown.at(-1)!) && !shorten(shown.at(-1)!))
        shown.pop()!.hidden = true;
      element.style.visibility = all.length && !shown.length ? "hidden" : "";
      // What still runs past it (a line that isn't an item) fades rather than ending on a hard edge.
      element.dataset.cut = element.scrollHeight > element.clientHeight + 1 ? "end" : "";
    };
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    // An item can grow inside a box that doesn't (a late font, a line that wraps anew).
    for (const item of element.querySelectorAll(items)) observer.observe(item);
    fit();
    return () => observer.disconnect();
  }, [box, items, key]);
}

/** A scroller fades at either end only where it goes on (index.css, data-cut), so its last line never looks cut. */
export function useScrollCut(box: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const cut = () => {
      const before = element.scrollTop > 2,
        more = element.scrollHeight - element.scrollTop - element.clientHeight > 2;
      element.dataset.cut = before && more ? "both" : before ? "start" : more ? "end" : "";
    };
    const observer = new ResizeObserver(cut);
    observer.observe(element);
    for (const child of element.children) observer.observe(child);
    element.addEventListener("scroll", cut, { passive: true });
    cut();
    return () => {
      observer.disconnect();
      element.removeEventListener("scroll", cut);
    };
  });
}
