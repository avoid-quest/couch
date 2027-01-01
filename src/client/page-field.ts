import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";

/** What the header's field looks through on a page that holds a lot: it says so with a tag, and looks there first. */
export type PageField = {
  /** The tag: "Radio". */
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Enter, where it does more than what typing did. */
  onEnter?: () => void;
};

type Shown = {
  page?: PageField;
  /** What was typed there as somebody went on to look everywhere. */
  left?: string;
};
let shown: Shown = {};
const listeners = new Set<() => void>();
const set = (next: Shown) => {
  shown = next;
  listeners.forEach((listener) => listener());
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const pageField = () => shown;
/** The search of the page that shows, if it has one and nobody left it. */
export const usePageField = () => useSyncExternalStore(subscribe, pageField);
/** The page that shows has this search. It leaves the field with its page (closePageField). */
export const showPageField = (page: PageField) => set({ ...shown, page });
export const closePageField = () => set({});

/** The page's tag goes, and the field looks everywhere for what was typed, until another page shows. */
export function searchEverywhere(text = shown.page?.value) {
  const { page } = shown;
  if (!page) return;
  set({ page, left: text });
  page.onChange("");
}

/** A page's own search, in the header's one field. */
export function SearchHere(props: PageField) {
  const { label, value } = props;
  // What it does follows the page's other filters, which change without a new word.
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });
  useEffect(
    () =>
      showPageField({
        label,
        value,
        onChange: (next) => latest.current.onChange(next),
        onEnter: () => latest.current.onEnter?.(),
      }),
    [label, value],
  );
  useEffect(() => closePageField, []);
  return null;
}
