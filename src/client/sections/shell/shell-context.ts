import { createContext, useContext, type CSSProperties } from "react";
import type { ShellValue } from "./AppShell";

export const ShellContext = createContext<ShellValue | null>(null);

export function useShell(): ShellValue {
  const value = useContext(ShellContext);
  if (!value) throw new Error("useShell must be used inside the app shell.");
  return value;
}

/** The player's tone (`--tone`, useShellLight), for the player's panels that open outside the shell, such as a sheet. */
export const PlayerTone = createContext<CSSProperties | undefined>(undefined);

/** Whether the side player stands beside the page, showing what plays whole, so the page needn't show it large again. */
export const SidePlayerShown = createContext(false);
