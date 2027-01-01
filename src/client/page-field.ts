import { useEffect, useSyncExternalStore } from "react";

import { useLatest } from "./latest";

export type PageField = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onEnter?: () => void;
};

type Shown = {
  page?: PageField;
  left?: string;
};
let shown: Shown = {};
const listeners = new Set<() => void>();
const set = (next: Shown) => {
  shown = next;
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const pageField = () => shown;
export const usePageField = () => useSyncExternalStore(subscribe, pageField);
export const showPageField = (page: PageField) => set({ ...shown, page });
export const closePageField = () => set({});

export function searchEverywhere(text = shown.page?.value) {
  const { page } = shown;
  if (!page) return;
  set({ page, left: text });
  page.onChange("");
}

export function SearchHere(props: PageField) {
  const { label, value } = props;
  const latest = useLatest(props);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The field in the header belongs to the page that is open.
  useEffect(
    () =>
      showPageField({
        label,
        value,
        onChange: (next) => latest.current.onChange(next),
        onEnter: () => latest.current.onEnter?.(),
      }),
    [label, value, latest]
  );
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The field in the header goes back to everything with the page.
  useEffect(() => closePageField, []);
  return null;
}
