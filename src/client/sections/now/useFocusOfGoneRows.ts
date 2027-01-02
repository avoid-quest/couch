import {
  useLayoutEffect,
  useRef,
  type FocusEvent,
  type RefObject,
} from "react";

type Focused = {
  element: HTMLElement;
  id: string;
  index: number;
  label: string | null;
};

const rowsIn = (panel: HTMLElement) => [
  ...panel.querySelectorAll<HTMLElement>("[data-queue-entry-id]"),
];

function placeOf(panel: HTMLElement, element: HTMLElement): Focused | null {
  const row = element.closest<HTMLElement>("[data-queue-entry-id]");
  const id = row?.dataset.queueEntryId;
  if (!row || !id) return null;
  const label = element.getAttribute("aria-label");
  return { element, id, index: rowsIn(panel).indexOf(row), label };
}

function insteadOf({ element, id, index, label }: Focused, panel: HTMLElement) {
  const rows = rowsIn(panel);
  const row = rows.find((other) => other.dataset.queueEntryId === id);
  const beside = rows[Math.min(index, rows.length - 1)];
  const buttons = [
    ...(row?.querySelectorAll<HTMLButtonElement>("button") ?? []),
  ];
  const isOptions = element.matches("[data-row-options]");
  const within = (scope: string, selector: string) =>
    panel.closest(scope)?.querySelector<HTMLElement>(selector);
  return (
    buttons.find((button) => button.getAttribute("aria-label") === label) ??
    (isOptions
      ? beside?.querySelector<HTMLElement>("[data-row-options]")
      : null) ??
    beside?.querySelector<HTMLElement>("[data-play]:not(:disabled)") ??
    panel.querySelector<HTMLElement>("button:not(:disabled)") ??
    within('[data-slot="sheet-content"]', "button:not(:disabled)") ??
    within("[data-player-idle]", "[data-page-first]:not(:disabled)") ??
    panel.querySelector<HTMLElement>("[data-queue-title]")
  );
}

export function useFocusOfGoneRows(panel: RefObject<HTMLElement | null>) {
  const focused = useRef<Focused | null>(null);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- A row that goes with the focus on it gives the focus to the one in its place.
  useLayoutEffect(() => {
    const gone = focused.current;
    if (!gone || gone.element.isConnected) return;
    focused.current = null;
    if (panel.current)
      insteadOf(gone, panel.current)?.focus({ preventScroll: true });
  });
  return ({ target }: FocusEvent<HTMLElement>) => {
    if (panel.current?.contains(target))
      focused.current = placeOf(panel.current, target);
  };
}
