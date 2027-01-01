import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@avoid.quest/ui";
import { useRef, type RefObject } from "react";

import { cn } from "@/lib/utils";
import { isByKeys } from "@/navigation";
import { isTouch } from "@/session/presentation";

import { waysOf } from "./PlayOn";
import { MenuLines, menuParts, PlayWays } from "./PlayWays";
import type { MenuAction } from "./RowMenu";

const playVerbs = ["Play", "Continue", "Play all"];
const liveVerbs = ["Join", "Sharing"];

export default function RowMenuItems({
  open,
  opener,
  trigger,
  actions,
  on,
  select,
  onOpenChange,
  onOpenChangeComplete,
  tvLocalOnly,
}: {
  open: boolean;
  opener: RefObject<HTMLElement | null>;
  trigger: RefObject<HTMLButtonElement | null>;
  actions: MenuAction[];
  on: (label: string) => string;
  select: (run?: () => void) => void;
  onOpenChange: (open: boolean) => void;
  onOpenChangeComplete: () => void;
  tvLocalOnly: boolean;
}) {
  const outside = useRef(false);
  const ways = waysOf(actions);
  const named = (labels: string[]) =>
    actions.filter((action) => labels.includes(action.label));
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
      modal={open && isTouch()}
      open={open}
      opener={trigger}
      isByKeys={isByKeys}
      onOpenChange={(next, { reason }) => {
        outside.current = reason === "outside-press";
        onOpenChange(next);
      }}
      onOpenChangeComplete={onOpenChangeComplete}
    >
      <DropdownMenuContent
        align="end"
        className={cn(actions.some((action) => action.playOn) && "w-64")}
        data-tv-local-only={tvLocalOnly ? "" : undefined}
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
              after: [
                ...keep,
                ...actions.filter((action) => !first.includes(action)),
              ].map(item),
            }}
          />
        </MenuLines>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
