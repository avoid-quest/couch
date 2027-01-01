import { useNavigate } from "@tanstack/react-router";
import type { Setting } from "./settings-list";
import { pageLabel } from "./settings-scope";
import { settingsPages } from "../../../shared/settings-pages";

export const settingPlace = ({ label, page }: Setting) =>
  pageLabel(page) === label ? undefined : pageLabel(page);

export function useOpenSetting() {
  const navigate = useNavigate();
  return ({ label, page, advanced }: Setting) =>
    void (page === "home"
      ? navigate({ to: "/", search: { edit: true } })
      : navigate({
          to: settingsPages[page].path,
          state: { setting: { label, advanced } },
        }));
}
