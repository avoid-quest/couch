import { fieldsOf } from "@/fields-of";

import type { RadioStation } from "../../../shared/radio";

const isStation = (value: unknown): value is RadioStation => {
  const { id, name, url } = fieldsOf(value);
  return [id, name, url].every((text) => typeof text === "string");
};
const radioRecentsKey = (installationId: string) =>
  `couch.radio-recents:${installationId}`;
export const readRadioRecents = (installationId: string): RadioStation[] => {
  try {
    const stations: unknown = JSON.parse(
      localStorage.getItem(radioRecentsKey(installationId)) ?? "[]"
    );
    return Array.isArray(stations) ? stations.filter(isStation) : [];
  } catch {
    return [];
  }
};
export const writeRadioRecents = (
  installationId: string,
  stations: RadioStation[]
) => {
  try {
    localStorage.setItem(
      radioRecentsKey(installationId),
      JSON.stringify(stations)
    );
  } catch {}
};
