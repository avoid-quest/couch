import { TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import { DeviceIcon } from "./DeviceIcon";

export function DeviceName({
  id,
  tv,
  name,
  status,
  statusId,
  failed = false,
}: {
  id: string;
  tv?: boolean;
  name: string;
  status?: string;
  statusId?: string;
  failed?: boolean;
}) {
  return (
    <>
      <DeviceIcon device={{ id, tv }} className="size-5 shrink-0" />
      <span className="grid min-w-0 flex-1 gap-0.5 text-left leading-tight">
        <span className="break-words">{name}</span>
        {status && (
          <span
            id={statusId}
            title={status}
            className={cn(
              "text-meta",
              failed
                ? "flex items-start gap-1 text-foreground [overflow-wrap:anywhere]"
                : "truncate text-muted-foreground in-data-highlighted:text-accent-foreground"
            )}
          >
            {failed && (
              <TriangleAlert
                aria-hidden="true"
                className="mt-0.5 size-3.5 shrink-0"
              />
            )}
            {status}
          </span>
        )}
      </span>
    </>
  );
}
