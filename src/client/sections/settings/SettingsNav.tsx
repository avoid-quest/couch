import { Link, useNavigate } from "@tanstack/react-router";
import {
  Blocks,
  ChevronRight,
  Download,
  House,
  MonitorSpeaker,
  Network,
  Play,
  Speaker,
  type LucideIcon,
} from "lucide-react";
import { ButtonLink } from "@/components/ButtonLink";
import { DeviceIcon } from "@/components/DeviceIcon";
import { PageHeader } from "@/components/PageHeader";
import { cn } from "@/lib/utils";
import { focusPageControl } from "@/navigation";
import { updateReady } from "@/sections/updates/update-presentation";
import { deviceId } from "@/session/device-id";
import { useSessionGate } from "@/session/session-context";
import { useUpdateCenter } from "@/session/update-center";
import { settingsPages, type SettingsPage } from "../../../shared/settings-pages";
import { pageLabel, useCanOpen, useCaretakers } from "./settings-scope";

const sections: { id: SettingsPage; icon?: LucideIcon }[] = [
  { id: "device" },
  { id: "home", icon: House },
  { id: "devices", icon: MonitorSpeaker },
  { id: "playback", icon: Play },
  { id: "sources", icon: Blocks },
  { id: "tv", icon: Speaker },
  { id: "network", icon: Network },
  { id: "updates", icon: Download },
];

/**
 * Settings' sections: a list beside the page, with the current one marked. Below md, `/settings` is that list (`index`)
 * and each opens a page of its own.
 */
export function SettingsNav({ active, index = false }: { active?: SettingsPage; index?: boolean }) {
  const navigate = useNavigate();
  const { tvPresentation } = useSessionGate();
  const canOpen = useCanOpen();
  const caretakers = useCaretakers();
  const { targets } = useUpdateCenter();
  const isUpdateReady = targets.some((target) => updateReady(target.state));
  const current = active?.startsWith("source-") ? "sources" : active;
  return (
    <nav
      data-nav-rail={index ? undefined : ""}
      aria-label="Settings pages"
      className={
        index
          ? "grid"
          : "hidden min-w-0 flex-col gap-1 md:sticky md:top-[calc(var(--top-bar,4rem)+2rem)] md:flex"
      }
    >
      <div className={index ? "grid divide-y" : "contents"}>
        {sections
          .filter(({ id }) => canOpen(id))
          .map(({ id, icon: Icon }, row) => (
            <ButtonLink
              key={id}
              variant="ghost"
              className={
                index
                  ? "h-auto min-h-14 w-full justify-start gap-4 rounded-none px-0 text-(length:--text-body) font-medium text-foreground"
                  : "h-control-lg w-full justify-start gap-3 rounded-md px-3.5 text-(length:--text-body) font-normal text-muted-foreground hover:text-foreground dark:aria-[current=page]:bg-secondary aria-[current=page]:text-foreground"
              }
              data-settings-page={id}
              data-page-first={(index ? row === 0 : current === id) || undefined}
              aria-current={current === id ? "page" : undefined}
              render={<Link to={settingsPages[id].path} activeOptions={{ exact: true }} />}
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
                  const content = document.querySelector<HTMLElement>("[data-settings-content]");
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
                <span className={cn("size-2 rounded-full bg-current", !index && "ml-auto")}>
                  <span className="sr-only">, update ready</span>
                </span>
              )}
              {index && (
                <ChevronRight
                  aria-hidden="true"
                  className="ml-auto size-4.5 text-muted-foreground"
                />
              )}
            </ButtonLink>
          ))}
      </div>
      {caretakers && (
        <p className={cn("pt-4 text-meta text-pretty text-muted-foreground", !index && "px-3.5")}>
          {caretakers}
        </p>
      )}
    </nav>
  );
}

/** `/settings` below md. */
export function SettingsIndex() {
  return (
    <section aria-label="Settings" data-page="Settings">
      <PageHeader title="Settings" className="mb-4" />
      <SettingsNav index />
    </section>
  );
}
