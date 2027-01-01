type SourceCredentials = { origin: string; token: string };

export type SourceSettingsProps = {
  credentials: SourceCredentials | null;
  connected: boolean;
  canManage: boolean;
};

export const sourceKinds = ["radio", "streaming-community", "iptv"] as const;
export type SourceKind = (typeof sourceKinds)[number];
