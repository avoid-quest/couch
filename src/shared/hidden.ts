import type { CollectionLink, MediaCollection } from "./media";
import { mediaIdentity } from "./providers";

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

export const hiddenItemKey = (
  item: Pick<HiddenCandidate, "provider" | "url">
) => `${item.provider}:${item.url}`;

const identities = new Map<string, string | undefined>();
function identityOf(url: string) {
  if (!identities.has(url)) identities.set(url, mediaIdentity(url));
  return identities.get(url);
}
function isSameItem(
  value: string,
  { provider, url }: Pick<HiddenCandidate, "provider" | "url">
) {
  if (!value.startsWith(`${provider}:`)) return false;
  const identity = identityOf(url);
  return (
    !!identity && identity === identityOf(value.slice(provider.length + 1))
  );
}

export function matchesHidden(
  rules: readonly HiddenRule[],
  item: HiddenCandidate
) {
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
      : text.includes(rule.value.toLowerCase())
  );
}
