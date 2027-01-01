import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { CommandItem } from "@/components/ui/command";
import { cn } from "@/lib/utils";
import { isTvPresentation } from "@/session/presentation";

export type Chip = {
  label: string;
  checked: boolean;
  hint?: ReactNode;
  onPress: () => void;
};

const scrolls = () =>
  isTvPresentation() ||
  matchMedia("(max-width: 959px), (pointer: coarse)").matches;

function useFit(signature: string, chips: Chip[], active: boolean) {
  const row = useRef<HTMLDivElement>(null);
  const total = chips.length;
  const [fit, setFit] = useState({ signature, count: total, width: 0 });
  if (fit.signature !== signature)
    setFit({ signature, count: total, width: fit.width });
  const measuredWidth = useRef<number | null>(null);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The line's width says how many chips it has room for.
  useLayoutEffect(() => {
    const line = row.current;
    if (!line || !active) return;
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
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Only the page knows how wide the chips are.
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
    const moreWidth = hasMore
      ? (children.at(-1)?.getBoundingClientRect().width ?? 0)
      : 0;
    const widths = new Map<number, number>();
    for (let i = 0; i < shownIndexes.length; i++) {
      const idx = shownIndexes[i];
      const element = children[i];
      if (idx !== undefined && element)
        widths.set(idx, element.getBoundingClientRect().width);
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
    setFit((current) =>
      current.count === nextCount ? current : { ...current, count: nextCount }
    );
  }, [chips, fit, active, total]);
  return { row, fit: fit.count };
}

export const ScopeChips = memo(function ScopeChips({
  chips,
  onMore,
  className,
}: {
  chips: Chip[];
  onMore?: (label: string) => void;
  className?: string;
}) {
  const signature = chips.map((chip) => chip.label).join("|");
  const [revealed, setRevealed] = useState<string | null>(null);
  const wraps = !scrolls();
  const { row, fit } = useFit(signature, chips, wraps && !revealed);
  const shown = chips.filter(
    (chip, index) => revealed || !wraps || index < fit || chip.checked
  );
  const hidden = chips.filter((chip) => !shown.includes(chip));
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The chip behind More can be chosen once the page shows it.
  useEffect(() => {
    if (!revealed || !onMore) return;
    const frame = requestAnimationFrame(() => onMore(revealed));
    return () => cancelAnimationFrame(frame);
  }, [revealed, onMore]);
  const checkedLabels = chips
    .filter((chip) => chip.checked)
    .map((chip) => chip.label)
    .join("\0");
  const before = useRef<string[]>([]);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The line slides to the chip that was chosen.
  useLayoutEffect(() => {
    const checked = checkedLabels ? checkedLabels.split("\0") : [];
    const label =
      checked.find((each) => !before.current.includes(each)) ?? checked[0];
    before.current = checked;
    const line = row.current;
    const chosen =
      label &&
      line?.querySelector<HTMLElement>(`[data-chip="${CSS.escape(label)}"]`);
    if (wraps || !line || !chosen) return;
    const bounds = line.getBoundingClientRect(),
      option = chosen.getBoundingClientRect();
    line.scrollBy({
      left:
        Math.min(0, option.left - bounds.left) ||
        Math.max(0, option.right - bounds.right),
      behavior: "instant",
    });
  }, [checkedLabels, wraps, row]);
  const look =
    "shrink-0 gap-1.5 rounded-md px-2.5 whitespace-nowrap text-white/60 data-[checked=true]:text-white";
  return (
    <div
      ref={row}
      className={cn(
        "flex min-w-0 gap-2",
        wraps
          ? "flex-wrap"
          : "-my-1 [scrollbar-width:none] flex-nowrap overflow-x-auto py-1",
        className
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
            "min-h-control! touch:min-h-11! tv:min-h-12! tv:text-base! text-sm! [&>svg]:hidden!"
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
