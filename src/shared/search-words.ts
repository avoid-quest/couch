import { searchWords } from "@avoid.quest/sources";

// Chinese, Japanese and Thai put no spaces between words.
const unspaced = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;
/** Whether a word is written in a script without spaces between words. */
export const isUnspaced = (word: string) => unspaced.test(word);

export function hasDigit(text: string) {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 48 && code <= 57) return true;
  }
  return false;
}

function sameRest(a: string, ai: number, b: string, bi: number) {
  const len = a.length - ai;
  if (len !== b.length - bi) return false;
  for (let i = 0; i < len; i++) {
    if (a.charCodeAt(ai + i) !== b.charCodeAt(bi + i)) return false;
  }
  return true;
}

/** One letter wrong, missing or too many, or two turned round; short words and numbers are too alike to tell. */
export function isMistyped(asked: string, word: string) {
  const aLen = asked.length;
  const bLen = word.length;
  const diff = aLen - bLen;
  if (aLen < 4 || diff < -1 || diff > 1) return false;
  const limit = aLen < bLen ? aLen : bLen;
  let same = 0;
  while (same < limit && asked.charCodeAt(same) === word.charCodeAt(same)) same++;
  let matched = false;
  if (same === limit) {
    matched = true;
  } else if (diff === 1) {
    matched = sameRest(asked, same + 1, word, same);
  } else if (diff === -1) {
    matched = sameRest(asked, same, word, same + 1);
  } else {
    matched =
      sameRest(asked, same + 1, word, same + 1) ||
      (same + 2 <= aLen &&
        asked.charCodeAt(same) === word.charCodeAt(same + 1) &&
        asked.charCodeAt(same + 1) === word.charCodeAt(same) &&
        sameRest(asked, same + 2, word, same + 2));
  }
  return matched && !hasDigit(asked) && !hasDigit(word);
}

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
