import { providerForUrl, providerNames } from "../shared/providers";

export function sourceLabel(source: string) {
  try {
    const url = new URL(source.replace(/^web:/, ""));
    if (url.protocol === "iptv:") return "Live TV";
    if (url.protocol === "radio:") return "Radio";
    if (url.protocol === "live:") return "";
    const provider = providerForUrl(url.href);
    return provider
      ? providerNames[provider]
      : url.hostname.replace(/^www\./, "") || "Media";
  } catch {
    return "Media";
  }
}
