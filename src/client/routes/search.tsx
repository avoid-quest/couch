import { createFileRoute, redirect } from "@tanstack/react-router";

import { readSearchState } from "../search-route";
import { SearchPage } from "../sections/find/SearchPage";

export const Route = createFileRoute("/search")({
  beforeLoad: ({ location }) => {
    const searchState = readSearchState(location.searchStr);
    if (!searchState.query) redirect({ href: "/", replace: true, throw: true });
    return { searchState };
  },
  component: SearchPage,
});
