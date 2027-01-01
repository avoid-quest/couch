import { lazy } from "react";

import type { PlayerPage } from "./PlayerPage";

let loaded: typeof PlayerPage | undefined;
export const loadPlayerPage = async () => {
  const { PlayerPage: page } = await import("./PlayerPage");
  return (loaded ??= page);
};
const LaterPlayerPage = lazy(async () => ({ default: await loadPlayerPage() }));

export const playerPage = () => loaded ?? LaterPlayerPage;
