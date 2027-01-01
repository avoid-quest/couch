import { pickImage } from "@avoid.quest/sources";
import type { CoverSizes } from "../shared/media";

/** The sizes of the cover at `thumbnail`; none when they are another picture's (a list's cover on its item) or it has one. */
export const coverSizes = (thumbnail: string | undefined, images: CoverSizes | undefined) =>
  images?.some(({ url }) => url === thumbnail) ? images : undefined;

/** The address of the cover that is sharp at `width` pixels. */
export const coverAt = (
  thumbnail: string | undefined,
  images: CoverSizes | undefined,
  width: number,
) => pickImage(coverSizes(thumbnail, images), { width })?.url ?? thumbnail;

// YouTube's lists give its large picture at 720 wide; without its query the same address has all of it.
const cutDown = /^https:\/\/i\d?\.ytimg\.com\/vi\/[\w-]+\/hq720\.jpg(?=\?)/;
/** The cover at the largest size its source has. */
export function largestCover(thumbnail: string | undefined, images: CoverSizes | undefined) {
  const whole = thumbnail && cutDown.exec(thumbnail)?.[0];
  return whole
    ? { thumbnail: whole, images: [{ url: whole, width: 1280, height: 720 }] }
    : { thumbnail, images };
}
