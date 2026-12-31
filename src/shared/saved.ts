/** What one can take things out of: Core's lists that Saved shows as one, and Continue. */
export const savedKinds = ["later", "provider", "radio", "list", "played", "continue"] as const;
export type SavedKind = (typeof savedKinds)[number];
