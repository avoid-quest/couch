import type { ComponentProps } from "react";

import { detailHref, useDetailNavigation } from "@/detail-navigation";
import { cn } from "@/lib/utils";

export function ContentLink({
  href,
  className,
  onClick,
  children,
  ...props
}: ComponentProps<"a"> & { href: string }) {
  const navigation = useDetailNavigation();
  return (
    <a
      data-text-link
      {...props}
      href={detailHref(href)}
      className={cn(
        "decoration-foreground/35 hover:text-foreground hover:decoration-foreground rounded-sm underline underline-offset-4",
        className
      )}
      onClick={(event) => {
        onClick?.(event);
        if (
          event.defaultPrevented ||
          event.button ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        )
          return;
        event.preventDefault();
        navigation.open(href);
      }}
    >
      {children}
    </a>
  );
}
