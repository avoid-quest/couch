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

/**
 * How many pixels wide a cover must be to fill an element of this size. A frame crops what has another shape, so a wide
 * picture in a square is as wide as its height asks for; one of unknown shape may be a 16:9 frame. On a sharp screen a
 * tenth less isn't seen, nor are more than 2.4 pixels to a point, and either would load the next size, up to four times
 * as heavy. A desktop's plain one shows every pixel.
 */
export function coverWidth(
  images: CoverSizes,
  element: { width: number; height: number },
  density: number,
) {
  const { width = 16, height = 9 } = images.find((image) => image.height) ?? {};
  const pixels = Math.max(1, Math.min(density * 0.9, 2.4));
  return Math.max(element.width, (element.height * width) / height) * pixels;
}
