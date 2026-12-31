import { expect, test } from "bun:test";
import { createTypedText } from "../src/client/sections/settings/typed-text";

/** A Couch that answers each save when told to. */
function field() {
  const lost: unknown[] = [];
  const asked: { text: string; answer: (error?: Error) => Promise<void> }[] = [];
  const typed = createTypedText((error) => lost.push(error));
  const onSave = (text: string) =>
    new Promise<void>((resolve, reject) => {
      asked.push({
        text,
        answer: async (error) => {
          if (error) reject(error);
          else resolve();
          await Bun.sleep(0);
        },
      });
    });
  return { typed, onSave, asked, lost };
}

test("what is typed while a save runs stays, and is saved after it", async () => {
  const { typed, onSave, asked } = field();
  typed.type("Casa");
  typed.save("Couch", onSave);
  typed.type("Casa Rossi");
  await asked[0]?.answer();
  expect(typed.get().text).toBe("Casa Rossi");
  typed.save("Casa", onSave);
  typed.type("Casa Rossi 2");
  // Left while the second save still runs.
  typed.save("Casa", onSave);
  expect(asked.map(({ text }) => text)).toEqual(["Casa", "Casa Rossi"]);
  await asked[1]?.answer();
  expect(asked.map(({ text }) => text)).toEqual(["Casa", "Casa Rossi", "Casa Rossi 2"]);
  await asked[2]?.answer();
  expect(typed.get()).toMatchObject({ text: null, isSaved: true });
});

test("going back to the old name while the new one is being saved saves the old one again", async () => {
  const { typed, onSave, asked } = field();
  typed.type("Casa");
  typed.save("Couch", onSave);
  typed.type("Couch");
  typed.save("Couch", onSave);
  await asked[0]?.answer();
  expect(asked.map(({ text }) => text)).toEqual(["Casa", "Couch"]);
});

test("a page left with the field on it saves what is typed, once, and says elsewhere if that fails", async () => {
  const { typed, onSave, asked, lost } = field();
  typed.type("Casa");
  typed.leave("Couch", onSave);
  // Some browsers tell of a field that goes away, too.
  typed.save("Couch", onSave);
  expect(asked.map(({ text }) => text)).toEqual(["Casa"]);
  const error = new Error("offline");
  await asked[0]?.answer(error);
  expect(lost).toEqual([error]);
});

test("taking back what is typed takes back what failed", async () => {
  const { typed, onSave, asked, lost } = field();
  typed.type("Casa");
  typed.save("Couch", onSave);
  await asked[0]?.answer(new Error("offline"));
  expect(typed.get().text).toBe("Casa");
  expect(typed.get().error).toBeInstanceOf(Error);
  expect(lost).toEqual([]);
  typed.undo();
  expect(typed.get()).toMatchObject({ text: null, error: null });
});
