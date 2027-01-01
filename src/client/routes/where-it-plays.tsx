import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/where-it-plays")({
  beforeLoad: () => {
    redirect({ href: "/", replace: true, throw: true });
  },
});
