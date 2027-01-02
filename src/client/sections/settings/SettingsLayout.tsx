import { ButtonLink } from "@avoid.quest/ui";
import { Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useRef, type ReactNode } from "react";

import { cn } from "@/lib/utils";
import { useSessionGate } from "@/session/session-context";

import {
  settingsPages,
  type SettingsPage,
} from "../../../shared/settings-pages";
import { useFoundSetting } from "./found-setting";
import {
  pageLabel,
  useCanOpen,
  useCaretakers,
  useSettingsScope,
} from "./settings-scope";
import { SettingsNav } from "./SettingsNav";

export function SettingsLayout({
  section,
  children,
}: {
  section: SettingsPage;
  children: ReactNode;
}) {
  const { tvPresentation, details } = useSessionGate();
  const { known } = useSettingsScope();
  const caretakers = useCaretakers();
  const canOpen = useCanOpen()(section);
  const content = useRef<HTMLDivElement>(null);
  useFoundSetting(content);
  const isSource = section.startsWith("source-");
  const back = isSource
    ? {
        label: settingsPages.sources.label,
        to: settingsPages.sources.path,
        focus: `[data-settings-content] a[href="${settingsPages[section].path}"]`,
      }
    : {
        label: "Settings",
        to: "/settings",
        focus: `[data-settings-page="${section}"]`,
      };
  return (
    <section
      aria-label="Settings"
      data-page="Settings"
      // oxlint-disable-next-line shadcn/no-arbitrary-values -- The pages take the left, and the one that is open the rest.
      className="grid min-w-0 items-start gap-6 md:grid-cols-[14rem_minmax(0,1fr)] md:gap-12"
    >
      <SettingsNav active={section} />
      <div
        ref={content}
        role="presentation"
        className="max-w-3xl min-w-0"
        data-nav-content
        data-settings-content
        data-tv-local-only={isSource ? "" : undefined}
        onKeyDown={(event) => {
          if (
            !tvPresentation ||
            isSource ||
            event.defaultPrevented ||
            !["Escape", "BrowserBack"].includes(event.key)
          )
            return;
          if (
            !(event.target instanceof Node) ||
            !event.currentTarget.contains(event.target)
          )
            return;
          const navigation = [
            ...document.querySelectorAll<HTMLElement>(
              `[data-nav-rail] [data-settings-page="${section}"]`
            ),
          ].find(
            (element) =>
              element.getClientRects().length > 0 &&
              !element.matches(":disabled") &&
              !element.closest("[inert]")
          );
          navigation?.focus();
          if (document.activeElement !== navigation) return;
          event.preventDefault();
          event.stopPropagation();
        }}
      >
        <header className="mb-4 flex min-w-0 items-center gap-1">
          <ButtonLink
            variant="ghost"
            size="icon"
            data-back
            aria-label={`Back to ${back.label}`}
            className={cn("touch:-ml-3 -ml-2", !isSource && "md:hidden")}
            render={
              <Link
                to={back.to}
                state={{ detailFocus: { selector: back.focus, index: 0 } }}
              />
            }
          >
            <ArrowLeft aria-hidden="true" className="size-5" />
          </ButtonLink>
          <h1
            tabIndex={-1}
            className="text-page min-w-0 font-semibold break-words outline-none"
          >
            {pageLabel(section)}
          </h1>
        </header>
        {canOpen ? (
          <div className="flex min-w-0 flex-col gap-8">{children}</div>
        ) : (
          known &&
          details && (
            <p className="text-body text-muted-foreground">
              {caretakers ?? "This Couch has nothing to set here."}
            </p>
          )
        )}
      </div>
    </section>
  );
}
