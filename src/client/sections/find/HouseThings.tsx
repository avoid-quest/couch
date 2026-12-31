import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Settings } from "lucide-react";
import { MediaList, MediaRow } from "@/components/MediaRow";
import { ShelfHeading } from "@/components/Shelf";
import { Device } from "@/sections/mixer/DeviceRow";
import { PlaceList } from "@/sections/mixer/PlaceList";
import { DevicePage } from "@/sections/mixer/SoundPage";
import type { Setting } from "@/sections/settings/settings-list";
import { pageLabel } from "@/sections/settings/settings-scope";
import { isTvPresentation } from "@/session/presentation";
import { useSessionGate } from "@/session/session-context";
import { choosesPlace, type Row } from "@/session/where-it-plays";
import { settingsPages } from "../../../shared/settings-pages";

/** The page a setting is on, unless it has its name. */
export const settingPlace = ({ label, page }: Setting) =>
  pageLabel(page) === label ? undefined : pageLabel(page);

/** Opens a setting's page at its row, or Home in its editor. */
export function useOpenSetting() {
  const navigate = useNavigate();
  return ({ label, page, advanced }: Setting) =>
    void (page === "home"
      ? navigate({ to: "/", search: { edit: true } })
      : navigate({ to: settingsPages[page].path, state: { setting: { label, advanced } } }));
}

/** A device as in the mixer, so it plays or stops from here; its name opens its page. */
export function FoundDevices({ rows }: { rows: Row[] }) {
  const { state, connected, run } = useSessionGate();
  const [opened, setOpened] = useState<string | null>(null);
  if (!state || !rows.length) return null;
  const props = { state, connected, run };
  return (
    <section aria-label="Devices" className="grid min-w-0 gap-2">
      <ShelfHeading title="Devices" />
      <div className="max-w-xl">
        {choosesPlace(state, isTvPresentation()) ? (
          <PlaceList {...props} rows={rows} onChosen={() => {}} />
        ) : (
          <ul aria-label="Devices" className="grid">
            {rows.map((row) => (
              <li key={row.device.id}>
                <Device
                  {...props}
                  row={row}
                  onOpen={() => setOpened(opened === row.device.id ? null : row.device.id)}
                />
                {/* Its own page has the room to stand right under it here. */}
                {opened === row.device.id && (
                  <div className="grid gap-1 pl-6">
                    <DevicePage {...props} row={row} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

export function FoundSettings({ settings }: { settings: Setting[] }) {
  const open = useOpenSetting();
  if (!settings.length) return null;
  return (
    <section aria-label="Settings" className="grid min-w-0 gap-2">
      <ShelfHeading title="Settings" />
      <MediaList
        aria-label="Settings"
        className="grid gap-x-12 border-t-0 lg:grid-cols-2 [&>li]:border-0 [&>li]:py-1"
      >
        {settings.map((setting) => (
          <MediaRow
            key={`${setting.page}:${setting.label}`}
            compact
            art={
              <span className="grid place-items-center text-muted-foreground">
                <Settings className="size-5" />
              </span>
            }
            title={setting.label}
            meta={settingPlace(setting)}
            primary={{
              label: "Open",
              href: setting.page === "home" ? "/?edit=true" : settingsPages[setting.page].path,
              onClick: () => open(setting),
            }}
          />
        ))}
      </MediaList>
    </section>
  );
}
