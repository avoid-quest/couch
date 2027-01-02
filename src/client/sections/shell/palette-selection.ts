const rowsIn = (within?: Element | null) => [
  ...(within?.querySelectorAll<HTMLElement>(
    '[cmdk-item]:not([aria-disabled="true"])'
  ) ?? []),
];
const valueOf = ({ dataset }: HTMLElement) => dataset.value ?? "";
const isSelected = (row: HTMLElement) =>
  row.getAttribute("aria-selected") === "true";
const lineOf = (value = "") =>
  ["chip:", "top:"].find((prefix) => value.startsWith(prefix));

function showRow(row: HTMLElement) {
  if (row.parentElement?.firstChild === row) {
    row
      .closest('[cmdk-group=""]')
      ?.querySelector('[cmdk-group-heading=""]')
      ?.scrollIntoView({ block: "nearest" });
  }
  row.scrollIntoView({ block: "nearest" });
}

function choose(
  row: HTMLElement | undefined,
  onSelect: (value: string) => void
) {
  const value = row && valueOf(row);
  if (!value) return false;
  onSelect(value);
  showRow(row);
  return true;
}

export function selectBeside(
  list: Element | null,
  step: number,
  onSelect: (value: string) => void
) {
  const columns = [
    ...(list?.querySelectorAll("[data-palette-column]") ?? []),
  ].filter((column) => column.querySelector("[cmdk-item]"));
  const at = columns.findIndex((column) =>
    column.querySelector('[cmdk-item][aria-selected="true"]')
  );
  if (at < 0) return false;
  const others = rowsIn(columns[at + step]);
  const place = rowsIn(columns[at]).findIndex(isSelected);
  return choose(others.at(Math.min(place, others.length - 1)), onSelect);
}

export function selectNext(
  list: Element | null,
  step: number,
  onSelect: (value: string) => void
) {
  const rows = rowsIn(list);
  return choose(rows[rows.findIndex(isSelected) + step], onSelect);
}

function enterLine(rows: HTMLElement[], value?: string) {
  const line = lineOf(value);
  if (!line) return value;
  const members = rows.filter((row) => valueOf(row).startsWith(line));
  const landing =
    members.find((row) => row.dataset.checked === "true") ?? members[0];
  return landing ? valueOf(landing) : value;
}

function valueAlong(rows: HTMLElement[], selected: string, key: string) {
  const values = rows.map(valueOf);
  const at = values.indexOf(selected);
  const line = lineOf(selected);
  const isSideways = key === "ArrowLeft" || key === "ArrowRight";
  const step = key === "ArrowLeft" || key === "ArrowUp" ? -1 : 1;
  if (!line) {
    const next = isSideways ? undefined : values[at + step];
    return lineOf(next) ? enterLine(rows, next) : undefined;
  }
  if (isSideways) {
    const members = values.filter((value) => value.startsWith(line));
    return members[members.indexOf(selected) + step] ?? selected;
  }
  const isOutside = (value: string) => !value.startsWith(line);
  const next =
    step > 0
      ? values.slice(at + 1).find(isOutside)
      : values.slice(0, at).findLast(isOutside);
  return enterLine(rows, next) ?? selected;
}

export function selectAlong(
  list: Element | null,
  selected: string,
  key: string,
  onSelect: (value: string) => void
) {
  const rows = rowsIn(list);
  const next = valueAlong(rows, selected, key);
  if (!next) return false;
  onSelect(next);
  const row = rows.find((other) => valueOf(other) === next);
  if (row) showRow(row);
  return true;
}
