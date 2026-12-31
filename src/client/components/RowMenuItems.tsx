import { useEffect, useRef, type RefObject } from "react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem } from "@avoid.quest/ui";
import { cn } from "@/lib/utils";
import { isByKeys } from "@/navigation";
import { isTouch } from "@/session/presentation";
import { waysOf } from "./PlayOn";
import { MenuLines, menuParts, PlayWays } from "./PlayWays";
import type { MenuAction } from "./RowMenu";

const playVerbs = ["Play", "Continue", "Play all"];
// A Live source is joined here, or already shared from here.
const liveVerbs = ["Join", "Sharing"];

// Its verbs in one order: Play, Play on… and the other ways to play it, Save, Details, then the rest.
export default function RowMenuItems({
  open,
  anchor,
  opener,
  trigger,
  actions,
  on,
  select,
  onOpenChange,
  onOpenChangeComplete,
  outside,
  tvLocalOnly,
}: {
  open: boolean;
  anchor: RefObject<HTMLElement | null>;
  opener: RefObject<HTMLElement | null>;
  trigger: RefObject<HTMLButtonElement | null>;
  actions: MenuAction[];
  on: (label: string) => string;
  select: (run?: () => void) => void;
  onOpenChange: (open: boolean, outsidePress: boolean) => void;
  onOpenChangeComplete: () => void;
  outside: RefObject<boolean>;
  tvLocalOnly: boolean;
}) {
  const content = useRef<HTMLDivElement>(null);
  // Opened by the keys (a held OK, the menu key, or Enter/Space/arrows on "…"), it lands on its first verb.
  useEffect(() => {
    if (!open || !isByKeys()) return;
    const frame = requestAnimationFrame(() =>
      content.current
        ?.querySelector<HTMLElement>('[role="menuitem"]:not([data-disabled])')
        ?.focus({ preventScroll: true }),
    );
    return () => cancelAnimationFrame(frame);
  }, [open]);
  const ways = waysOf(actions);
  const named = (labels: string[]) => actions.filter((action) => labels.includes(action.label));
  const play = named([...playVerbs, ...liveVerbs]),
    keep = [...named(["Save", "Remove from Saved"]), ...named(["Details"])],
    first = [...play, ...ways, ...keep];
  const item = (action: MenuAction) =>
    action.node ? (
      <DropdownMenuItem key={action.label} render={action.node} />
    ) : (
      <DropdownMenuItem
        key={action.label}
        disabled={action.disabled}
        onClick={() => select(action.run)}
      >
        {playVerbs.includes(action.label) ? on(action.label) : action.label}
      </DropdownMenuItem>
    );
  return (
    <DropdownMenu
      loopFocus={false}
      // A finger beside it only closes it, as in an app; a mouse also presses what is there.
      modal={open && isTouch()}
      open={open}
      onOpenChange={(next, { reason, event }) => {
        const outside = reason === "outside-press";
        // Its button closes it by itself: closed here, that press would open it again.
        if (outside && event.target instanceof Node && trigger.current?.contains(event.target))
          return;
        onOpenChange(next, outside);
      }}
      onOpenChangeComplete={onOpenChangeComplete}
    >
      <DropdownMenuContent
        ref={content}
        align="end"
        className={cn(actions.some((action) => action.playOn) && "w-64")}
        anchor={anchor}
        data-tv-local-only={tvLocalOnly ? "" : undefined}
        // Back to the item or its "…", unless a press went elsewhere or Remove took the row away (its list moves focus on).
        finalFocus={() => {
          const to = opener.current ?? trigger.current;
          return !outside.current && to?.isConnected ? to : false;
        }}
      >
        <MenuLines>
          <PlayWays
            actions={ways}
            parts={menuParts}
            act={select}
            menu={{
              before: play.map(item),
              after: [...keep, ...actions.filter((action) => !first.includes(action))].map(item),
            }}
          />
        </MenuLines>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
