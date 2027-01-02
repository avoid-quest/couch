import {
  Button,
  Breadcrumb,
  BreadcrumbEllipsis,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbSeparator,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@avoid.quest/ui";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useRouter } from "@tanstack/react-router";
import { ArrowLeft, ChevronDown } from "lucide-react";
import {
  Fragment,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactElement,
} from "react";
import { flushSync } from "react-dom";

import { collectionLinks } from "@/collection-target";
import {
  collectionLocation,
  keepSection,
  useDetailNavigation,
} from "@/detail-navigation";
import { cn } from "@/lib/utils";
import { useShell } from "@/sections/shell/shell-context";
import { useStateFor } from "@/state-for";

import type { MediaCollection } from "../../shared/media";
import {
  providerForUrl,
  providerNames,
  type ProviderId,
  type ProviderPage,
} from "../../shared/providers";

type Sibling = { label: string; to: string; current: boolean };
type Crumb = {
  label: string;
  to: string;
  url?: string;
  children?: { parent: string; items: Sibling[] };
};

// oxlint-disable-next-line shadcn/no-arbitrary-values -- A name in the path is cut after twenty letters.
const cap = "max-w-[20ch]";
// oxlint-disable-next-line shadcn/no-arbitrary-values -- A long name breaks, and leaves the edge of a phone free.
const menuWidth = "max-w-[min(24rem,90vw)]";

const floor = (label: string, menu: boolean) =>
  label.length <= 6
    ? "shrink-0"
    : menu
      ? "min-w-[calc(6ch+1.75rem)] touch:min-w-[calc(6ch+3rem)]"
      : "min-w-[6ch]";

function CrumbName({
  label,
  children,
}: {
  label: string;
  children: ReactElement;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLElement>(null);
  return (
    <Tooltip
      open={open}
      onOpenChange={(next) =>
        setOpen(
          next &&
            !!trigger.current &&
            trigger.current.scrollWidth > trigger.current.clientWidth
        )
      }
    >
      <TooltipTrigger
        ref={(element: HTMLElement | null) => {
          trigger.current = element;
        }}
        render={children}
      />
      <TooltipContent side="bottom" align="start" className={menuWidth}>
        {label}
      </TooltipContent>
    </Tooltip>
  );
}

function Children({
  parent,
  items,
  open,
}: {
  parent: string;
  items: Sibling[];
  open: (
    event: MouseEvent<HTMLAnchorElement>,
    to: string,
    menu?: string
  ) => void;
}) {
  return (
    <DropdownMenu loopFocus={false}>
      <DropdownMenuTrigger
        // oxlint-disable-next-line shadcn/no-restyle -- Its focus ring has round corners; a trigger has no shape of its own.
        className="touch:size-11 flex h-8 w-6 shrink-0 items-center justify-center rounded-sm"
        aria-label={`More in ${parent}`}
      >
        <ChevronDown aria-hidden="true" className="size-3.5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent className={menuWidth}>
        {items.map((item) => (
          <DropdownMenuItem
            key={item.to}
            className="whitespace-normal"
            aria-current={item.current ? "page" : undefined}
            render={
              <Link
                to={item.to}
                onClick={(event) =>
                  open(event, item.to, `="${CSS.escape(`More in ${parent}`)}"`)
                }
              />
            }
          >
            {item.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function ContentBreadcrumb({
  title,
  url,
  collection,
  provider,
  radio = false,
  player = false,
  className,
}: {
  title?: string;
  url?: string;
  collection?: MediaCollection;
  provider?: ProviderId;
  radio?: boolean;
  player?: boolean;
  className?: string;
}) {
  const { section, sectionUrl } = useShell();
  const client = useQueryClient();
  const router = useRouter();
  const navigation = useDetailNavigation();
  const source =
    provider ?? (collection ? providerForUrl(collection.url) : undefined);
  const holders = collectionLinks(collection);
  const at = player ? undefined : section;
  const trail: Crumb[] = [
    ...(player ? [] : [{ label: section, to: sectionUrl(section) }]),
    ...(radio
      ? [{ label: "Radio", to: keepSection("/radio", at) }]
      : source && (title !== providerNames[source] || collection)
        ? [
            {
              label: providerNames[source],
              to: keepSection(
                collectionLocation({ provider: source, url: "" }),
                at
              ),
            },
          ]
        : []),
    ...holders.map((item) => ({
      label: item.title,
      to: keepSection(collectionLocation(item), at),
      url: item.url,
    })),
  ];
  const children = (parent: Crumb, child: string | undefined) => {
    if (!source || !parent.url || !child) return undefined;
    const items = client
      .getQueryData<ProviderPage>([
        "search",
        "provider-page",
        source,
        { url: parent.url },
      ])
      ?.items.filter((item) => item.kind === "collection");
    if (!items || items.length < 2 || !items.some((item) => item.url === child))
      return undefined;
    return {
      parent: parent.label,
      items: items.map((item) => ({
        label: item.title,
        to: keepSection(collectionLocation(item), at),
        current: item.url === child,
      })),
    };
  };
  const crumbs = trail.map((crumb, index) => ({
    ...crumb,
    children: children(
      crumb,
      trail[index + 1]?.url ?? (player ? undefined : url)
    ),
  }));
  const middle = crumbs.length > 2 ? crumbs.slice(1, -1) : [];
  const trailKey = crumbs.map((crumb) => crumb.to).join();
  const [hidden, setHidden] = useStateFor(trailKey, () => 0);
  const nav = useRef<HTMLElement>(null);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Only the page knows whether the trail fits.
  useLayoutEffect(() => {
    const element = nav.current;
    const squeezed =
      (!!element && element.scrollWidth > element.clientWidth + 1) ||
      [
        ...(element?.querySelectorAll<HTMLElement>("[data-crumb-text]") ?? []),
      ].some(
        (text) =>
          text.clientWidth + 1 <
          Math.min(
            text.scrollWidth,
            Number.parseFloat(getComputedStyle(text).maxWidth)
          )
      );
    if (squeezed && hidden < middle.length) setHidden(hidden + 1);
  });
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- Only the page knows how wide the trail may be.
  useLayoutEffect(() => {
    const element = nav.current;
    if (!element) return;
    let width = element.clientWidth;
    const observer = new ResizeObserver(() => {
      if (element.clientWidth === width) return;
      width = element.clientWidth;
      flushSync(() => setHidden(0));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [setHidden]);
  if (!crumbs.length || (player && !holders.length)) return null;
  const open = (
    event: MouseEvent<HTMLAnchorElement>,
    to: string,
    menu?: string
  ) => {
    if (
      !player ||
      event.button ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    event.preventDefault();
    navigation.open(
      to,
      menu && !event.detail
        ? `[data-page="Now"] button[aria-label${menu}]`
        : undefined
    );
  };
  const collapsed = middle.slice(0, hidden);
  const shown = collapsed.length
    ? crumbs.toSpliced(1, collapsed.length)
    : crumbs;
  // oxlint-disable-next-line shadcn/no-restyle -- A name is a line of 32 px to press, and 44 under a finger.
  const leading = "leading-8 touch:leading-11";
  return (
    <Breadcrumb
      ref={nav}
      aria-label="Content path"
      className={cn("flex w-full min-w-0 items-center", className)}
    >
      {!player && (
        <Button
          variant="ghost"
          size="icon"
          className="mr-1 -ml-3 shrink-0"
          aria-label="Back"
          title="Back"
          onClick={() =>
            router.history.canGoBack()
              ? router.history.back()
              : router.navigate({ to: "/" })
          }
        >
          <ArrowLeft aria-hidden="true" />
        </Button>
      )}
      {/* oxlint-disable-next-line shadcn/no-restyle -- The path is white, as the title under it; kit has it grey. */}
      <BreadcrumbList className="text-foreground flex-nowrap">
        {shown.map((crumb, index) => (
          <Fragment key={crumb.to}>
            {index > 0 && <BreadcrumbSeparator />}
            {collapsed.length > 0 && index === 1 && (
              <>
                <BreadcrumbItem className="shrink-0">
                  <DropdownMenu loopFocus={false}>
                    <DropdownMenuTrigger
                      // oxlint-disable-next-line shadcn/no-restyle -- Its focus ring has round corners; a trigger has no shape of its own.
                      className={cn("flex items-center rounded-sm", leading)}
                      aria-label={`Show ${collapsed.length} more in the path`}
                    >
                      <BreadcrumbEllipsis className="touch:size-11 h-8 w-6" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent className={menuWidth}>
                      {collapsed.map((item) => (
                        <DropdownMenuItem
                          key={item.to}
                          className="whitespace-normal"
                          render={
                            <Link
                              to={item.to}
                              onClick={(event) =>
                                open(event, item.to, '$=" more in the path"')
                              }
                            />
                          }
                        >
                          {item.label}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </BreadcrumbItem>
                <BreadcrumbSeparator />
              </>
            )}
            {/* oxlint-disable-next-line shadcn/require-static-classes -- How far a name may shrink depends on its length. */}
            <BreadcrumbItem className={floor(crumb.label, !!crumb.children)}>
              <CrumbName label={crumb.label}>
                <BreadcrumbLink
                  className={cn(
                    // oxlint-disable-next-line shadcn/no-restyle -- A long name is cut in its line, and its focus ring has round corners.
                    "block min-w-0 truncate rounded-sm",
                    cap,
                    leading
                  )}
                  render={
                    <Link
                      data-crumb-text
                      to={crumb.to}
                      activeOptions={{ exact: true }}
                      onClick={(event) => open(event, crumb.to)}
                    />
                  }
                >
                  {crumb.label}
                </BreadcrumbLink>
              </CrumbName>
              {crumb.children && <Children {...crumb.children} open={open} />}
            </BreadcrumbItem>
          </Fragment>
        ))}
      </BreadcrumbList>
    </Breadcrumb>
  );
}
