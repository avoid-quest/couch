import { expect, test, spyOn } from "bun:test";

import { ControllerError } from "../src/server/devices";
import { createHidden } from "../src/server/hidden";
import {
  hiddenItemKey,
  matchesHidden,
  type HiddenRule,
} from "../src/shared/hidden";
import { bodyOf, statusOf } from "./values.fixture";

const request = (path: string, method = "GET", body?: unknown) =>
  new Request(`http://couch.test${path}`, {
    method,
    ...(body === undefined
      ? {}
      : {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
  });

test("Core keeps hidden items and words, once each, until one is removed", async () => {
  let changes = 0;
  const hidden = createHidden({
    databasePath: ":memory:",
    onChange: () => changes++,
  });
  try {
    const word = await hidden.handle(
      request("/api/hidden", "POST", {
        rule: { kind: "word", value: " Fiorello ", label: "Fiorello" },
      })
    );
    expect(word.status).toBe(201);
    const { rule } = await bodyOf<{ rule: HiddenRule }>(word);
    expect(rule).toMatchObject({
      kind: "word",
      value: "fiorello",
      label: "Fiorello",
    });
    const again = await hidden.handle(
      request("/api/hidden", "POST", {
        rule: { kind: "word", value: "FIORELLO", label: "FIORELLO" },
      })
    );
    expect(again.status).toBe(200);
    const same = await bodyOf<{ rule: HiddenRule }>(again);
    expect(same.rule.id).toBe(rule.id);
    await hidden.handle(
      request("/api/hidden", "POST", {
        rule: {
          kind: "item",
          value: "twitch:https://www.twitch.tv/random",
          label: "Random",
        },
      })
    );
    expect(changes).toBe(2);
    const response = await hidden.handle(request("/api/hidden"));
    const listed = await bodyOf<{
      rules: HiddenRule[];
    }>(response);
    expect(listed.rules.map((item) => item.label).toSorted()).toEqual([
      "Fiorello",
      "Random",
    ]);

    expect(
      await statusOf(
        hidden.handle(
          request("/api/hidden", "POST", {
            rule: { kind: "word", value: "  " },
          })
        )
      )
    ).toBe(400);
    expect(
      await statusOf(
        hidden.handle(
          request("/api/hidden", "POST", {
            rule: { kind: "channel", value: "x" },
          })
        )
      )
    ).toBe(400);

    expect(
      await statusOf(hidden.handle(request(`/api/hidden/${rule.id}`, "DELETE")))
    ).toBe(200);
    expect(changes).toBe(3);
    const answer = await hidden.handle(request("/api/hidden"));
    const { rules } = await bodyOf<{
      rules: HiddenRule[];
    }>(answer);
    expect(rules.map((item) => item.label)).toEqual(["Random"]);
  } finally {
    hidden.close();
  }
});

const removed = () => {
  throw new ControllerError("This device was removed. Pair again.", 401);
};
test("a removed device can't read or change what's hidden", async () => {
  const hidden = createHidden({ databasePath: ":memory:", onChange: () => {} });
  try {
    expect(await statusOf(hidden.handle(request("/api/hidden"), removed))).toBe(
      401
    );
    expect(
      await statusOf(
        hidden.handle(
          request("/api/hidden", "POST", {
            rule: { kind: "word", value: "x" },
          }),
          removed
        )
      )
    ).toBe(401);
  } finally {
    hidden.close();
  }
});

test("an item rule hides that item; a word hides any title, subtitle, creator or collection mentioning it", () => {
  const rule = (kind: HiddenRule["kind"], value: string): HiddenRule => ({
    id: value,
    kind,
    value,
    label: value,
    createdAt: 0,
  });
  const item = {
    provider: "raiplay",
    url: "https://www.raiplay.it/programmi/viva",
    title: "Viva Rai2",
    subtitle: "Puntata 3",
    creator: { title: "Rai 2", url: "" },
    collection: {
      title: "Season 1",
      url: "",
      parent: { title: "Viva Fiorello", url: "" },
    },
  };
  expect(matchesHidden([], item)).toBe(false);
  expect(matchesHidden([rule("item", hiddenItemKey(item))], item)).toBe(true);
  expect(matchesHidden([rule("word", "fiorello")], item)).toBe(true);
  expect(matchesHidden([rule("word", "rai 2")], item)).toBe(true);
  expect(matchesHidden([rule("word", "sanremo")], item)).toBe(false);
});

test("a word rule matches the same on a device in any locale", async () => {
  const turkish = spyOn(
    String.prototype,
    "toLocaleLowerCase"
  ).mockImplementation(function (this: string) {
    return this.replaceAll("I", "ı").replaceAll("İ", "i").toLowerCase();
  });
  const hidden = createHidden({ databasePath: ":memory:", onChange: () => {} });
  try {
    const response = await hidden.handle(
      request("/api/hidden", "POST", {
        rule: { kind: "word", value: "I", label: "I" },
      })
    );
    const { rule } = await bodyOf<{ rule: HiddenRule }>(response);
    expect(rule.value).toBe("i");
    expect(
      matchesHidden([rule], {
        provider: "youtube",
        url: "https://youtu.be/x",
        title: "Istanbul",
      })
    ).toBe(true);
  } finally {
    turkish.mockRestore();
    hidden.close();
  }
});
