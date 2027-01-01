import { lazy } from "react";

import type { PlayerPage } from "./PlayerPage";

let loaded: typeof PlayerPage | undefined;
export const loadPlayerPage = async () =>
  (loaded ??= (await import("./PlayerPage")).PlayerPage);
const LaterPlayerPage = lazy(async () => ({ default: await loadPlayerPage() }));

export const playerPage = () => loaded ?? LaterPlayerPage;
