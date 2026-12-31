import { searchRelevance } from "./search";
export {
  chipScopes,
  chooseScope,
  completeScope,
  hasScope,
  isChosen,
  scopeLabels,
  type SearchScope,
} from "./search-scope";

/** Text as search compares it: case and accents folded, so "dj ale" finds "DJ Alé". Sources get the text as typed. */
const fold = (value: string) => value.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");

/** The recent searches that the typed text begins or is part of. */
export function suggest(text: string, recents: string[], limit = 3) {
  const { strong } = searchRelevance(text, true);
  const typed = fold(text.trim());
  return recents
    .filter((query) => fold(query.trim()) !== typed && strong({ title: query }))
    .slice(0, limit);
}
