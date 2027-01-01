import { createFileRoute } from "@tanstack/react-router";
import { SavedPage } from "../sections/saved/SavedPage";
import { savedTabs, type SavedTab } from "../sections/saved/saved-tabs";

type Search = { tab?: SavedTab | "all"; q?: string; list?: string };
const text = (value: unknown) =>
  typeof value === "string" && value ? value : undefined;

export const Route = createFileRoute("/saved")({
  validateSearch: (search: Record<string, unknown>): Search => {
    return {
      tab:
        search.tab === "all"
          ? "all"
          : savedTabs.find((tab) => tab === search.tab),
      q: text(typeof search.q === "number" ? String(search.q) : search.q),
      list: text(search.list),
    };
  },
  component: SavedPage,
});
