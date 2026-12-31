import { searchWords } from "@avoid.quest/sources";

// Chinese, Japanese and Thai put no spaces between words.
const unspaced = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;
/** Whether a word of a script without spaces is anywhere in another: "掘" is in "Diggin掘". */
export const isInside = (word: string, part: string) => unspaced.test(word) && part.includes(word);

/** One letter wrong, missing or too many, or two turned round; short words and numbers are too alike to tell. */
export function isMistyped(asked: string, word: string) {
  if (asked.length < 4 || Math.abs(asked.length - word.length) > 1 || /\d/.test(asked + word))
    return false;
  let same = 0;
  while (same < asked.length && asked[same] === word[same]) same++;
  const left = asked.slice(same),
    right = word.slice(same);
  return (
    left.slice(1) === right.slice(1) ||
    left.slice(1) === right ||
    left === right.slice(1) ||
    `${left[1]}${left[0]}${left.slice(2)}` === right
  );
}

/**
 * How well a text can answer a query: 3 with every word of it, 2 with the start of one, 1 with one mistyped, else 0. The
 * client ranks what passes (searchRelevance), so this lets through more.
 */
export function howItAnswers(query: string) {
  const asked = searchWords(query);
  return (text: string) => {
    const words = searchWords(text);
    const has = (matches: (word: string, part: string) => boolean) =>
      asked.every((word) => words.some((part) => matches(word, part)));
    const begins = (word: string, part: string) => part.startsWith(word) || isInside(word, part);
    if (has((word, part) => word === part)) return 3;
    if (has(begins)) return 2;
    return has((word, part) => begins(word, part) || isMistyped(word, part)) ? 1 : 0;
  };
}
