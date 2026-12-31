import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type HTMLAttributes,
  type MouseEvent,
  type PointerEvent,
  type ReactElement,
  type TouchEvent,
} from "react";
import { MoreHorizontal } from "lucide-react";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@avoid.quest/ui";
import { startHold } from "@/hold";
import { isTouch } from "@/session/presentation";
import { usePlayOn, waysOf } from "./PlayOn";
import { MenuLines, menuParts, PlayWays } from "./PlayWays";
import { devicesFor } from "@/session/play-ways";
import type { PlayOutput } from "../../shared/play-on";
import { isByKeys } from "@/navigation";
import { cn } from "@/lib/utils";

/**
 * One verb in a menu. playOn makes it "Play on", a group of the online Devices, where several can be ticked unless
 * oneDevice, each with its picture and sound apart unless soundOnly; node is its own item, such as a link.
 */
export type MenuAction = {
  label: string;
  disabled?: boolean;
  pressed?: boolean;
  run?: () => void;
  node?: ReactElement;
  playOn?: (on: PlayOutput[]) => void;
  oneDevice?: boolean;
  soundOnly?: boolean;
  sharingDeviceId?: string;
  liveAudio?: boolean;
};

const playVerbs = ["Play", "Resume", "Play all"];
// A Live source is joined here, or already shared from here.
const liveVerbs = ["Join", "Sharing"];
// Its verbs in one order: Play, Play on… and the other ways to play it, Save, Details, then the rest.
function Items({
  actions,
  on,
  select,
}: {
  actions: MenuAction[];
  on: (label: string) => string;
  select: (run?: () => void) => void;
}) {
  const ways = waysOf(actions);
  const named = (labels: string[]) => actions.filter((action) => labels.includes(action.label));
  const play = named([...playVerbs, ...liveVerbs]),
    keep = [...named(["Save", "Saved"]), ...named(["Details"])],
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
  );
}

const own = (event: { currentTarget: Element; target: EventTarget }) =>
  event.target instanceof Node && event.currentTarget.contains(event.target);
type ItemProps = Pick<
  HTMLAttributes<HTMLElement>,
  | "className"
  | "onContextMenu"
  | "onPointerDown"
  | "onPointerMove"
  | "onPointerUp"
  | "onPointerCancel"
  | "onTouchEnd"
  | "onClickCapture"
>;

const queueVerbs = ["Queue", "Queue all", "Play next"];

/**
 * An item's one menu, for a row or a tile. Spread `item` on the item and `target` on its primary target (its press);
 * `ItemMenu` draws the "…" and the menu. Every way in opens it the same way: the "…"; right-click, the keyboard's
 * menu key and Shift+F10, which reach the item as `contextmenu`; a long press on touch; and a held OK on a remote,
 * which navigation.ts turns into `contextmenu` on a target marked `data-item-menu`.
 */
export function useItemMenu(actions: MenuAction[]) {
  const { devices, on, queueAllowed } = usePlayOn();
  // Play on waits for a second online Device, so it alone never makes a menu.
  const shown = actions.filter(
    (action) =>
      (queueAllowed !== false || !queueVerbs.includes(action.label)) &&
      (!action.playOn || devicesFor(action, devices).length > 0),
  );
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const press = useRef<{ release: () => boolean; x: number; y: number } | null>(null);
  const held = useRef(false);
  if (!shown.length)
    return { shown, on, open: false, setOpen, opener, item: {} as ItemProps, target: {} };
  // Focus comes back to what opened it: the control pressed, else the item's primary target.
  const openFrom = (item: HTMLElement, target: EventTarget) => {
    const control =
      target instanceof Element ? target.closest<HTMLElement>("button, a[href]") : null;
    opener.current =
      control && item.contains(control)
        ? control
        : item.querySelector<HTMLElement>("[data-item-menu]");
    setOpen(true);
  };
  const cancel = () => {
    press.current?.release();
    press.current = null;
  };
  const item: ItemProps = {
    // No text selection or iOS link preview on a long press.
    className: "group/menu select-none [-webkit-touch-callout:none]",
    // A portal's events reach the item through React, so only the item's own open its menu.
    onContextMenu: (event: MouseEvent<HTMLElement>) => {
      event.preventDefault();
      if (press.current) held.current = true;
      cancel();
      if (own(event)) openFrom(event.currentTarget, event.target);
    },
    // iOS fires no contextmenu, so a touch held still opens the menu (Android fires one too, above).
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      held.current = false;
      if (event.pointerType !== "touch" || !own(event)) return;
      const { currentTarget: item, target } = event;
      press.current = {
        ...startHold(() => {
          held.current = true;
          openFrom(item, target);
        }),
        x: event.clientX,
        y: event.clientY,
      };
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      if (
        press.current &&
        Math.hypot(event.clientX - press.current.x, event.clientY - press.current.y) > 10
      )
        cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    // A long press ends without the mouse events, focus and click a tap makes, which would close the menu or press the item.
    onTouchEnd: (event: TouchEvent<HTMLElement>) => {
      if (held.current) event.preventDefault();
    },
    // Not every browser drops that click for a prevented touchend, so a click a held press still makes stops here once.
    // A keyboard's click (detail 0) never does: Enter after a long press must still press the item.
    onClickCapture: (event: MouseEvent<HTMLElement>) => {
      if (held.current && event.detail) {
        event.preventDefault();
        event.stopPropagation();
        held.current = false;
      }
    },
  };
  return { shown, on, open, setOpen, opener, item, target: { "data-item-menu": "" } };
}

/** Secondary verbs beside a settings row's main control. */
export function RowOptions({
  title,
  actions,
  disabled,
}: {
  title: string;
  actions: MenuAction[];
  disabled?: boolean;
}) {
  return <ItemMenu menu={useItemMenu(actions)} title={title} disabled={disabled} runAfterClose />;
}

/**
 * The item's "…" ("Options for {title}") and its one menu, a controlled DropdownMenu. It hangs from the "…", or from
 * the whole item where the "…" is hidden (a row whose page holds its verbs), so it opens in one place whatever opened
 * it. The "…" shows on touch screens, and elsewhere while the item is hovered or holds focus.
 */
export function ItemMenu({
  menu,
  title,
  hidden = false,
  runAfterClose = false,
  className,
  ...props
}: {
  menu: ReturnType<typeof useItemMenu>;
  title: string;
  hidden?: boolean;
  runAfterClose?: boolean;
} & ComponentProps<typeof Button>) {
  const trigger = useRef<HTMLButtonElement>(null);
  const place = useRef<HTMLSpanElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const outside = useRef(false);
  const acted = useRef(false);
  const deferred = useRef<(() => void) | undefined>(undefined);
  // A verb runs from the item, not the closing menu, so what it records (Details' opener, Up next's removal) is the item.
  const select = (run?: () => void) => {
    acted.current = true;
    if (runAfterClose) deferred.current = run;
    else {
      (menu.opener.current ?? trigger.current)?.focus();
      run?.();
    }
  };
  // Opened by the keys (a held OK, the menu key), it lands on its first verb, as from its "…".
  useEffect(() => {
    if (!menu.open || !menu.opener.current || !isByKeys()) return;
    const frame = requestAnimationFrame(() =>
      content.current
        ?.querySelector<HTMLElement>('[role="menuitem"]:not([data-disabled])')
        ?.focus({ preventScroll: true }),
    );
    return () => cancelAnimationFrame(frame);
  }, [menu.open]);
  // A verb that takes its own item away (Remove, Saved) leaves focus with the item's neighbour in its list or shelf, on
  // the same control where it has one; a list with its own rule (Up next, Library) has moved it already.
  useLayoutEffect(
    () => () => {
      const from = menu.opener.current ?? trigger.current,
        item = from?.closest("li"),
        list = item?.parentElement;
      if (!acted.current || !item || !list || !item.contains(document.activeElement)) return;
      const index = [...list.children].indexOf(item),
        same = from!.matches("[data-row-options]") ? "[data-row-options]" : "[data-item-menu]";
      requestAnimationFrame(() => {
        if (!list.isConnected || document.activeElement !== document.body) return;
        const next = list.children[Math.min(index, list.children.length - 1)],
          stop = ":is(button, a[href]):not(:disabled):not([tabindex='-1'])";
        (
          next?.querySelector<HTMLElement>(same + stop) ?? next?.querySelector<HTMLElement>(stop)
        )?.focus();
      });
    },
    [],
  );
  if (!menu.shown.length) return null;
  return (
    <DropdownMenu
      loopFocus={false}
      // A finger beside it only closes it, as in an app; a mouse also presses what is there.
      modal={menu.open && isTouch()}
      open={menu.open}
      onOpenChange={(open, { reason }) => {
        if (open) menu.opener.current = null;
        outside.current = reason === "outside-press";
        menu.setOpen(open);
      }}
      // A settings confirmation opens once the menu is gone and, a turn later, gave the focus back: so the confirmation
      // keeps it, and Cancel returns to the row.
      onOpenChangeComplete={() => {
        const run = deferred.current;
        deferred.current = undefined;
        if (run) setTimeout(run);
      }}
    >
      {hidden ? (
        <span ref={place} aria-hidden="true" className="pointer-events-none absolute inset-0" />
      ) : (
        <DropdownMenuTrigger
          ref={trigger}
          render={<Button variant="ghost" size="icon" className={className} {...props} />}
          data-row-options
          aria-label={`Options for ${title}`}
        >
          <MoreHorizontal aria-hidden="true" />
        </DropdownMenuTrigger>
      )}
      <DropdownMenuContent
        ref={content}
        align="end"
        className={cn(menu.shown.some((action) => action.playOn) && "w-64")}
        anchor={hidden ? place : undefined}
        data-tv-local-only={
          trigger.current?.closest("[data-tv-local-only], .tv-local-only") ? "" : undefined
        }
        // Back to the item or its "…", unless a press went elsewhere or Remove took the row away (its list moves focus on).
        finalFocus={() => {
          const to = menu.opener.current ?? trigger.current;
          return !outside.current && to?.isConnected ? to : false;
        }}
      >
        <Items actions={menu.shown} on={menu.on} select={select} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
