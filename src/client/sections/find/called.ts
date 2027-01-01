import { searchRelevance } from "@/search";

export const isCalled = (query: string, names: readonly string[]) => {
  const { strength } = searchRelevance(query);
  return names.some((name) => strength(name) === 3);
};
