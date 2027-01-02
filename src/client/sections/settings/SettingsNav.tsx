import { ButtonLink, useIsDesktop } from "@avoid.quest/ui";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  Blocks,
  ChevronRight,
  Download,
  MonitorSpeaker,
  Network,
  Play,
  Speaker,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";

import { DeviceIcon } from "@/components/DeviceIcon";
import { PageHeader } from "@/components/PageHeader";
import { cn } from "@/lib/utils";
import { focusPageControl } from "@/navigation";
import { SearchHere } from "@/page-field";
import { updateReady } from "@/sections/updates/update-presentation";
import { deviceId } from "@/session/device-id";
import { useSessionGate } from "@/session/session-context";
import { useUpdateCenter } from "@/session/update-center";

import {
  settingsPages,
  type SettingsPage,
} from "../../../shared/settings-pages";
import { useOpenSetting } from "./open-setting";
import { useSettingsSearch, type Setting } from "./settings-list";
import { pageLabel, useCanOpen, useCaretakers } from "./settings-scope";

const sections: { id: SettingsPage; icon?: LucideIcon }[] = [
  { id: "device" },
  { id: "devices", icon: MonitorSpeaker },
  { id: "playback", icon: Play },
  { id: "sources", icon: Blocks },
  { id: "tv", icon: Speaker },
  { id: "network", icon: Network },
  { id: "updates", icon: Download },
];

function Found({
  settings,
  onShow,
}: {
  settings: Setting[];
  onShow: (setting: Setting) => void;
}) {
  if (!settings.length)
    return (
      <output className="text-body text-muted-foreground block py-3">
        No settings found
      </output>
    );
  return (
    <ul className="grid divide-y">
      {settings.map((setting) => (
        <li key={`${setting.page} ${setting.label}`}>
          <button
            type="button"
            className="grid min-h-14 w-full cursor-pointer content-center gap-0.5 rounded-md py-2 text-left"
            onClick={() => onShow(setting)}
          >
            <span className="text-body font-medium text-pretty">
              {setting.label}
            </span>
            <span className="text-meta text-muted-foreground">
              {pageLabel(setting.page)}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export function SettingsNav({
  active,
  index = false,
}: {
  active?: SettingsPage;
  index?: boolean;
}) {
  const navigate = useNavigate();
  const { tvPresentation } = useSessionGate();
  const isDesktop = useIsDesktop();
  const canOpen = useCanOpen();
  const caretakers = useCaretakers();
  const { targets } = useUpdateCenter();
  const isUpdateReady = targets.some((target) => updateReady(target.state));
  const current = active?.startsWith("source-") ? "sources" : active;
  const [text, setText] = useState("");
  const found = useSettingsSearch(text);
  const open = useOpenSetting();
  const show = (setting: Setting) => {
    setText("");
    open(setting);
  };
  return (
    <nav
      data-nav-rail={index ? undefined : ""}
      aria-label="Settings pages"
      className={
        index
          ? "grid gap-4"
          : // oxlint-disable-next-line shadcn/no-arbitrary-values -- It stays 2rem under the header while the page scrolls.
            "hidden min-w-0 flex-col gap-4 md:sticky md:top-[calc(var(--top-bar,4rem)+2rem)] md:flex"
      }
    >
      {!tvPresentation && (index || isDesktop) && (
        <SearchHere
          label="Settings"
          value={text}
          onChange={setText}
          onEnter={() => found[0] && show(found[0])}
        />
      )}
      {text.trim() ? (
        <Found settings={found} onShow={show} />
      ) : (
        <div className={index ? "grid divide-y" : "grid gap-1"}>
          {sections
            .filter(({ id }) => canOpen(id))
            .map(({ id, icon: Icon }, row) => (
              <ButtonLink
                key={id}
                variant="ghost"
                tone={index || current === id ? "strong" : "muted"}
                className={
                  index
                    ? // oxlint-disable-next-line shadcn/no-restyle -- On a phone the pages are lines of a list, from edge to edge.
                      "h-auto min-h-14 w-full justify-start rounded-none px-0"
                    : // oxlint-disable-next-line shadcn/no-restyle -- The page that is open is filled, without the edge of a filled button.
                      "h-control-lg dark:aria-[current=page]:bg-secondary w-full justify-start px-3.5"
                }
                data-settings-page={id}
                data-page-first={
                  (index ? row === 0 : current === id) || undefined
                }
                aria-current={current === id ? "page" : undefined}
                render={
                  <Link
                    to={settingsPages[id].path}
                    activeOptions={{ exact: true }}
                  />
                }
                onClick={(event) => {
                  if (
                    index ||
                    !tvPresentation ||
                    event.button ||
                    event.metaKey ||
                    event.ctrlKey ||
                    event.shiftKey ||
                    event.altKey
                  )
                    return;
                  event.preventDefault();
                  void navigate({ to: settingsPages[id].path }).then(() => {
                    const content = document.querySelector<HTMLElement>(
                      "[data-settings-content]"
                    );
                    if (content) focusPageControl(content);
                  });
                }}
              >
                {Icon ? (
                  <Icon aria-hidden="true" className="size-5" />
                ) : (
                  <DeviceIcon device={{ id: deviceId() }} className="size-5" />
                )}
                <span className="min-w-0 truncate">{pageLabel(id)}</span>
                {id === "updates" && isUpdateReady && (
                  <span
                    className={cn(
                      "size-2 rounded-xs bg-current",
                      !index && "ml-auto"
                    )}
                  >
                    <span className="sr-only">, update ready</span>
                  </span>
                )}
                {index && (
                  <ChevronRight
                    aria-hidden="true"
                    className="text-muted-foreground ml-auto size-4.5"
                  />
                )}
              </ButtonLink>
            ))}
        </div>
      )}
      {caretakers && (
        <p
          className={cn(
            "text-meta text-muted-foreground text-pretty",
            !index && "px-3.5"
          )}
        >
          {caretakers}
        </p>
      )}
    </nav>
  );
}

export function SettingsIndex() {
  return (
    <section aria-label="Settings" data-page="Settings">
      <PageHeader title="Settings" className="mb-4" />
      <SettingsNav index />
    </section>
  );
}
