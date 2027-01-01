import { createFileRoute, redirect } from "@tanstack/react-router";

import {
  homeEditorAliases,
  settingsAliases,
  settingsPagePath,
} from "../../../shared/settings-pages";

export const Route = createFileRoute("/settings/$")({
  beforeLoad: ({ location }) => {
    const path = location.pathname.replace(/\/$/, "");
    if (homeEditorAliases.includes(path))
      throw redirect({ to: "/", search: { edit: true }, replace: true });
    const page = settingsAliases[path] ?? "device";
    throw redirect({ href: settingsPagePath(page), replace: true });
  },
});
