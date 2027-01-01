import { createFileRoute } from "@tanstack/react-router";

import { HomePage } from "../sections/home/HomePage";

export const Route = createFileRoute("/")({
  validateSearch: (search: Record<string, unknown>): { edit?: true } => ({
    edit: search.edit === true ? true : undefined,
  }),
  component: HomePage,
});
