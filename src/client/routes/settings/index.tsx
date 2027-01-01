import { createFileRoute, redirect } from "@tanstack/react-router";
import { SettingsIndex } from "../../sections/settings/SettingsNav";
import { settingsPagePath } from "../../../shared/settings-pages";

export const Route = createFileRoute("/settings/")({
  beforeLoad: () => {
    if (matchMedia("(width >= 48rem)").matches)
      throw redirect({ href: settingsPagePath("device"), replace: true });
  },
  component: SettingsIndex,
});
