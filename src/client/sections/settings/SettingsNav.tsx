import { useId, type ReactNode } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronRight, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/PageHeader";
import { cn } from "@/lib/utils";
import { settingsPages, type SettingsPage } from "../../../shared/settings-pages";
import { useSessionGate } from "@/session/session-context";
import { focusPageControl } from "@/navigation";
import { useUpdatesReady } from "@/sections/updates/UpdateCue";
import { useSettingsGroups, type SettingsGroup } from "./settings-scope";

/**
 * A side list's page (Settings', Saved's): words on a hairline rule at its left, the chosen page in ink on a 2px ink rule.
 * Its right corners are soft, so focus inverts it as a soft rectangle against the rule.
 */
export const railItem =
  "h-[2.125rem] w-full justify-start gap-2 rounded-none rounded-r-md pr-2 pl-3.5 text-body font-normal text-muted-foreground shadow-[inset_1px_0_0] shadow-border touch:min-h-11 hover:bg-transparent hover:text-foreground aria-[current=page]:font-medium aria-[current=page]:text-foreground aria-[current=page]:shadow-[inset_2px_0_0] aria-[current=page]:shadow-foreground";

/**
 * Settings' pages under their owners: a rail with the current one marked on wide screens; below md, `/settings` lists the
 * same groups (`index`). A page this device can't change at all ends in a lock, and still opens; Updates says when one is ready.
 */
export function SettingsNav({ active, index = false }: { active?: SettingsPage; index?: boolean }) {
  const navigate = useNavigate();
  const { tvPresentation } = useSessionGate();
  const groups = useSettingsGroups();
  const ready = useUpdatesReady() > 0;
  const current = active?.startsWith("source-") ? "sources" : active;
  return (
    <nav
      data-nav-rail={index ? undefined : ""}
      aria-label="Settings pages"
      className={
        index
          ? "grid gap-7"
          : "hidden min-w-0 flex-col gap-7 md:sticky md:top-[calc(var(--top-bar,4rem)+2rem)] md:flex"
      }
    >
      {groups.map((group, position) => (
        <Group key={group.owner} group={group}>
          {group.pages.map(({ id, locked }, row) => {
            const badge = ready && (id === "updates" || id === "device-updates");
            return (
              <Button
                key={id}
                variant="ghost"
                asChild
                // A row of a rail or the index, not a control: a soft corner, as a menu's rows.
                className={
                  index
                    ? "h-auto min-h-12 w-full justify-start gap-2 rounded-md px-3 py-3 text-body font-normal"
                    : railItem
                }
              >
                <Link
                  data-settings-page={id}
                  activeOptions={{ exact: true }}
                  data-page-first={
                    (index ? position === 0 && row === 0 : current === id) || undefined
                  }
                  aria-current={current === id ? "page" : undefined}
                  to={settingsPages[id].path}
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
                      const content =
                        document.querySelector<HTMLElement>("[data-settings-content]");
                      if (content) focusPageControl(content);
                    });
                  }}
                >
                  <span className="min-w-0 truncate">{settingsPages[id].label}</span>
                  {badge && <span className="ml-auto shrink-0 text-meta">Update ready</span>}
                  {locked && (
                    <>
                      <Lock
                        aria-hidden="true"
                        className={cn("size-3.5 opacity-65", !badge && "ml-auto")}
                      />
                      <span className="sr-only">, only an admin can change it</span>
                    </>
                  )}
                  {index && (
                    <ChevronRight
                      aria-hidden="true"
                      className={cn("text-muted-foreground", !locked && !badge && "ml-auto")}
                    />
                  )}
                </Link>
              </Button>
            );
          })}
        </Group>
      ))}
    </nav>
  );
}

/** An owner's pages under its name and who changes there reach: this device's name, then the Couch's. */
function Group({ group, children }: { group: SettingsGroup; children: ReactNode }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="grid min-w-0">
      <div id={id} className="grid min-w-0 pb-2 max-md:px-3">
        <h2 className="truncate text-body font-medium">{group.title}</h2>
        <p className="truncate text-caption text-subtle-foreground">{group.subtitle}</p>
      </div>
      <div className="grid">{children}</div>
    </div>
  );
}

/** `/settings` below md: both owners' pages as a list. */
export function SettingsIndex() {
  return (
    <section aria-label="Settings" data-page="Settings">
      <PageHeader title="Settings" hidden />
      <SettingsNav index />
    </section>
  );
}
