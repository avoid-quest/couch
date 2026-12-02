// A mouse wider than a phone (Settings' own 48rem): there, as on the TV, a panel hangs from its button; a phone's
// rises from the bottom.
const desktopQuery = "(min-width: 48rem) and (pointer: fine)";
export const subscribeDesktop = (onChange: () => void) => {
  const media = window.matchMedia(desktopQuery);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
};
export const isDesktop = () => window.matchMedia(desktopQuery).matches;
