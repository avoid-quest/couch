import {
  homeEditorAliases,
  settingsAliases,
  settingsPageForPath,
  settingsPages,
} from "./settings-pages.ts";

const pagePaths: Record<string, string> = {
  Home: "/",
  Saved: "/saved",
  Remote: "/remote",
  Settings: "/settings",
  Search: "/search",
  Now: "/now",
};
export const browsePaths = ["/radio", "/live-tv"];
export const welcomePath = "/welcome";
const pairingPaths = ["/pair/tv", welcomePath];
const earlierPaths = [
  "/find",
  "/live",
  "/library",
  "/where-it-plays",
  "/discover",
  "/discover/radio",
  "/discover/live-tv",
];

export const frontendPaths = [
  "/item",
  "/collection",
  ...Object.values(pagePaths),
  ...browsePaths,
  ...pairingPaths,
  ...earlierPaths,
  ...Object.values(settingsPages).map((page) => page.path),
  ...Object.keys(settingsAliases),
  ...homeEditorAliases,
];

const detailSections = ["Home", "Search", "Saved"];
const sectionFrom = (from: unknown) =>
  detailSections.find((name) => name.toLowerCase() === from);
export const detailFrom = (section: string | undefined) =>
  detailSections.find((name) => name === section)?.toLowerCase();
export const readFrom = (from: unknown) => sectionFrom(from)?.toLowerCase();

export const sectionForPath = (
  pathname: string,
  search = ""
): string | undefined => {
  const clean = pathname.replace(/\/$/u, "") || "/";
  if (clean === "/item" || clean === "/collection")
    return sectionFrom(new URLSearchParams(search).get("from")) ?? "Home";
  if (browsePaths.includes(clean)) return "Home";
  const section = Object.keys(pagePaths).find(
    (name) => pagePaths[name] === clean
  );
  if (section) return section;
  return settingsPageForPath(pathname) ? "Settings" : undefined;
};
export const pathForSection = (section: string) =>
  pagePaths[section === "For later" ? "Saved" : section] ?? "/";
