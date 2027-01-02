import { version as packageVersion } from "../package.json";

const channel = process.argv[2];
if (channel !== "preview" && channel !== "production")
  throw new Error("Usage: bun scripts/release.ts preview|production");

const git = (...args: string[]) => {
  const result = Bun.spawnSync(["git", ...args]);
  if (!result.success)
    throw new Error(
      `git ${args.join(" ")} failed: ${result.stderr.toString()}`
    );
  return result.stdout.toString().trim();
};
const compare = (a: number[], b: number[]) => {
  for (const [i, n] of a.entries()) {
    const other = b[i] ?? 0;
    if (n !== other) return n - other;
  }
  return 0;
};
const releases = git("tag", "--list", "v*")
  .split("\n")
  .flatMap((tag) => {
    const version =
      /^v(?<major>\d+)\.(?<minor>\d+)\.(?<patch>\d+)(?:-preview\.(?<preview>\d+))?$/u.exec(
        tag
      )?.groups;
    return version
      ? [
          {
            tag,
            preview: version.preview !== undefined,
            parts: [
              version.major,
              version.minor,
              version.patch,
              version.preview ?? Infinity,
            ].map(Number),
          },
        ]
      : [];
  })
  .toSorted((a, b) => compare(a.parts, b.parts));
const previews = releases.filter((release) => release.preview);
const productions = releases.filter((release) => !release.preview);

let parts: number[];
let ref: string;
let skip = false;
if (channel === "preview") {
  if (!/^\d+\.\d+\.\d+$/u.test(packageVersion))
    throw new Error(`package.json's version ${packageVersion} should be X.Y.Z`);
  const [major = 0, minor = 0, patch = -1] = productions.at(-1)?.parts ?? [];
  const next = [major, minor, patch + 1];
  const own = packageVersion.split(".").map(Number);
  const base = compare(next, own) > 0 ? next : own;
  const n = Math.max(
    0,
    ...previews
      .filter((release) => compare(release.parts.slice(0, 3), base) === 0)
      .map((release) => release.parts[3] ?? 0)
  );
  parts = [...base, n + 1];
  ref = git("rev-parse", "HEAD");
  skip = git("tag", "--points-at", "HEAD")
    .split("\n")
    .some((tag) => /^v\d+\.\d+\.\d+-preview\.\d+$/u.test(tag));
} else {
  const latest = previews.at(-1);
  if (!latest) throw new Error("No preview to promote");
  parts = [...latest.parts.slice(0, 3), Infinity];
  if (productions.some((release) => compare(release.parts, parts) === 0))
    throw new Error(
      `${latest.tag} was promoted already; publish a newer preview first`
    );
  ref = git("rev-list", "-n", "1", latest.tag);
}
const version =
  parts.slice(0, 3).join(".") +
  (channel === "preview" ? `-preview.${parts[3]}` : "");
const previous =
  (channel === "preview" ? previews : productions)
    .filter((release) => compare(release.parts, parts) < 0)
    .at(-1)?.tag ?? "";

const lines = [
  `channel=${channel}`,
  `version=${version}`,
  `tag=v${version}`,
  `name=${channel === "preview" ? "Couch Preview" : "Couch"} ${version}`,
  `ref=${ref}`,
  `previous_tag=${previous}`,
  `skip=${skip}`,
];
process.stdout.write(`${lines.join("\n")}\n`);
