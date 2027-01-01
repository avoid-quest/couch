import { isMistyped, searchWords } from "@avoid.quest/sources";

const unspaced =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;
export const isUnspaced = (word: string) => unspaced.test(word);

export function howItAnswers(query: string) {
  const asked = searchWords(query);
  const askedUnspaced = asked.map(isUnspaced);
  return (text: string) => {
    const words = searchWords(text);
    const has = (
      matches: (word: string, part: string, index: number) => boolean
    ) =>
      asked.every((word, index) =>
        words.some((part) => matches(word, part, index))
      );
    const begins = (word: string, part: string, index: number) =>
      part.startsWith(word) || (!!askedUnspaced[index] && part.includes(word));
    if (has((word, part) => word === part)) return 3;
    if (has(begins)) return 2;
    return has(
      (word, part, index) => begins(word, part, index) || isMistyped(word, part)
    )
      ? 1
      : 0;
  };
}
