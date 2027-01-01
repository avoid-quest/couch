export const animeUnityOrigin = "https://www.animeunity.so";
export const animeUnitySiteOrigin = "https://www.animeunity.to";

export const isAnimeUnityHost = (hostname: string) =>
  /^(?:www\.)?animeunity\.[a-z]{2,63}$/iu.test(hostname);

export function animeUnityPageUrl(value: string): URL | undefined {
  if (value.length > 2048 || /[\u0000-\u0020\u007f\\]/u.test(value)) return;
  try {
    const url = new URL(value);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      !isAnimeUnityHost(url.hostname) ||
      url.port ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      return;
    const { anime, episode } =
      /^\/anime\/(?<anime>[1-9]\d{0,11}-[a-z0-9][a-z0-9-]{0,219})(?:\/(?<episode>[1-9]\d{0,11}))?\/?$/u.exec(
        url.pathname
      )?.groups ?? {};
    if (!anime) return;
    return new URL(
      `/anime/${anime}${episode ? `/${episode}` : ""}`,
      animeUnityOrigin
    );
  } catch {}
}
