import { useHotkeys, type RegisterableHotkey } from "@tanstack/react-hotkeys";

type Shortcut = {
  hotkey: RegisterableHotkey;
  action: () => void;
  enabled?: boolean;
  backgroundOnly?: boolean;
};
// A list beside the player covers nothing, so the keys are still the player's.
const overlays =
  '[role="dialog"]:not([data-beside]), [role="alertdialog"], [role="menu"], [role="listbox"], [data-slot="popover-content"]';
// A tabindex of -1 marks a focus target, such as the player's picture or a page's heading, not a control.
const controls =
  'button, a, input, select, textarea, video, audio, [tabindex]:not([tabindex="-1"]), [role="slider"], [role="button"]';

/** Whether a key pressed on `target` is the shortcuts' to take: nothing focused, or a focus target rather than a control. */
const isBackground = (target: Element | null | undefined) => !target?.closest(controls);

// Open layers and focused controls keep ownership of their keyboard input.
export function useCouchHotkeys(shortcuts: Shortcut[]) {
  const active = shortcuts.filter(({ enabled }) => enabled !== false);
  useHotkeys(
    active.map(({ hotkey, action, backgroundOnly }) => ({
      hotkey,
      callback: (event) => {
        const target = event.target instanceof HTMLElement ? event.target : document.activeElement;
        if (event.defaultPrevented || event.isComposing || event.repeat) return;
        if (hotkey === "," && event.key !== ",") return;
        if (
          target?.closest(
            '[contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"]',
          )
        )
          return;
        if (
          [...document.querySelectorAll(overlays)].some(
            (element) => !element.closest("[hidden], [data-closed]"),
          )
        )
          return;
        if (
          backgroundOnly &&
          (!isBackground(target) || window.getSelection()?.isCollapsed === false)
        )
          return;
        // On the search results, typing goes on with the query (HeaderSearch), so letters and digits are not shortcuts there.
        if (
          location.pathname === "/search" &&
          /^[a-z0-9]$/i.test(event.key) &&
          isBackground(target)
        )
          return;
        event.preventDefault();
        action();
      },
    })),
    { ignoreInputs: true, preventDefault: false, stopPropagation: false },
  );
}
