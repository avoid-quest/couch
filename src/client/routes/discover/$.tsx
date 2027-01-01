import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/discover/$")({
  beforeLoad: ({ location, params }) => {
    const page = ["radio", "live-tv"].includes(params._splat ?? "")
      ? `/${params._splat}`
      : "/";
    throw redirect({
      href: page === "/" ? "/" : `${page}${location.searchStr}`,
      replace: true,
    });
  },
});
