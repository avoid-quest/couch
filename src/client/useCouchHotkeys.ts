import { useHotkeys, type RegisterableHotkey } from "@tanstack/react-hotkeys";

type Shortcut = {
  hotkey: RegisterableHotkey;
  action: () => void;
  enabled?: boolean;
  backgroundOnly?: boolean;
};
const overlays =
  '[role="dialog"]:not([data-beside]), [role="alertdialog"], [role="menu"], [role="listbox"], [data-slot="popover-content"]';
const controls =
  'button, a, input, select, textarea, video, audio, [tabindex]:not([tabindex="-1"]), [role="slider"], [role="button"]';

const isBackground = (target: Element | null | undefined) =>
  !target?.closest(controls);

export function useCouchHotkeys(shortcuts: Shortcut[]) {
  const active = shortcuts.filter(({ enabled }) => enabled !== false);
  useHotkeys(
    active.map(({ hotkey, action, backgroundOnly }) => ({
      hotkey,
      callback: (event) => {
        const target =
          event.target instanceof HTMLElement
            ? event.target
            : document.activeElement;
        if (event.defaultPrevented || event.isComposing || event.repeat) return;
        if (hotkey === "," && event.key !== ",") return;
        if (
          target?.closest(
            '[contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"]'
          )
        )
          return;
        if (
          [...document.querySelectorAll(overlays)].some(
            (element) => !element.closest("[hidden], [data-closed]")
          )
        )
          return;
        if (
          backgroundOnly &&
          (!isBackground(target) ||
            window.getSelection()?.isCollapsed === false)
        )
          return;
        if (
          location.pathname === "/search" &&
          /^[A-Za-z0-9]$/u.test(event.key) &&
          isBackground(target)
        )
          return;
        event.preventDefault();
        action();
      },
    })),
    { ignoreInputs: true, preventDefault: false, stopPropagation: false }
  );
}
