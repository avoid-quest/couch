import {
  createFileRoute,
  retainSearchParams,
  stripSearchParams,
} from "@tanstack/react-router";

import { readCollectionSearch } from "../collection-pagination";
import { ProviderPage } from "../sections/find/ProviderPage";

export const Route = createFileRoute("/collection")({
  validateSearch: readCollectionSearch,
  search: {
    middlewares: [
      retainSearchParams(["from"]),
      stripSearchParams({ cursors: [], page: 1, filter: "" }),
    ],
  },
  component: ProviderPage,
});
