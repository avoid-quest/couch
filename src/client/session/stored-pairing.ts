import type { Credentials } from "./session";

const tokenKey = "couch.remote-token";
const installationKey = "couch.remote-installation-id";
const earlierTokenKey = "modern-kodi.remote-token";

export function storedCredentials(): Credentials | null {
  try {
    const token =
      localStorage.getItem(tokenKey) ?? localStorage.getItem(earlierTokenKey);
    if (token) {
      localStorage.setItem(tokenKey, token);
      localStorage.removeItem(earlierTokenKey);
    }
    const installationId = localStorage.getItem(installationKey);
    return token && installationId
      ? { origin: location.origin, token, installationId }
      : null;
  } catch {
    return null;
  }
}

export function storePairing({ token, installationId }: Required<Credentials>) {
  try {
    localStorage.setItem(tokenKey, token);
    localStorage.setItem(installationKey, installationId);
  } catch {}
}

export function forgetPairing() {
  try {
    localStorage.removeItem(tokenKey);
    localStorage.removeItem(installationKey);
    localStorage.removeItem(earlierTokenKey);
  } catch {}
}
