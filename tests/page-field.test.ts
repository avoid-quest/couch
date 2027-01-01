import { afterEach, expect, test } from "bun:test";

import {
  closePageField,
  pageField,
  searchEverywhere,
  showPageField,
} from "../src/client/page-field";

afterEach(closePageField);

test("a page's search leaves the field with its page, and what was typed there goes on everywhere", () => {
  let filter = "jazz";
  const radio = {
    label: "Radio",
    value: filter,
    onChange: (next: string) => void (filter = next),
  };
  showPageField(radio);
  expect(pageField()).toEqual({ page: radio });
  searchEverywhere();
  expect(filter).toBe("");
  showPageField({ ...radio, value: "" });
  expect(pageField().left).toBe("jazz");
  closePageField();
  expect(pageField()).toEqual({});
  showPageField({ ...radio, label: "Saved" });
  expect(pageField().left).toBeUndefined();
});
