import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/discover/$")({
  beforeLoad: ({ location, params }) => {
    const page = ["radio", "live-tv"].includes(params._splat ?? "")
      ? `/${params._splat}`
      : "/";
    redirect({
      href: page === "/" ? "/" : `${page}${location.searchStr}`,
      replace: true,
      throw: true,
    });
  },
});
