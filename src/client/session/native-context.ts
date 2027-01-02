import type { CouchApp } from "../../shared/app-bridge";

export type { AppMode } from "../../shared/app-bridge";

declare global {
  interface Window {
    couchApp?: CouchApp;
  }
}

export const couchApp =
  typeof window === "undefined" ? undefined : window.couchApp;
export const isNativeHost = () => !!couchApp;
