import type { AppMode, CouchApp } from "../../shared/app-bridge";

export async function firstChoice(
  app: Pick<CouchApp, "mode" | "choose">
): Promise<{ choice: AppMode; isNew: boolean }> {
  const saved = await app.mode();
  const isNew =
    !saved.mode &&
    !saved.targets.length &&
    !saved.pins &&
    !saved.localSetupComplete;
  if (!isNew) return { choice: saved, isNew };
  return { choice: (await app.choose("local", null, false)) ?? saved, isNew };
}
