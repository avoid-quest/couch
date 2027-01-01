import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/find")({
  beforeLoad: ({ location }) => {
    const search = new URLSearchParams(location.searchStr),
      browse = search.get("browse");
    search.delete("browse");
    const path =
      browse === "radio"
        ? "/radio"
        : browse === "live-tv"
          ? "/live-tv"
          : "/search";
    redirect({
      href: `${path}${search.size ? `?${search}` : ""}`,
      replace: true,
      throw: true,
    });
  },
});
