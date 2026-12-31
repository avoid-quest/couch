// On their own: the route reads them before Saved itself loads. Without one, Saved shows all of it; an earlier address's
// "later" does too.
export const savedTabs = ["videos", "music", "channels", "lists", "played", "identified"] as const;
export type SavedTab = (typeof savedTabs)[number];
