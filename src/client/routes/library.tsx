import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/library")({
  beforeLoad: ({ location }) => {
    throw redirect({ href: `/saved${location.searchStr}`, replace: true });
  },
});
