import { createFileRoute, redirect } from "@tanstack/react-router";

import { readSearchState } from "../search-route";
import { SearchPage } from "../sections/find/SearchPage";

export const Route = createFileRoute("/search")({
  beforeLoad: ({ location }) => {
    const searchState = readSearchState(location.searchStr);
    if (!searchState.query) throw redirect({ href: "/", replace: true });
    return { searchState };
  },
  component: SearchPage,
});
