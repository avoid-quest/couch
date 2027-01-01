import { searchRelevance } from "./search";

const fold = (value: string) =>
  value.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");

export function suggest(text: string, recents: string[], limit = 3) {
  const { strong } = searchRelevance(text, true);
  const typed = fold(text.trim());
  return recents
    .filter((query) => fold(query.trim()) !== typed && strong({ title: query }))
    .slice(0, limit);
}
