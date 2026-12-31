import { useId, type ComponentProps, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { CouchMark } from "@/components/CouchMark";
import { StageTitle } from "@/components/Stage";

/**
 * First-run, pairing and setup screens, staged as a Details page without artwork: the graphite room fills the window,
 * the question is set in display type at the left, and Couch's mark stands at the right where a picture would (a
 * page's own `object`, such as a QR, takes its place). With `objectBeside` it stands only there: on a narrow screen the
 * page fills the height from the top, so its last part may go to the bottom (`mt-auto`).
 * `embedded` sets it inside a page instead: no room, a small mark.
 */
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
      data-embedded={embedded || undefined}
      className={cn(
        "onboarding relative isolate flex w-full flex-1 flex-col justify-center py-12",
        !embedded && "px-(--gutter)",
        className,
      )}
      {...props}
    >
      {!embedded && <div aria-hidden="true" className="room" />}
      <div
        className={cn(
          "mx-auto grid w-full items-center gap-x-[8vw] gap-y-10",
          embedded ? "max-w-xl" : "max-w-6xl lg:grid-cols-[minmax(0,34rem)_minmax(0,1fr)]",
          objectBeside && "max-lg:flex-1 max-lg:items-stretch",
        )}
      >
        <div className={cn("@container min-w-0 gap-8", objectBeside ? "flex flex-col" : "grid")}>
          <div className="grid w-full justify-items-start gap-4">
            {(embedded || (!object && !objectBeside)) && (
              <CouchMark className={cn("mb-2 size-10", !embedded && "lg:hidden")} />
            )}
            <StageTitle id={id} title={title} />
            {description && (
              <div className="grid max-w-prose gap-3 text-body text-muted-foreground">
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
              object && !objectBeside ? "max-lg:row-start-1 max-lg:justify-start" : "max-lg:hidden",
            )}
          >
            {object ?? <CouchMark className="size-[min(22vw,15rem)]" />}
          </div>
        )}
      </div>
    </section>
  );
}
