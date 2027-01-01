import type { QRCodeSVG } from "qrcode.react";
import { useEffect, useState, type ComponentProps } from "react";

import { loadQr } from "@/session/parts";

export function Qr({ className, ...props }: ComponentProps<typeof QRCodeSVG>) {
  const [qr, setQr] = useState<Awaited<ReturnType<typeof loadQr>>>();
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- The part that draws the code loads later, and again when that failed.
  useEffect(() => {
    let next: ReturnType<typeof setTimeout> | undefined;
    let shown = true;
    const load = () =>
      void loadQr().then(
        (loaded) => shown && setQr(loaded),
        () => {
          if (shown) next = setTimeout(load, 3000);
        }
      );
    load();
    return () => {
      shown = false;
      clearTimeout(next);
    };
  }, []);
  return qr ? (
    <qr.QRCodeSVG className={className} {...props} />
  ) : (
    <div className={className} />
  );
}
