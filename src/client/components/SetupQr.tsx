import { Spinner } from "@avoid.quest/ui";
import { useQuery } from "@tanstack/react-query";

import { pairingCodeQuery } from "@/api/devices";
import { DidntLoad } from "@/components/Problem";
import { Qr } from "@/components/Qr";
import { groupedCode } from "@/sections/shell/pairing-code";

export function SetupQr({
  url,
  credentials,
  address = false,
}: {
  url: string;
  address?: boolean;
  credentials: { origin: string; token: string };
}) {
  const pairing = useQuery(pairingCodeQuery(credentials));
  const code = pairing.data ?? null;
  const error = pairing.isError && !pairing.isFetching;
  const link = new URL(url);
  link.hash = code ? `pair=${code}` : "";
  if (error)
    return (
      <DidntLoad
        title="The code didn't load"
        error={error}
        onRetry={pairing.refetch}
      />
    );
  if (!code)
    return (
      <output className="text-muted-foreground flex items-center gap-2 text-sm">
        <Spinner
          role="presentation"
          aria-label={undefined}
          aria-hidden="true"
        />
        Loading…
      </output>
    );
  return (
    <figure className="grid min-w-0 justify-items-center gap-5">
      <div className="bg-foreground rounded-sm p-3 shadow-(--object-shadow)">
        <Qr
          value={link.href}
          size={256}
          marginSize={2}
          level="M"
          title={`Pair with code ${code}`}
          // oxlint-disable-next-line shadcn/no-arbitrary-values -- As large as a phone has room for, and never larger than 15rem.
          className="size-[min(56vw,15rem)]"
        />
      </div>
      {address ? (
        <figcaption className="text-meta text-muted-foreground max-w-80 text-center">
          or open <span className="text-foreground">{url}</span> and enter{" "}
          <span
            data-pairing-code
            aria-label={`Code ${code.split("").join(" ")}`}
            className="text-foreground whitespace-pre tabular-nums"
          >
            {groupedCode(code)}
          </span>
        </figcaption>
      ) : (
        <figcaption
          data-pairing-code
          aria-label={`Code ${code.split("").join(" ")}`}
          className="text-page font-semibold whitespace-pre tabular-nums"
        >
          {groupedCode(code)}
        </figcaption>
      )}
    </figure>
  );
}
