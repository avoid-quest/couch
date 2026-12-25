import type { ComponentProps } from "react";
import { buttonVariants, type Button } from "@avoid.quest/ui";
import { useRender } from "@base-ui/react/use-render";
import { cn } from "@/lib/utils";

/**
 * A link that looks like a button and stays a link, for a screen reader and for the browser's own menu. `render` takes
 * the router's: `<ButtonLink render={<Link to="/" />}>`.
 */
export function ButtonLink({
  variant = "default",
  size = "default",
  className,
  render,
  ...props
}: useRender.ComponentProps<"a"> & Pick<ComponentProps<typeof Button>, "variant" | "size">) {
  return useRender({
    defaultTagName: "a",
    render,
    props: {
      "data-slot": "button",
      "data-variant": variant,
      "data-size": size,
      className: cn(buttonVariants({ variant, size }), className),
      ...props,
    },
  });
}
