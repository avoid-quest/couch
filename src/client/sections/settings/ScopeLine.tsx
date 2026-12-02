import { Laptop, Smartphone, Sofa, Tv } from "lucide-react";
import { useSessionGate } from "@/session/session-context";

/** This device's kind as a glyph: the TV, a phone (touch) or a computer. */
export function DeviceGlyph({ className }: { className?: string }) {
  const { tvPresentation } = useSessionGate();
  const Icon = tvPresentation ? Tv : matchMedia("(pointer: coarse)").matches ? Smartphone : Laptop;
  return <Icon aria-hidden="true" className={className} />;
}

/**
 * Who a page's changes reach, above its title on phones. From md up the rail names each page's owner beside it, so the
 * line stays out of the way there.
 */
export function ScopeLine({ owner, couch }: { owner: "device" | "couch"; couch: string }) {
  return (
    <p className="flex min-w-0 items-center gap-2 text-meta text-muted-foreground md:hidden">
      {owner === "couch" ? (
        <Sofa aria-hidden="true" className="size-3.5 shrink-0" />
      ) : (
        <DeviceGlyph className="size-3.5 shrink-0" />
      )}
      <span className="min-w-0 [overflow-wrap:anywhere]">
        {owner === "couch"
          ? `Changes here are for everyone on ${couch}`
          : "Changes here stay on this device"}
      </span>
    </p>
  );
}
