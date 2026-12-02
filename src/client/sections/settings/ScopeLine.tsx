/**
 * Who a page's changes reach, above its title on phones. From md up the rail names each page's owner beside it, so the
 * line stays out of the way there.
 */
export function ScopeLine({ owner, couch }: { owner: "device" | "couch"; couch: string }) {
  return (
    <p className="min-w-0 text-meta [overflow-wrap:anywhere] text-muted-foreground md:hidden">
      {owner === "couch"
        ? `Changes here are for everyone on ${couch}`
        : "Changes here stay on this device"}
    </p>
  );
}
