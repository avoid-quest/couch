import {
  allOf,
  box,
  controlsIn,
  entry,
  focus,
  isOpenToAll,
  lineAtTop,
  navigationRow,
  navigationScope,
  sliders,
  visible,
} from "./focus-controls";

const isAt = (
  active: Element | null,
  scope: HTMLElement
): active is HTMLElement =>
  active instanceof HTMLElement &&
  active !== scope &&
  scope.contains(active) &&
  visible(active) &&
  isOpenToAll(active);

function moveInLine(active: HTMLElement, key: string) {
  const step = key === "ArrowRight" ? 1 : key === "ArrowLeft" ? -1 : 0;
  const buttons = allOf(`${lineAtTop} button`);
  const beside = step ? buttons[buttons.indexOf(active) + step] : undefined;
  if (beside) focus(beside);
  else active.blur();
}

function straightDown(active: HTMLElement, scope: HTMLElement) {
  const first = active.closest(".app-header-controls")
    ? allOf("[data-page-first]", scope).find(
        (element) => visible(element) && isOpenToAll(element)
      )
    : undefined;
  if (first || !active.closest(`.player-page :is(${sliders})`)) return first;
  const play = scope.querySelector<HTMLElement>(
    ".player-page [data-play-button]"
  );
  return play && visible(play) ? play : undefined;
}

const bars: Record<string, string> = {
  ArrowUp: ".app-header-controls",
  ArrowDown: ".app-footer",
};

function wayFrom(active: HTMLElement, key: string) {
  const page = active.closest("[data-page]");
  const content = page?.querySelector<HTMLElement>("[data-nav-content]");
  const isSideways = key === "ArrowLeft" || key === "ArrowRight";
  const row = active.closest(navigationRow);
  const playing = active.closest("[data-now-playing]");
  const bar = bars[key];
  return {
    active,
    key,
    isSideways,
    sign: key === "ArrowLeft" || key === "ArrowUp" ? -1 : 1,
    from: box(active),
    content: content ?? null,
    isInContent: !!content?.contains(active),
    row,
    playing,
    within: (key === "ArrowRight" && row) || (isSideways && playing) || null,
    bar: bar && !active.closest(bar) ? bar : undefined,
  };
}
type Way = ReturnType<typeof wayFrom>;

const middleOf = (at: DOMRect) => ({
  x: at.x + at.width / 2,
  y: at.y + at.height / 2,
});
const past = ({ from, sign }: Way, to: DOMRect) =>
  sign < 0 ? from.top - to.bottom : to.top - from.bottom;
function aside({ from, isSideways }: Way, to: DOMRect) {
  const gap = isSideways
    ? Math.max(to.top - from.bottom, from.top - to.bottom)
    : Math.max(to.left - from.right, from.left - to.right);
  return gap < 0 ? 0 : gap * 2 + 1000;
}

function isStripBeforeMore(strip: Element, way: Way, controls: HTMLElement[]) {
  const page = strip.closest("[data-page]");
  return controls.some(
    (other) =>
      other !== way.active &&
      !!page?.contains(other) &&
      strip.compareDocumentPosition(other) ===
        Node.DOCUMENT_POSITION_FOLLOWING &&
      past(way, box(other)) >= 0
  );
}

const isFooterAfterMore = (
  footer: Element,
  { from }: Way,
  controls: HTMLElement[]
) =>
  controls.some(
    (other) =>
      !footer.contains(other) &&
      footer.parentElement?.contains(other) &&
      middleOf(box(other)).y > middleOf(from).y + 1
  );

function comesLast(element: HTMLElement, way: Way, controls: HTMLElement[]) {
  const { active, key, bar } = way;
  if (bar && element.closest(bar)) return true;
  if (key === "ArrowUp") {
    const strip = element.closest(".strip");
    return (
      !!strip &&
      !strip.contains(active) &&
      isStripBeforeMore(strip, way, controls)
    );
  }
  const footer =
    key === "ArrowDown" ? element.closest("[data-nav-footer]") : null;
  return (
    !!footer &&
    !footer.contains(active) &&
    isFooterAfterMore(footer, way, controls)
  );
}

type Candidate = ReturnType<typeof candidateAt>;
function candidateAt(element: HTMLElement, way: Way, controls: HTMLElement[]) {
  const { from, sign, isSideways, row, playing } = way;
  const to = box(element);
  const [here, there] = [middleOf(from), middleOf(to)];
  const forward = (isSideways ? there.x - here.x : there.y - here.y) * sign;
  const penalty = aside(way, to);
  const wait =
    (comesLast(element, way, controls) ? 100_000 : 0) +
    (playing && !playing.contains(element) ? 50_000 : 0);
  return {
    element,
    to,
    forward,
    isBeside: isSideways
      ? to.bottom <= from.top || to.top >= from.bottom
      : !!row?.contains(element) && (past(way, to) < 0 || penalty > 0),
    wait,
    score: forward + penalty + wait,
  };
}

const inLine = (candidates: Candidate[]) =>
  candidates.filter(({ isBeside }) => !isBeside);

function reachable(way: Way, controls: HTMLElement[]) {
  const { active, isSideways, isInContent, within, playing } = way;
  const offRail =
    !isSideways && isInContent
      ? controls.filter((element) => !element.closest("[data-nav-rail]"))
      : controls;
  const near = within
    ? controls.filter((element) => within.contains(element))
    : offRail;
  const ahead = (among: HTMLElement[]) =>
    among
      .filter((element) => element !== active)
      .map((element) => candidateAt(element, way, near))
      .filter(({ forward }) => forward > 1)
      .toSorted((a, b) => a.score - b.score);
  const forwards = ahead(near);
  const straight = inLine(forwards);
  if (!within || playing || straight.length) return straight;
  const around = within.parentElement;
  return forwards.length
    ? forwards
    : inLine(ahead(controls.filter((element) => around?.contains(element))));
}

function nearestOf(candidates: Candidate[], way: Way) {
  const { active, isSideways, isInContent, content, row } = way;
  if (isSideways || (!row && !isInContent)) return candidates[0]?.element;
  const [nearest] = candidates
    .map((candidate) => {
      const { element, to, wait } = candidate;
      const other = element.closest(navigationRow);
      const unit = other?.contains(active) ? null : other;
      const edge = unit ? box(unit) : to;
      const isInColumn = isInContent && !!content?.contains(element);
      return {
        element,
        unit,
        distance:
          Math.max(0, past(way, edge)) +
          (isInColumn ? 0 : aside(way, edge)) +
          wait,
      };
    })
    .toSorted((a, b) => a.distance - b.distance);
  const unit = nearest?.unit;
  return unit
    ? candidates.find(({ element }) => unit.contains(element))?.element
    : nearest?.element;
}

function insteadOf(
  found: HTMLElement | undefined,
  { key, bar, content, isInContent }: Way,
  controls: HTMLElement[],
  scope: HTMLElement
) {
  if (key === "ArrowLeft" && isInContent && !content?.contains(found ?? null))
    return controls.find((element) =>
      element.matches('[data-nav-rail] [aria-current="page"]')
    );
  if (key !== "ArrowUp") return undefined;
  if (!found)
    return allOf("[data-notice] button").find(
      (element) => visible(element) && isOpenToAll(element)
    );
  return bar && found.closest(bar)
    ? allOf('.app-header-controls [aria-current="page"]', scope).find(visible)
    : undefined;
}

export function moveFocus(key: string) {
  const scope = navigationScope();
  const controls = controlsIn(scope);
  const active = document.activeElement;
  if (active instanceof HTMLElement && active.closest(lineAtTop)) {
    moveInLine(active, key);
    return;
  }
  if (!isAt(active, scope)) {
    focus(entry(controls));
    return;
  }
  const below = key === "ArrowDown" ? straightDown(active, scope) : undefined;
  if (below) {
    focus(below);
    return;
  }
  const way = wayFrom(active, key);
  const { content } = way;
  if (key === "ArrowRight" && active.closest("[data-nav-rail]") && content) {
    focus(entry(controls.filter((element) => content.contains(element))));
    return;
  }
  const found = nearestOf(reachable(way, controls), way);
  focus(insteadOf(found, way, controls, scope) ?? found);
}
