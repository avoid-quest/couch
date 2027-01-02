import { CouchMark } from "@avoid.quest/ui";
import { useId, type ComponentProps, type ReactNode } from "react";

import { BigTitle } from "@/components/BigPicture";
import { cn } from "@/lib/utils";

export function Onboarding({
  title,
  description,
  object,
  objectBeside = false,
  embedded = false,
  children,
  className,
  ...props
}: Omit<ComponentProps<"section">, "title"> & {
  title: string;
  description?: ReactNode;
  object?: ReactNode;
  objectBeside?: boolean;
  embedded?: boolean;
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className={cn(
        "relative isolate flex w-full flex-1 flex-col justify-center py-12",
        !embedded && "px-(--gutter)",
        className
      )}
      {...props}
    >
      <div
        className={cn(
          // oxlint-disable-next-line shadcn/no-arbitrary-values -- The picture moves away from the words as the window grows.
          "mx-auto grid w-full items-center gap-x-[8vw] gap-y-10",
          embedded
            ? "max-w-xl"
            : // oxlint-disable-next-line shadcn/no-arbitrary-values -- The words take 34rem at most, and the picture the rest.
              "max-w-6xl lg:grid-cols-[minmax(0,34rem)_minmax(0,1fr)]",
          objectBeside && "max-lg:flex-1 max-lg:items-stretch"
        )}
      >
        <div
          className={cn(
            "@container min-w-0 gap-8",
            objectBeside ? "flex flex-col" : "grid"
          )}
        >
          <div className="grid w-full justify-items-start gap-4">
            {(embedded || (!object && !objectBeside)) && (
              <CouchMark
                className={cn("mb-2 size-10", !embedded && "lg:hidden")}
              />
            )}
            <BigTitle id={id} title={title} />
            {description && (
              <div className="text-body text-muted-foreground grid max-w-prose gap-3">
                {description}
              </div>
            )}
          </div>
          {children}
        </div>
        {!embedded && (
          <div
            className={cn(
              "flex justify-center",
              object && !objectBeside
                ? "max-lg:row-start-1 max-lg:justify-start"
                : "max-lg:hidden"
            )}
          >
            {/* oxlint-disable-next-line shadcn/no-arbitrary-values -- The sign grows with the window up to 15rem. */}
            {object ?? <CouchMark className="size-[min(22vw,15rem)]" />}
          </div>
        )}
      </div>
    </section>
  );
}
