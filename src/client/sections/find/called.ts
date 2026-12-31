import { searchRelevance } from "@/search";

/** Whether a search is the whole of one of these names, letter by letter. */
export const isCalled = (query: string, names: readonly string[]) => {
  const { strength } = searchRelevance(query);
  return names.some((name) => strength(name) === 3);
};
