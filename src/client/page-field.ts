import {
  useEffect,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from "react";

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
  listeners.forEach((listener) => listener());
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
    [label, value]
  );
  useEffect(() => closePageField, []);
  return null;
}
