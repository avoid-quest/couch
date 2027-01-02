import { expect, test } from "bun:test";

import {
  queryInteger,
  queryText,
  RequestError,
} from "../src/server/catalog-request";

const limit = (query: string) =>
  queryInteger(new URLSearchParams(query), "limit", 40, 1, 100);
const word = (query: string) => queryText(new URLSearchParams(query), "q", 5);

test("a number in an address is whole and within its bounds, or the usual one when it is missing", () => {
  expect(["", "limit=1", "limit=100", "limit=007"].map(limit)).toEqual([
    40, 1, 100, 7,
  ]);
  for (const wrong of ["", "0", "101", "-1", "2.5", "1e1", "x", " 5"])
    expect(() => limit(`limit=${wrong}`)).toThrow(RequestError);
});

test("a word in an address is trimmed, short enough and on one line", () => {
  expect(["", "q=%20jazz%20", "q=jazzy"].map(word)).toEqual([
    "",
    "jazz",
    "jazzy",
  ]);
  for (const wrong of ["jazz%20a", "a%0Ab", "a%00b"])
    expect(() => word(`q=${wrong}`)).toThrow(RequestError);
});
