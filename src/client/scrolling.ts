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
