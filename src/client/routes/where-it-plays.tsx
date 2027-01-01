import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/where-it-plays")({
  beforeLoad: () => {
    throw redirect({ href: "/", replace: true });
  },
});
