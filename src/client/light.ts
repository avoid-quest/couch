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

/** Spread on what has a picture: it lights the page once one rests on it with a pointer or the focus. */
export function lights(picture: string | undefined) {
  const point = () => {
    clearTimeout(timer);
    if (!picture) return;
    timer = setTimeout(() => {
      pointed = picture;
      tell();
    }, restsMs);
  };
  return { onPointerEnter: point, onFocus: point };
}

/** The picture a page is about; undefined leaves the light to what plays. */
export function usePageLight(picture: string | undefined) {
  useEffect(() => {
    const page = { picture };
    pages.push(page);
    clearTimeout(timer);
    pointed = undefined;
    tell();
    return () => {
      pages.splice(pages.indexOf(page), 1);
      clearTimeout(timer);
      pointed = undefined;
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
