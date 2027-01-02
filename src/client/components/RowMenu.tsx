import { Button, lazyPart } from "@avoid.quest/ui";
import { MoreHorizontal } from "lucide-react";
import {
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type HTMLAttributes,
  type MouseEvent,
  type PointerEvent,
  type ReactElement,
  type TouchEvent,
  useCallback,
} from "react";

import { startHold } from "@/hold";
import { devicesFor } from "@/session/play-ways";
import { failed } from "@/toasts";

import type { PlayOutput } from "../../shared/play-on";
import { LoadBoundary } from "./LoadBoundary";
import { usePlayOn } from "./PlayOn";

const RowMenuItems = lazyPart(() => import("./RowMenuItems"));

export type MenuAction = {
  label: string;
  disabled?: boolean;
  run?: () => void;
  node?: ReactElement;
  playOn?: (on: PlayOutput[]) => void;
  oneDevice?: boolean;
  soundOnly?: boolean;
  sharingDeviceId?: string;
  liveAudio?: boolean;
};
type PressAction = MenuAction & { run: () => void };
export type PlayOnAction = MenuAction & {
  playOn: (on: PlayOutput[]) => void;
};
export const canPress = (action: MenuAction): action is PressAction =>
  !!action.run;
export const canPlayOn = (action: MenuAction): action is PlayOnAction =>
  !!action.playOn;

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
const emptyItemProps: ItemProps = {};
const queueVerbs = ["Queue", "Queue all", "Play next"];

export function useItemMenu(actions: MenuAction[]) {
  const { devices, on, queueAllowed } = usePlayOn();
  const shown = actions.filter(
    (action) =>
      (queueAllowed !== false || !queueVerbs.includes(action.label)) &&
      (!action.playOn || devicesFor(action, devices).length > 0)
  );
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const press = useRef<{ release: () => boolean; x: number; y: number } | null>(
    null
  );
  const held = useRef(false);
  const openFromButton = () => {
    opener.current = null;
    setOpen(true);
  };
  if (!shown.length)
    return {
      shown,
      on,
      open: false,
      setOpen,
      openFromButton,
      opener,
      item: emptyItemProps,
      target: {},
    };
  const openFrom = (item: HTMLElement, target: EventTarget) => {
    const control =
      target instanceof Element
        ? target.closest<HTMLElement>("button, a[href]")
        : null;
    opener.current =
      control && item.contains(control)
        ? control
        : item.querySelector<HTMLElement>("[data-item-menu]");
    RowMenuItems.preload();
    setOpen(true);
  };
  const cancel = () => {
    press.current?.release();
    press.current = null;
  };
  const item: ItemProps = {
    className: "group/menu select-none [-webkit-touch-callout:none]",
    onContextMenu: (event: MouseEvent<HTMLElement>) => {
      event.preventDefault();
      if (press.current) held.current = true;
      cancel();
      if (own(event)) openFrom(event.currentTarget, event.target);
    },
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      held.current = false;
      if (event.pointerType !== "touch" || !own(event)) return;
      const { currentTarget: element, target } = event;
      press.current = {
        ...startHold(() => {
          held.current = true;
          openFrom(element, target);
        }),
        x: event.clientX,
        y: event.clientY,
      };
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      if (
        press.current &&
        Math.hypot(
          event.clientX - press.current.x,
          event.clientY - press.current.y
        ) > 10
      )
        cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onTouchEnd: (event: TouchEvent<HTMLElement>) => {
      if (held.current) event.preventDefault();
    },
    onClickCapture: (event: MouseEvent<HTMLElement>) => {
      if (held.current && event.detail) {
        event.preventDefault();
        event.stopPropagation();
        held.current = false;
      }
    },
  };
  return {
    shown,
    on,
    open,
    setOpen,
    openFromButton,
    opener,
    item,
    target: { "data-item-menu": "" },
  };
}

export function ItemMenu({
  menu,
  title,
  runAfterClose = false,
  ...props
}: {
  menu: ReturnType<typeof useItemMenu>;
  title: string;
  runAfterClose?: boolean;
} & ComponentProps<typeof Button>) {
  const [mounted, setMounted] = useState(menu.open);
  if (menu.open && !mounted) setMounted(true);
  const trigger = useRef<HTMLButtonElement>(null);
  const [isTvLocal, setIsTvLocal] = useState(false);
  const keepTrigger = useCallback((button: HTMLButtonElement | null) => {
    trigger.current = button;
    setIsTvLocal(!!button?.closest("[data-tv-local-only], .tv-local-only"));
  }, []);
  const acted = useRef(false);
  const deferred = useRef<(() => void) | undefined>(undefined);
  const select = (run?: () => void) => {
    acted.current = true;
    if (runAfterClose) deferred.current = run;
    else {
      (opener.current ?? trigger.current)?.focus();
      run?.();
    }
  };
  const { opener } = menu;
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- A row that goes by its own menu gives the focus to the next one.
  useLayoutEffect(
    () => () => {
      const from = opener.current ?? trigger.current,
        item = from?.closest("li"),
        list = item?.parentElement;
      if (
        !acted.current ||
        !from ||
        !item ||
        !list ||
        !item.contains(document.activeElement)
      )
        return;
      const index = [...list.children].indexOf(item),
        same = from.matches("[data-row-options]")
          ? "[data-row-options]"
          : "[data-item-menu]";
      requestAnimationFrame(() => {
        if (!list.isConnected || document.activeElement !== document.body)
          return;
        const next = list.children[Math.min(index, list.children.length - 1)],
          stop = ":is(button, a[href]):not(:disabled):not([tabindex='-1'])";
        (
          next?.querySelector<HTMLElement>(same + stop) ??
          next?.querySelector<HTMLElement>(stop)
        )?.focus();
      });
    },
    [opener]
  );
  if (!menu.shown.length) return null;
  const openFromTrigger = () => {
    setMounted(true);
    menu.openFromButton();
  };
  return (
    <>
      <Button
        ref={keepTrigger}
        variant="ghost"
        size="icon"
        data-row-options
        aria-label={`Options for ${title}`}
        aria-haspopup="menu"
        aria-expanded={menu.open}
        onPointerEnter={RowMenuItems.preload}
        onFocus={RowMenuItems.preload}
        onClick={() => (menu.open ? menu.setOpen(false) : openFromTrigger())}
        onKeyDown={(event) => {
          if (
            !menu.open &&
            (event.key === "ArrowDown" || event.key === "ArrowUp")
          ) {
            event.preventDefault();
            openFromTrigger();
          }
        }}
        {...props}
      >
        <MoreHorizontal aria-hidden="true" />
      </Button>
      {mounted && (
        <LoadBoundary
          title="Options didn't load"
          onError={(error) => {
            setMounted(false);
            menu.setOpen(false);
            failed("Options didn't load", error, {
              retry: () => {
                setMounted(true);
                menu.setOpen(true);
              },
            });
          }}
        >
          <RowMenuItems
            open={menu.open}
            opener={opener}
            trigger={trigger}
            actions={menu.shown}
            on={menu.on}
            select={select}
            onOpenChange={menu.setOpen}
            onOpenChangeComplete={() => {
              const run = deferred.current;
              deferred.current = undefined;
              if (run) setTimeout(run);
            }}
            tvLocalOnly={isTvLocal}
          />
        </LoadBoundary>
      )}
    </>
  );
}

export function RowOptions({
  title,
  actions,
  disabled,
}: {
  title: string;
  actions: MenuAction[];
  disabled?: boolean;
}) {
  return (
    <ItemMenu
      menu={useItemMenu(actions)}
      title={title}
      disabled={disabled}
      runAfterClose
    />
  );
}
