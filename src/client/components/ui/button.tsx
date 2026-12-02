import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";
import { Slot } from "radix-ui";

const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-md border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-colors motion-reduce:transition-none outline-none select-none disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-[1.15em]",
  {
    variants: {
      variant: {
        // One of each control (docs/design.md, Controls). One hover language: ink comes up from quiet, a ground steps up
        // one notch, and nothing tints or moves; a press steps back down. Keyboard focus inverts (index.css).
        // The primary verb, one per screen: ink with black words.
        default: "bg-primary text-primary-foreground hover:bg-primary/85 active:bg-primary/70",
        // The quiet button: a hairline outline, ink words. `secondary` is the same button under shadcn's other name.
        outline:
          "bg-transparent text-foreground shadow-[inset_0_0_0_1px] shadow-input hover:bg-secondary active:bg-transparent aria-expanded:bg-secondary",
        secondary:
          "bg-transparent text-foreground shadow-[inset_0_0_0_1px] shadow-input hover:bg-secondary active:bg-transparent aria-expanded:bg-secondary",
        // A text or icon button: quiet at rest, ink on the fill under a pointer.
        ghost:
          "text-muted-foreground hover:bg-secondary hover:text-foreground active:text-foreground/70 aria-expanded:text-foreground",
        // A confirmation's verb that can't be undone (Forget, Remove): the quiet button, so nothing invites it and Cancel,
        // focused as the dialog opens, is the one thing inverted. Red is only a problem's icon; its words say what it does.
        destructive:
          "bg-transparent text-foreground shadow-[inset_0_0_0_1px] shadow-input hover:bg-secondary active:bg-transparent",
        // Words in a sentence: a small corner, so focus inverts them as a soft rectangle. Quiet at rest, ink under a
        // pointer, never underlined.
        link: "rounded-sm text-muted-foreground hover:text-foreground",
      },
      // Heights from the control scale (index.css). Every button is a soft rectangle, an icon button a soft square, so
      // focus inverts in the same shape.
      size: {
        default:
          "h-control gap-1.5 px-3.5 text-sm touch:min-h-11 has-data-[icon=inline-end]:pr-2.5 has-data-[icon=inline-start]:pl-2.5 [&_svg:not([class*='size-'])]:size-[1.15em]",
        xs: "h-6 gap-1 px-2.5 text-caption has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-control-sm gap-1 px-3 touch:min-h-11 text-sm has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2 [&_svg:not([class*='size-'])]:size-3.5",
        lg: "h-control-lg gap-2 px-5 text-body has-data-[icon=inline-end]:pr-4 has-data-[icon=inline-start]:pl-4 [&_svg:not([class*='size-'])]:size-[1.15em]",
        icon: "size-control touch:size-11 [&_svg:not([class*='size-'])]:size-[1.15em]",
        "icon-xs": "size-6 [&_svg:not([class*='size-'])]:size-3",
        "icon-sm": "size-control-sm touch:size-11 [&_svg:not([class*='size-'])]:size-3.5",
        "icon-lg": "size-9 touch:size-11 [&_svg:not([class*='size-'])]:size-5",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const Comp = asChild ? Slot.Root : "button";

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };
