import type { AppMode, CouchApp } from "../../shared/app-bridge";

/**
 * What this computer shows. One that never chose hosts its own Couch, and only then may that Couch go on the network by
 * itself (`isNew`): Main keeps `pins`, even empty, once it reached another Couch or forgot one, and gives them to a
 * computer that has a Couch's data but no choice it can read.
 */
export async function firstChoice(
  app: Pick<CouchApp, "mode" | "choose">,
): Promise<{ choice: AppMode; isNew: boolean }> {
  const saved = await app.mode();
  const isNew = !saved.mode && !saved.targets.length && !saved.pins && !saved.localSetupComplete;
  if (!isNew) return { choice: saved, isNew };
  return { choice: (await app.choose("local", null, false)) ?? saved, isNew };
}
