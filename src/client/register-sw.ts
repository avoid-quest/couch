import { ignore } from "./ignore";
import { isNativeHost } from "./session/native-context";

export function registerAppShellWorker(document: Document = window.document) {
  const view = document.defaultView;
  if (
    import.meta.env.DEV ||
    isNativeHost() ||
    !view?.isSecureContext ||
    !("serviceWorker" in view.navigator)
  )
    return false;
  const register = () => {
    void view.navigator.serviceWorker
      .register("/sw.js", { scope: "/" })
      .catch(ignore);
  };
  if (document.readyState === "complete") register();
  else view.addEventListener("load", register, { once: true });
  return true;
}

export async function reloadAppShell() {
  try {
    const registration =
      await window.navigator.serviceWorker?.getRegistration("/");
    await registration?.unregister();
  } catch {}
  window.location.reload();
}
