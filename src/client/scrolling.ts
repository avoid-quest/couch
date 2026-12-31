/**
 * Once anything scrolls, what passes under a still pointer doesn't answer it (index.css): each tile would grow and cast its
 * shadow on its way through, which costs more than the scroll itself. A hand that moves the pointer wakes it.
 */
const root = document.documentElement;
const wake = () => {
  root.toggleAttribute("data-still", false);
  removeEventListener("pointermove", wake);
};

addEventListener(
  "scroll",
  () => {
    if (root.hasAttribute("data-still")) return;
    root.toggleAttribute("data-still", true);
    addEventListener("pointermove", wake, { passive: true });
  },
  { capture: true, passive: true },
);
