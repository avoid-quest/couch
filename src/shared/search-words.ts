import { isMistyped, searchWords } from "@avoid.quest/sources";

// Chinese, Japanese and Thai put no spaces between words.
const unspaced = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;
/** Whether a word is written in a script without spaces between words. */
export const isUnspaced = (word: string) => unspaced.test(word);

/**
 * How well a text can answer a query: 3 with every word of it, 2 with the start of one, 1 with one mistyped, else 0. The
 * client ranks what passes (searchRelevance), so this lets through more.
 */
export function howItAnswers(query: string) {
  const asked = searchWords(query);
  const askedUnspaced = asked.map(isUnspaced);
  return (text: string) => {
    const words = searchWords(text);
    const has = (matches: (word: string, part: string, index: number) => boolean) =>
      asked.every((word, index) => words.some((part) => matches(word, part, index)));
    const begins = (word: string, part: string, index: number) =>
      part.startsWith(word) || (!!askedUnspaced[index] && part.includes(word));
    if (has((word, part) => word === part)) return 3;
    if (has(begins)) return 2;
    return has((word, part, index) => begins(word, part, index) || isMistyped(word, part)) ? 1 : 0;
  };
}
