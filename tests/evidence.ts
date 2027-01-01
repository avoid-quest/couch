import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { environment, record } from "../packaging/tv/evidence.js";
import { present } from "./values.fixture";

export async function writeEvidence(
  kind: string,
  fields: {
    input: string;
    measured: Record<string, unknown>;
    untested: string[];
  }
) {
  const directory = process.env.COUCH_EVIDENCE;
  if (!directory) return;
  const git = (...args: string[]) => {
    try {
      return execFileSync("git", args, {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
    } catch {
      return null;
    }
  };
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    join(directory, `${kind}-${Date.now()}.json`),
    JSON.stringify(
      record(kind, {
        revision: git("rev-parse", "HEAD"),
        dirty: git("status", "--porcelain") !== "",
        runtime: {
          electron: process.versions.electron ?? null,
          node: process.versions.node,
        },
        environment: await environment(),
        ...fields,
      }),
      null,
      2
    )
  );
}

export const percentile = (sorted: number[], fraction: number) =>
  present(
    sorted[Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1)]
  );
