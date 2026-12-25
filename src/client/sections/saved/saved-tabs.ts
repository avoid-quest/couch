// On their own: the route reads them before Saved itself loads.
export const savedTabs = ["later", "channels", "lists", "played", "identified"] as const;
export type SavedTab = (typeof savedTabs)[number];
