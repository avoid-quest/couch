import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/discover/")({
  beforeLoad: () => {
    redirect({ href: "/", replace: true, throw: true });
  },
});
