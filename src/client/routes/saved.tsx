import { createFileRoute } from "@tanstack/react-router";
import { SavedPage } from "../sections/saved/SavedPage";
import { savedTabs, type SavedTab } from "../sections/saved/saved-tabs";

type Search = { tab?: SavedTab | "all"; q?: string; list?: string };
const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);

// What Saved shows lives in the URL, so Back and the player return to it.
export const Route = createFileRoute("/saved")({
  validateSearch: (search: Record<string, unknown>): Search => {
    return {
      // Named even when it's nothing: the router would keep the address's own.
      tab: search.tab === "all" ? "all" : savedTabs.find((tab) => tab === search.tab),
      // A number typed as a search comes back as one.
      q: text(typeof search.q === "number" ? String(search.q) : search.q),
      list: text(search.list),
    };
  },
  component: SavedPage,
});
