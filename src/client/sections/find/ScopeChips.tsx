import { memo, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { CommandItem } from "@/components/ui/command";
import { cn } from "@/lib/utils";
import { isTvPresentation } from "@/session/presentation";

export type Chip = {
  /** Its name, which keys it in the row and in the palette's selection (`chip:${key}`). */
  label: string;
  checked: boolean;
  /** What the keyboard does with it besides a press: Tab chooses the chip the field's text names. */
  hint?: ReactNode;
  onPress: () => void;
};

/** A phone or a narrow window and the TV scroll the row sideways; a wide screen with a pointer puts what won't fit behind More. */
const scrolls = () =>
  isTvPresentation() || matchMedia("(max-width: 959px), (pointer: coarse)").matches;

/**
 * How many chips fit on the row's one line beside More, measured before paint from the rendered chips' widths.
 * It measures again only when the chips, their checked state or the row's width change.
 */
function useFit(signature: string, chips: Chip[], active: boolean) {
  const row = useRef<HTMLDivElement>(null);
  const total = chips.length;
  const checkedKey = chips
    .map((chip, index) => (chip.checked ? index : ""))
    .filter((value) => value !== "")
    .join(",");
  const [fit, setFit] = useState({ signature, count: total, width: 0 });
  if (fit.signature !== signature) setFit({ signature, count: total, width: fit.width });
  const measuredWidth = useRef<number | null>(null);
  useLayoutEffect(() => {
    const line = row.current;
    if (!line || !active) return;
    // Seed the initial width synchronously so ResizeObserver's first fire doesn't re-measure from `total`.
    measuredWidth.current = line.clientWidth;
    const observer = new ResizeObserver(() => {
      const width = line.clientWidth;
      if (measuredWidth.current === width) return;
      measuredWidth.current = width;
      setFit((current) => ({ ...current, count: total, width }));
    });
    observer.observe(line);
    return () => observer.disconnect();
  }, [total, active]);
  useLayoutEffect(() => {
    const line = row.current;
    if (!line || !active || fit.count <= 1) return;
    const children: HTMLElement[] = [];
    for (const child of line.children) {
      if (child instanceof HTMLElement) children.push(child);
    }
    const top = children[0]?.offsetTop ?? 0;
    if (!children.some((chip) => chip.offsetTop > top)) return;
    const style = getComputedStyle(line);
    const gap = Number.parseFloat(style.columnGap) || 0;
    const contentWidth =
      line.getBoundingClientRect().width -
      (Number.parseFloat(style.paddingLeft) || 0) -
      (Number.parseFloat(style.paddingRight) || 0);
    if (contentWidth <= 0) return;
    const shownIndexes: number[] = [];
    for (let index = 0; index < total; index++) {
      if (index < fit.count || chips[index]?.checked) shownIndexes.push(index);
    }
    const hasMore = children.length > shownIndexes.length;
    const moreWidth = hasMore ? (children.at(-1)?.getBoundingClientRect().width ?? 0) : 0;
    const widths = new Map<number, number>();
    for (let i = 0; i < shownIndexes.length; i++) {
      const idx = shownIndexes[i];
      const element = children[i];
      if (idx !== undefined && element) widths.set(idx, element.getBoundingClientRect().width);
    }
    let nextCount = 1;
    for (let candidate = fit.count - 1; candidate >= 1; candidate--) {
      let used = 0;
      let shownCount = 0;
      let hasHidden = false;
      for (let index = 0; index < total; index++) {
        if (index < candidate || chips[index]?.checked) {
          used += (shownCount > 0 ? gap : 0) + (widths.get(index) ?? 0);
          shownCount++;
        } else {
          hasHidden = true;
        }
      }
      if (hasHidden && hasMore) used += (shownCount > 0 ? gap : 0) + moreWidth;
      if (used <= contentWidth + 0.5) {
        nextCount = candidate;
        break;
      }
    }
    setFit((current) => (current.count === nextCount ? current : { ...current, count: nextCount }));
  }, [signature, checkedKey, fit.count, fit.width, active, total]);
  return { row, fit: fit.count };
}

/**
 * The palette's chip row (Design → Tokens: a capsule on the quiet fill): All, the kinds, then the sources, the chosen
 * ones checked as a ChoiceGroup's are, so focus inverts unambiguously. A press narrows at once and a chosen one's press
 * removes it. The chips are rows of the palette, which Left and Right move along (HeaderSearch). A wide screen shows
 * what fits and More; a phone and the TV scroll.
 */
export const ScopeChips = memo(function ScopeChips({
  chips,
  onMore,
  className,
}: {
  chips: Chip[];
  /** More was pressed: the first chip it showed, for the selection. */
  onMore?: (label: string) => void;
  className?: string;
}) {
  const signature = chips.map((chip) => chip.label).join("|");
  // What More showed first, once pressed.
  const [revealed, setRevealed] = useState<string | null>(null);
  const wraps = !scrolls();
  const { row, fit } = useFit(signature, chips, wraps && !revealed);
  const shown = chips.filter((chip, index) => revealed || !wraps || index < fit || chip.checked);
  const hidden = chips.filter((chip) => !shown.includes(chip));
  // The palette's selection moves on a frame later: cmdk takes the first row when the selected one (More) goes, in a
  // render of its own after this one.
  useEffect(() => {
    if (!revealed || !onMore) return;
    const frame = requestAnimationFrame(() => onMore(revealed));
    return () => cancelAnimationFrame(frame);
  }, [revealed]);
  // A row that scrolls keeps the chip just chosen in view (a scope checks a kind and a source), else the first chosen;
  // only the row scrolls, never the page.
  const checked = chips.filter((chip) => chip.checked).map((chip) => chip.label);
  const before = useRef<string[]>([]);
  useLayoutEffect(() => {
    const label = checked.find((each) => !before.current.includes(each)) ?? checked[0];
    before.current = checked;
    const line = row.current;
    const chosen = label && line?.querySelector<HTMLElement>(`[data-chip="${CSS.escape(label)}"]`);
    if (wraps || !line || !chosen) return;
    const bounds = line.getBoundingClientRect(),
      option = chosen.getBoundingClientRect();
    line.scrollLeft +=
      Math.min(0, option.left - bounds.left) || Math.max(0, option.right - bounds.right);
  }, [signature, checked.join("|"), wraps]);
  // Words like a page's strip, the chosen ones white.
  const look =
    "shrink-0 gap-1.5 rounded-md px-2.5 whitespace-nowrap text-white/60 data-[checked=true]:text-white";
  return (
    <div
      ref={row}
      className={cn(
        "flex min-w-0 gap-2",
        wraps
          ? "flex-wrap"
          : // The padding keeps a focused chip clear of the clip.
            "-my-1 flex-nowrap overflow-x-auto py-1 [scrollbar-width:none]",
        className,
      )}
    >
      {shown.map((chip) => (
        <CommandItem
          key={chip.label}
          value={`chip:${chip.label}`}
          data-chip={chip.label}
          data-checked={chip.checked}
          onSelect={chip.onPress}
          className={cn(
            look,
            "min-h-control! text-sm! touch:min-h-11! tv:min-h-12! tv:text-base! [&>svg]:hidden!",
          )}
        >
          {chip.label}
          {chip.hint}
        </CommandItem>
      ))}
      {wraps && hidden[0] && (
        <CommandItem
          value="chip:more"
          onSelect={() => setRevealed(hidden[0]?.label ?? null)}
          className={cn(look, "min-h-control! text-sm!")}
        >
          More
        </CommandItem>
      )}
    </div>
  );
});
