import { Laptop, Smartphone, Speaker, Tablet, TvIcon, type LucideProps } from "lucide-react";
import { deviceId } from "@/session/device-id";
import { deviceKind } from "@/session/presentation";
import type { DeviceSummary } from "../../shared/protocol";

// Core knows of the others only whether one is a TV.
const ownIcons = { phone: Smartphone, tablet: Tablet, computer: Laptop, TV: TvIcon };

/** A device as a small sign beside its name; a speaker for none. */
export function DeviceIcon({
  device,
  ...props
}: { device?: Pick<DeviceSummary, "id" | "tv"> } & LucideProps) {
  const Icon = device?.id === deviceId() ? ownIcons[deviceKind()] : device?.tv ? TvIcon : Speaker;
  return <Icon aria-hidden="true" {...props} />;
}
