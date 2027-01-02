import { Predicate } from "effect";

import { animeSaturnPageUrl } from "../../shared/animesaturn";
import { animeUnityPageUrl } from "../../shared/animeunity";
import { archiveLink } from "../../shared/archives";
import { mixcloudLink } from "../../shared/mixcloud";
import { movies123PageUrl } from "../../shared/movies123";
import { oneOf } from "../../shared/one-of";
import {
  isProviderId,
  providerForUrl,
  type ProviderId,
  type ProviderItem,
} from "../../shared/providers";
import { ProviderError, providerItemId } from "./http";
import { youtubeChannelTitle } from "./youtube";

const isItemKind = oneOf(["media", "collection", "channel"]);

function publicUrl(value: unknown, provider?: ProviderId): string {
  if (
    typeof value !== "string" ||
    value.length > 4096 ||
    /[\u0000-\u0020\u007f\\]/u.test(value)
  )
    throw new ProviderError("Couch can't open this link.", 400);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ProviderError("Couch can't open this link.", 400);
  }
  const hostAllowed = (candidate: ProviderId) =>
    candidate === "movies123"
      ? !!movies123PageUrl(url.href)
      : candidate === "animesaturn"
        ? !!animeSaturnPageUrl(url.href)
        : candidate === "animeunity"
          ? !!animeUnityPageUrl(url.href)
          : candidate === "mixcloud"
            ? !!mixcloudLink(url.href)
            : candidate === "archives"
              ? !!archiveLink(url.href)
              : providerForUrl(url.href) === candidate;
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    (provider && !hostAllowed(provider))
  )
    throw new ProviderError("Couch can't open this link.", 400);
  return url.href;
}

const savedLength = (size: unknown) =>
  Number.isSafeInteger(size) ? Number(size) : undefined;

const invalidMetadata = () =>
  new ProviderError("Invalid saved item metadata.", 400);

function savedImages(images: unknown): ProviderItem["images"] {
  if (!Array.isArray(images) || images.length > 16) throw invalidMetadata();
  return images.map((image: unknown) => {
    const { url, width, height } = Predicate.isObject(image) ? image : {};
    return {
      url: publicUrl(url),
      width: savedLength(width),
      height: savedLength(height),
    };
  });
}

function savedText(text: unknown, limit: number) {
  if (
    typeof text !== "string" ||
    text.length > limit ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(text)
  )
    throw invalidMetadata();
  return text;
}

function savedDuration(duration: unknown) {
  if (
    typeof duration !== "number" ||
    !Number.isFinite(duration) ||
    duration < 0
  )
    throw new ProviderError("Invalid media duration.", 400);
  return duration;
}

export function savedItem(value: unknown): ProviderItem {
  if (
    !Predicate.isObject(value) ||
    !isProviderId(value.provider) ||
    !isItemKind(value.kind) ||
    typeof value.title !== "string" ||
    !value.title.trim() ||
    value.title.length > 200 ||
    /[\u0000-\u001f\u007f]/u.test(value.title)
  )
    throw new ProviderError("Invalid saved item.", 400);
  const { provider, kind } = value;
  const url = publicUrl(value.url, provider);
  const item: ProviderItem = {
    id: providerItemId(provider, url),
    provider,
    kind,
    title: value.title.trim(),
    url,
  };
  if (value.thumbnail !== undefined)
    item.thumbnail = publicUrl(value.thumbnail);
  if (value.images !== undefined) item.images = savedImages(value.images);
  if (value.description !== undefined)
    item.description = savedText(value.description, 2000);
  if (value.subtitle !== undefined)
    item.subtitle = savedText(value.subtitle, 300);
  if (value.duration !== undefined)
    item.duration = savedDuration(value.duration);
  if (value.live !== undefined) {
    if (typeof value.live !== "boolean")
      throw new ProviderError("Invalid live status.", 400);
    item.live = value.live;
  }
  if (provider === "youtube" && item.kind === "channel")
    item.title = youtubeChannelTitle(
      url,
      item.title,
      item.subtitle?.replace(/\s+/gu, " ").trim().slice(0, 200)
    );
  return item;
}
