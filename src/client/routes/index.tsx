import { createFileRoute } from "@tanstack/react-router";
import { HomePage } from "../sections/home/HomePage";

// The editor lives in the URL, so Back leaves it.
export const Route = createFileRoute("/")({
  validateSearch: (search: Record<string, unknown>): { edit?: true } => ({
    edit: search.edit === true ? true : undefined,
  }),
  component: HomePage,
});
