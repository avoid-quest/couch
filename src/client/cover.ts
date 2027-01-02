import { pickImage } from "@avoid.quest/sources";

import type { CoverSizes } from "../shared/media";

export const coverSizes = (
  thumbnail: string | undefined,
  images: CoverSizes | undefined
) => (images?.some(({ url }) => url === thumbnail) ? images : undefined);

export const coverAt = (
  thumbnail: string | undefined,
  images: CoverSizes | undefined,
  width: number
) => pickImage(coverSizes(thumbnail, images), { width })?.url ?? thumbnail;

const cutDown = /^https:\/\/i\d?\.ytimg\.com\/vi\/[\w-]+\/hq720\.jpg(?=\?)/u;
export function largestCover(
  thumbnail: string | undefined,
  images: CoverSizes | undefined
) {
  const whole = thumbnail && cutDown.exec(thumbnail)?.[0];
  return whole
    ? { thumbnail: whole, images: [{ url: whole, width: 1280, height: 720 }] }
    : { thumbnail, images };
}
