import { version } from "../../package.json";

type BuildInfo = {
  version: string;
  revision: string | null;
  dataFormat: number;
  packaged: boolean;
};
declare const COUCH_BUILD_INFO: BuildInfo;

export const buildInfo: BuildInfo =
  typeof COUCH_BUILD_INFO === "undefined"
    ? { version, revision: null, dataFormat: 1, packaged: false }
    : COUCH_BUILD_INFO;
export const loadedBuild = {
  version: buildInfo.version,
  revision: buildInfo.revision,
  dataFormat: buildInfo.dataFormat,
};
export function buildKey(build: {
  version: string;
  revision: string | null;
  dataFormat: number;
}) {
  return build.revision
    ? `${build.version}:${build.revision}:${build.dataFormat}`
    : null;
}
