/**
 * While anything scrolls, what passes under a still pointer doesn't answer it (index.css): each tile would grow and cast
 * its shadow on its way through, which costs more than the scroll itself.
 */
const root = document.documentElement;
// The next scroll event comes within a frame or two; by then it has stopped.
const settlesMs = 120;
let timer: ReturnType<typeof setTimeout> | undefined;

addEventListener(
  "scroll",
  () => {
    if (!timer) root.toggleAttribute("data-scrolling", true);
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      root.toggleAttribute("data-scrolling", false);
    }, settlesMs);
  },
  { capture: true, passive: true },
);
