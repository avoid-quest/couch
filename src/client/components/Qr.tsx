import { useEffect, useState, type ComponentProps } from "react";
import type { QRCodeSVG } from "qrcode.react";
import { loadQr } from "@/session/parts";

/** A QR code, whose place is there before it is. The code in text beside it works without it, so a failed load only asks again. */
export function Qr({ className, ...props }: ComponentProps<typeof QRCodeSVG>) {
  // Only pairing shows a code, so no other page waits for what draws it.
  const [qr, setQr] = useState<Awaited<ReturnType<typeof loadQr>>>();
  useEffect(() => {
    let next: ReturnType<typeof setTimeout> | undefined;
    let shown = true;
    const load = () =>
      void loadQr().then(
        (loaded) => shown && setQr(loaded),
        () => {
          if (shown) next = setTimeout(load, 3000);
        },
      );
    load();
    return () => {
      shown = false;
      clearTimeout(next);
    };
  }, []);
  return qr ? <qr.QRCodeSVG className={className} {...props} /> : <div className={className} />;
}
