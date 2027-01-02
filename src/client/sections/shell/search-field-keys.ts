import type { KeyboardEvent, RefObject } from "react";

import { focusPageControl } from "@/navigation";
import {
  dropScope,
  hasScope,
  type Scope,
  type SearchScope,
} from "@/search-scope";
import { isTvPresentation } from "@/session/presentation";

import type { RowKeys } from "./HeaderSearchPalette";
import { selectAlong, selectBeside, selectNext } from "./palette-selection";

type Field = {
  open: boolean;
  value: string;
  text: string;
  link: boolean;
  selected: string;
  completed: Scope | undefined;
  scope: SearchScope;
  list: RefObject<HTMLElement | null>;
  rowKeys: RefObject<RowKeys | null>;
  onSelect: (value: string) => void;
  onShow: () => void;
  onHide: () => void;
  onLeave: () => void;
  onClear: () => void;
  onComplete: (scope: Scope) => void;
  onRescope: (scope: SearchScope) => void;
  onForget: (query: string) => void;
};
type Press = KeyboardEvent<HTMLInputElement>;

const isPlain = ({ shiftKey, ctrlKey, metaKey, altKey }: Press) =>
  !shiftKey && !ctrlKey && !metaKey && !altKey;
const stepOf = ({ key }: Press) =>
  key === "ArrowLeft" || key === "ArrowUp" ? -1 : 1;

function pressRow(event: Press, field: Field) {
  const { open, text, link, rowKeys, selected, value } = field;
  const rows = open && text && !link ? rowKeys.current : null;
  if (!rows) return false;
  if (event.key === "Enter") return event.shiftKey && rows.queue(selected);
  if (!isPlain(event)) return false;
  if (event.key === "Escape") return rows.menu(selected, false);
  if (selected.startsWith("top:")) return false;
  if (event.key === "ArrowLeft") return rows.menu(selected, false);
  const isAtEnd = event.currentTarget.selectionStart === value.length;
  return event.key === "ArrowRight" && isAtEnd && rows.menu(selected, true);
}

const pressLine = (
  event: Press,
  { open, link, list, selected, onSelect }: Field
) =>
  open &&
  !link &&
  isPlain(event) &&
  event.key.startsWith("Arrow") &&
  selectAlong(list.current, selected, event.key, onSelect);

function pressEnter(event: Press, { open, list, selected, onShow }: Field) {
  event.preventDefault();
  if (!open && isTvPresentation()) {
    onShow();
    return;
  }
  const chosen =
    open && selected !== "none"
      ? list.current?.querySelector<HTMLElement>(
          '[cmdk-item][aria-selected="true"]'
        )
      : null;
  if (chosen) chosen.click();
  else event.currentTarget.form?.requestSubmit();
}

function pressUpOrDown(event: Press, { open, list, onSelect }: Field) {
  const page =
    !open && event.key === "ArrowDown"
      ? document.querySelector<HTMLElement>("[data-page]")
      : null;
  if (!open && !page) return;
  event.preventDefault();
  if (page) focusPageControl(page);
  else selectNext(list.current, stepOf(event), onSelect);
}

function pressSideways(event: Press, { open, value, list, onSelect }: Field) {
  if (!open || value || !isTvPresentation()) return;
  if (selectBeside(list.current, stepOf(event), onSelect))
    event.preventDefault();
}

function pressEscape(
  event: Press,
  { open, value, onHide, onLeave, onClear }: Field
) {
  const isTv = isTvPresentation();
  if (isTv && !open) return;
  event.preventDefault();
  if (isTv) onHide();
  else if (open && value) onClear();
  else onLeave();
}

const keys: Record<string, (event: Press, field: Field) => void> = {
  Enter: pressEnter,
  ArrowUp: pressUpOrDown,
  ArrowDown: pressUpOrDown,
  ArrowLeft: pressSideways,
  ArrowRight: pressSideways,
  Escape: pressEscape,
  Tab: (event, { open, link, completed, onComplete }) => {
    if (!isPlain(event) || !open || link || !completed) return;
    event.preventDefault();
    onComplete(completed);
  },
  Backspace: (event, { value, scope, onRescope }) => {
    if (value || !hasScope(scope)) return;
    event.preventDefault();
    onRescope(dropScope(scope));
  },
  Delete: (event, { open, value, selected, onForget }) => {
    if (!open || value || !selected.startsWith("recent:")) return;
    event.preventDefault();
    onForget(selected.slice("recent:".length));
  },
  Home: (event) => event.stopPropagation(),
  End: (event) => event.stopPropagation(),
};

export function pressInField(event: Press, field: Field) {
  if (pressRow(event, field) || pressLine(event, field)) {
    event.preventDefault();
    event.stopPropagation();
  } else if (!isPlain(event) && event.key.startsWith("Arrow"))
    event.stopPropagation();
  else keys[event.key]?.(event, field);
}
