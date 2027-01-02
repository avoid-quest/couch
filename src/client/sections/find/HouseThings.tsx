import { lazyPart } from "@avoid.quest/ui";
import { Settings } from "lucide-react";
import { useState } from "react";

import { LoadBoundary } from "@/components/LoadBoundary";
import { MediaList, MediaRow } from "@/components/MediaRow";
import { ShelfHeading } from "@/components/Shelf";
import { ignore } from "@/ignore";
import { Device } from "@/sections/mixer/DeviceRow";
import { PlaceList } from "@/sections/mixer/PlaceList";
import { settingPlace, useOpenSetting } from "@/sections/settings/open-setting";
import type { Setting } from "@/sections/settings/settings-list";
import { isTvPresentation } from "@/session/presentation";
import { useSessionGate } from "@/session/session-context";
import { choosesPlace, type Row } from "@/session/where-it-plays";

import { settingsPages } from "../../../shared/settings-pages";

const DevicePage = lazyPart(() =>
  import("@/sections/mixer/SoundPage").then((loaded) => ({
    default: loaded.DevicePage,
  }))
);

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
          <PlaceList {...props} rows={rows} onChosen={ignore} />
        ) : (
          <ul aria-label="Devices" className="grid">
            {rows.map((row) => (
              <li key={row.device.id} onPointerEnter={DevicePage.preload}>
                <Device
                  {...props}
                  row={row}
                  onOpen={() =>
                    setOpened(opened === row.device.id ? null : row.device.id)
                  }
                />
                {opened === row.device.id && (
                  <div className="grid gap-1 pl-6">
                    <LoadBoundary title="Device settings didn't load">
                      <DevicePage {...props} row={row} />
                    </LoadBoundary>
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
            art={
              <span className="text-muted-foreground grid place-items-center">
                <Settings className="size-5" />
              </span>
            }
            title={setting.label}
            meta={settingPlace(setting)}
            primary={{
              label: "Open",
              href:
                setting.page === "home"
                  ? "/?edit=true"
                  : settingsPages[setting.page].path,
              onClick: () => open(setting),
            }}
          />
        ))}
      </MediaList>
    </section>
  );
}
