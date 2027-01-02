import { createRouter } from "@tanstack/react-router";

import { scrollKey } from "./detail-navigation";
import { routeTree } from "./routeTree.gen";

export const router = createRouter({
  routeTree,
  context: {
    identity: null,
    localHost: false,
    connected: false,
    isLive: undefined,
  },
  scrollRestoration: true,
  getScrollRestorationKey: scrollKey,
  scrollToTopSelectors: [
    ".tv-browser",
    '[data-scroll-restoration-id="app-page"]',
  ],
  defaultPreload: "intent",
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
