export const movies123Origin = "https://ww8.123moviesfree.net";
export const movies123SiteOrigin = "https://ww9.123moviesfree.net";

export const isMovies123Host = (hostname: string) =>
  /^(?:(?:www|ww\d{1,3})\.)?123moviesfree\.net$/iu.test(hostname);

export function movies123PageUrl(value: string): URL | undefined {
  if (value.length > 2048 || /[\u0000-\u0020\u007f\\]/u.test(value)) return;
  try {
    const url = new URL(value);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      !isMovies123Host(url.hostname) ||
      url.port ||
      url.username ||
      url.password ||
      url.hash
    )
      return;
    const { kind, slug } =
      /^\/(?<kind>movie|season)\/(?<slug>[a-z0-9][a-z0-9-]*-[1-9]\d{0,11})\/?$/u.exec(
        url.pathname
      )?.groups ?? {};
    if (
      !slug ||
      slug.length > 220 ||
      (url.search &&
        (kind !== "season" ||
          !/^\?episode=[1-9]\d{0,2}$/u.test(url.search) ||
          Number(url.searchParams.get("episode")) > 500))
    )
      return;
    return new URL(`/${kind}/${slug}/${url.search}`, movies123Origin);
  } catch {}
}
