import { createFileRoute, retainSearchParams } from "@tanstack/react-router";

import { readItemSearch } from "../detail-navigation";
import { ItemPage } from "../sections/details/ItemPage";

export const Route = createFileRoute("/item")({
  validateSearch: readItemSearch,
  search: { middlewares: [retainSearchParams(["from"])] },
  component: ItemPage,
});
