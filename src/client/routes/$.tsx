import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/$")({
  beforeLoad: () => {
    redirect({ href: "/", throw: true });
  },
});
