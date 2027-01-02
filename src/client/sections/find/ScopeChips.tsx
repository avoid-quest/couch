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

const shownOf = (chips: Chip[], count: number) =>
  chips.filter((chip, index) => index < count || chip.checked);
const widthOf = (element?: Element) =>
  element?.getBoundingClientRect().width ?? 0;
const pixels = (length: string) => Number.parseFloat(length) || 0;

function countThatFits(line: HTMLElement, chips: Chip[], count: number) {
  const drawn = [...line.children].filter(
    (child) => child instanceof HTMLElement
  );
  const top = drawn[0]?.offsetTop ?? 0;
  const style = getComputedStyle(line);
  const room =
    widthOf(line) - pixels(style.paddingLeft) - pixels(style.paddingRight);
  if (room <= 0 || !drawn.some((chip) => chip.offsetTop > top)) return count;
  const shown = shownOf(chips, count);
  const widths = new Map(
    shown.map((chip, index) => [chip, widthOf(drawn[index])])
  );
  const more = drawn.length > shown.length ? [widthOf(drawn.at(-1))] : [];
  const fits = (fewer: number) => {
    const left = shownOf(chips, fewer);
    const each = [
      ...left.map((chip) => widths.get(chip) ?? 0),
      ...(left.length < chips.length ? more : []),
    ];
    const gaps = pixels(style.columnGap) * (each.length - 1);
    return each.reduce((sum, width) => sum + width, gaps) <= room + 0.5;
  };
  const fewer = Array.from({ length: count }, (_, index) => count - 1 - index);
  return fewer.find((fit) => fit > 0 && fits(fit)) ?? 1;
}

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
    const count = countThatFits(line, chips, fit.count);
    setFit((current) =>
      current.count === count ? current : { ...current, count }
    );
  }, [chips, fit, active]);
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
  const shown = revealed || !wraps ? chips : shownOf(chips, fit);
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
