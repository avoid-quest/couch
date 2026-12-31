import type { CollectionLink, MediaCollection } from "./media";
import { mediaIdentity } from "./providers";

/** What the Couch keeps out of its browse pages: one item (by source and address) or every item mentioning a word. */
export type HiddenRule = {
  id: string;
  kind: "item" | "word";
  value: string;
  label: string;
  createdAt: number;
};
export type HiddenCandidate = {
  provider: string;
  url: string;
  title: string;
  subtitle?: string;
  creator?: CollectionLink;
  collection?: MediaCollection;
};

/** An item rule's value: the source and address, which outlive a catalogue's ids. */
export const hiddenItemKey = (item: Pick<HiddenCandidate, "provider" | "url">) =>
  `${item.provider}:${item.url}`;

// A film is played from another address than the one it was hidden at.
const identities = new Map<string, string | undefined>();
function identityOf(url: string) {
  if (!identities.has(url)) identities.set(url, mediaIdentity(url));
  return identities.get(url);
}
function isSameItem(value: string, { provider, url }: Pick<HiddenCandidate, "provider" | "url">) {
  if (!value.startsWith(`${provider}:`)) return false;
  const identity = identityOf(url);
  return !!identity && identity === identityOf(value.slice(provider.length + 1));
}

/** Whether any rule hides the item: an item rule by its key, a word rule anywhere in its title, subtitle, creator or collection. */
export function matchesHidden(rules: readonly HiddenRule[], item: HiddenCandidate) {
  if (!rules.length) return false;
  const key = hiddenItemKey(item);
  const text = [
    item.title,
    item.subtitle,
    item.creator?.title,
    item.collection?.title,
    item.collection?.parent?.title,
  ]
    .filter(Boolean)
    .join("\n")
    .toLowerCase();
  return rules.some((rule) =>
    rule.kind === "item"
      ? rule.value === key || isSameItem(rule.value, item)
      : text.includes(rule.value.toLowerCase()),
  );
}
