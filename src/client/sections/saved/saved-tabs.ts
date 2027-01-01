export const savedTabs = [
  "videos",
  "music",
  "channels",
  "lists",
  "played",
  "identified",
] as const;
export type SavedTab = (typeof savedTabs)[number];

export const tabToOpen = (saved: number, played: number): SavedTab | "all" =>
  !saved && played ? "played" : "all";
