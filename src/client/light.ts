import { useEffect, useSyncExternalStore } from "react";

const pages: { picture: string | undefined }[] = [];
let pointed: string | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
const tell = () => {
  for (const listener of listeners) listener();
};

const restsMs = 220;
let asked: string | undefined;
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
export const lights = (picture: string | undefined) => ({
  onPointerMove: () => point(picture),
  onFocus: () => point(picture),
});

export function usePageLight(picture: string | undefined) {
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The light behind the whole app belongs to the page that is open.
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
  useSyncExternalStore(
    subscribe,
    () => pointed ?? pages.findLast((page) => page.picture)?.picture
  );
