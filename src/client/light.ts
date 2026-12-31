import { useEffect, useSyncExternalStore } from "react";

/**
 * What lights the page (docs/design.md, Light): the picture one points at, else the page's own, else what plays. One for
 * the whole app, outside React, so that a tile under the pointer draws nothing again.
 */
const pages: { picture: string | undefined }[] = [];
let pointed: string | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((listener) => listener());

// Long enough that a pointer on its way, or a held arrow, lights nothing.
const restsMs = 220;
let asked: string | undefined;
let last = { x: -1, y: -1 };
const forget = () => {
  clearTimeout(timer);
  asked = undefined;
  pointed = undefined;
};
const point = (picture: string | undefined) => {
  if (!picture || picture === asked) return;
  asked = picture;
  clearTimeout(timer);
  timer = setTimeout(() => {
    pointed = picture;
    tell();
  }, restsMs);
};
/** Whether a hand moved the pointer: a page that scrolls under a still one tells of it too. */
export function isMoved({ clientX: x, clientY: y }: { clientX: number; clientY: number }) {
  const moved = x !== last.x || y !== last.y;
  last = { x, y };
  return moved;
}

/** Spread on what has a picture: it lights the page once one rests on it with a pointer or the focus. */
export const lights = (picture: string | undefined) => ({
  onPointerMove: (event: { clientX: number; clientY: number }) => {
    if (isMoved(event)) point(picture);
  },
  onFocus: () => point(picture),
});

/** The picture a page is about; undefined leaves the light to what plays. */
export function usePageLight(picture: string | undefined) {
  useEffect(() => {
    const page = { picture };
    pages.push(page);
    forget();
    tell();
    return () => {
      pages.splice(pages.indexOf(page), 1);
      forget();
      tell();
    };
  }, [picture]);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const useLitBy = () =>
  useSyncExternalStore(subscribe, () => pointed ?? pages.findLast((page) => page.picture)?.picture);
