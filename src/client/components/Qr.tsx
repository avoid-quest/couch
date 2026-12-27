import { lazy, Suspense, type ComponentProps } from "react";

// Only pairing shows a code, so no other page waits for what draws it.
const QRCodeSVG = lazy(() =>
  import("qrcode.react").then(({ QRCodeSVG }) => ({ default: QRCodeSVG })),
);

/** A QR code, whose place is there before it is. */
export function Qr({ className, ...props }: ComponentProps<typeof QRCodeSVG>) {
  return (
    <Suspense fallback={<div className={className} />}>
      <QRCodeSVG className={className} {...props} />
    </Suspense>
  );
}
