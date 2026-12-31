import { lazy } from "react";
import type { PlayerPage } from "./PlayerPage";

// Apart from its route's own code, which a Live's page has too: everybody opens that one at once, and what they load
// holds up the sound of all who listen. In a file of its own, as the router splits the route's in two.
let loaded: typeof PlayerPage | undefined;
export const loadPlayerPage = async () => (loaded ??= (await import("./PlayerPage")).PlayerPage);
const LaterPlayerPage = lazy(async () => ({ default: await loadPlayerPage() }));

/** One that is there needs no Suspense, which would leave the page empty for a moment. */
export const playerPage = () => loaded ?? LaterPlayerPage;
