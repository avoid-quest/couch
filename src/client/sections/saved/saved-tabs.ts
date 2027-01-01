// On their own: the route reads them before Saved itself loads. Without one, and with an earlier address's "later", Saved
// opens where there is something (tabToOpen).
export const savedTabs = ["videos", "music", "channels", "lists", "played", "identified"] as const;
export type SavedTab = (typeof savedTabs)[number];

/** Where Saved opens: on all of it, or while nothing is saved yet on what was played. */
export const tabToOpen = (saved: number, played: number): SavedTab | "all" =>
  !saved && played ? "played" : "all";
