import {
  CommandGroup as GroupPrimitive,
  CommandItem as ItemPrimitive,
  CommandList as ListPrimitive,
  CommandRoot,
} from "cmdk";
import { CheckIcon } from "lucide-react";
import type { ComponentProps } from "react";

import { cn } from "@/lib/utils";

function Command({ className, ...props }: ComponentProps<typeof CommandRoot>) {
  return (
    <CommandRoot
      data-slot="command"
      className={cn("text-foreground flex flex-col", className)}
      {...props}
    />
  );
}

function CommandList({
  className,
  ...props
}: ComponentProps<typeof ListPrimitive>) {
  return (
    <ListPrimitive
      data-slot="command-list"
      className={cn(
        "scroll-py-1 overflow-x-hidden overflow-y-auto outline-none",
        className
      )}
      {...props}
    />
  );
}

function CommandGroup({
  className,
  ...props
}: ComponentProps<typeof GroupPrimitive>) {
  return (
    <GroupPrimitive
      data-slot="command-group"
      className={cn(
        "text-foreground **:[[cmdk-group-heading]]:text-muted-foreground min-w-0 **:[[cmdk-group-heading]]:px-2 **:[[cmdk-group-heading]]:py-1.5 **:[[cmdk-group-heading]]:text-xs",
        className
      )}
      {...props}
    />
  );
}

function CommandItem({
  className,
  children,
  ...props
}: ComponentProps<typeof ItemPrimitive>) {
  return (
    <ItemPrimitive
      data-slot="command-item"
      className={cn(
        "group/command-item min-h-control touch:min-h-11 data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground relative flex cursor-default items-center gap-2 rounded-md px-2.5 py-1.5 text-sm outline-none select-none data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    >
      {children}
      <CheckIcon
        aria-hidden="true"
        className="ml-auto hidden group-data-[checked=true]/command-item:block"
      />
    </ItemPrimitive>
  );
}

export { Command, CommandList, CommandGroup, CommandItem };
