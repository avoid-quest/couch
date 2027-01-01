import { createContext } from "react";

import type { SessionGateValue } from "./session-context";

export const SessionGateContext = createContext<SessionGateValue | null>(null);
