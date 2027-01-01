import fallback from "./releases.json";

const repo = "avoid-quest/couch";
export type Channel = "stable" | "preview";
export const formats = ["dmg", "dmg-intel", "nsis", "appimage", "deb"] as const;
export type PackageFormat = (typeof formats)[number];
const suffixes: Record<PackageFormat, string> = {
  dmg: "-arm64.dmg",
  "dmg-intel": "-x64.dmg",
  nsis: "-x64.exe",
  appimage: "-x86_64.AppImage",
  deb: "_amd64.deb",
};
type Release = { version: string; url: string; filename: string };
export type Catalog = Record<Channel, Partial<Record<PackageFormat, Release>>>;
type Asset = { name: string; browser_download_url: string };
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;
const isAsset = (value: unknown): value is Asset =>
  isRecord(value) &&
  typeof value.name === "string" &&
  typeof value.browser_download_url === "string";

function installers(release: unknown): Catalog[Channel] {
  if (release === undefined) return {};
  if (
    !isRecord(release) ||
    typeof release.tag_name !== "string" ||
    !Array.isArray(release.assets)
  )
    throw new Error("GitHub sent a release this site can't read");
  const version = release.tag_name.replace(/^v/u, "");
  const assets = release.assets.filter(isAsset);
  return Object.fromEntries(
    formats.flatMap((format) =>
      assets
        .filter((asset) => asset.name.endsWith(suffixes[format]))
        .map((asset) => [
          format,
          { version, filename: asset.name, url: asset.browser_download_url },
        ])
    )
  );
}

async function github(path: string): Promise<unknown> {
  const init: RequestInit & { cf: object } = {
    headers: { "user-agent": "couch.avoid.quest" },
    signal: AbortSignal.timeout(10_000),
    cf: { cacheTtl: 300, cacheEverything: true },
  };
  const response = await fetch(
    `https://api.github.com/repos/${repo}/${path}`,
    init
  );
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
  return response.json();
}

export async function currentCatalog(): Promise<Catalog> {
  try {
    const [latest, list] = await Promise.all([
      github("releases/latest"),
      github("releases?per_page=10"),
    ]);
    if (!Array.isArray(list)) throw new Error("GitHub sent no releases");
    return {
      stable: installers(latest),
      preview: installers(
        list.find((release) => isRecord(release) && release.prerelease === true)
      ),
    };
  } catch {
    return fallback;
  }
}
