import { useEffect, useSyncExternalStore } from "react";

/** What the header's field looks through on a page that holds a lot: it says so with a tag, and looks there first. */
export type PageField = {
  /** The tag: "Radio". */
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Enter, where it does more than what typing did. */
  onEnter?: () => void;
};

let field: PageField | undefined;
const listeners = new Set<() => void>();
const set = (next: PageField | undefined) => {
  field = next;
  listeners.forEach((listener) => listener());
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** The field of the page that shows, if it has one. */
export const usePageField = () => useSyncExternalStore(subscribe, () => field);

/** A page's own search, in the header's one field. */
export function SearchHere(props: PageField) {
  const { label, value } = props;
  useEffect(() => set(props), [label, value]);
  useEffect(() => () => set(undefined), []);
  return null;
}
