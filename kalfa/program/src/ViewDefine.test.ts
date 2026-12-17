// V14: key rows. It runs in memory on every pull request, on the made-up board of `ViewPrograms.test-support.ts`, whose inputs with no data
// are two plain structs and one made by a class.
import { expect, it } from "@effect/vitest";
import { Arbitrary, DateTime, Effect, Option, Result, Schema } from "effect";

import * as ProgramView from "./view.ts";
import {
  between,
  board,
  check,
  KEYED_TAGS,
  type KeyedTag,
  pick,
  Toggle,
} from "./ViewPrograms.test-support.ts";

/** Keys a row may hold, and the frame's own keys, which no row holds. */
const KEYS = ["r", "c", "t", "x", "Enter", "ctrl+r", " ", "é"] as const;

const FRAME_KEYS = ["Escape", "Tab", "q"] as const;

/** (g) A key row for each tag: zero to three keys, which may repeat inside a row. */
const rowsOf = Arbitrary.all({
  refresh: Arbitrary.array(pick(KEYS), { minLength: 0, maxLength: 3 }),
  clear: Arbitrary.array(pick(KEYS), { minLength: 0, maxLength: 3 }),
  toggle: Arbitrary.array(pick(KEYS), { minLength: 0, maxLength: 3 }),
});

type Rows = Record<KeyedTag, ReadonlyArray<string>>;

/** The tags whose row holds `key`. */
const holders = (rows: Rows, key: string): ReadonlyArray<KeyedTag> =>
  KEYED_TAGS.filter((tag) => rows[tag].includes(key));

// V14. Plant: answer the first tag in declaration order for a doubled key instead of dying, and the doubled line is red; give `{ _tag }`
// without decoding, and the toggle line is red (a plain object is no `Toggle`); hint the last key, and the hint line is red; keep each view's
// parts in a table keyed by the view object, and the copied line dies (a spread copy is another object).
it.effect.prop(
  "V14 property: for every drawn key row set over the board's inputs with no data, a set where one key is bound to two tags makes `define` die naming the key; otherwise `keyed(view, k)` is the input of the tag whose row holds `k`, decoded by the inputs codec (a `Toggle` for `toggle`), and none for a key no row holds or a frame key, and `hint(t)` is the row's first key or null; a spread copy of the view, `{ ...view }`, keys alike",
  {
    rows: rowsOf,
    pressed: pick([...KEYS, ...FRAME_KEYS]),
    dropped: between(0, 2),
    copied: pick([false, true] as const),
  },
  ({ rows, pressed, dropped, copied }) =>
    Effect.sync(() => {
      const doubled = KEYS.filter((key) => holders(rows, key).length > 1);
      const make = () => ProgramView.define(board, { render: (props) => props, keys: rows });

      if (doubled.length > 0) {
        const died = Result.try(make);
        const message =
          Result.isFailure(died) && died.failure instanceof Error ? died.failure.message : "";

        expect(Result.isFailure(died), "a key bound to two inputs dies").toBe(true);
        expect(
          doubled.some((key) => message.includes(JSON.stringify(key))),
          `${message} names one of ${doubled.join(", ")}`,
        ).toBe(true);

        return;
      }

      const made = make();
      const view = copied ? { ...made } : made;
      const [tag] = holders(rows, pressed);
      const got = ProgramView.keyed(view, pressed);

      if (tag === undefined) {
        expect(got, `${pressed}: no row holds it`).toEqual(Option.none());
      } else {
        expect(Option.getOrThrow(got)._tag, `${pressed} presses ${tag}`).toBe(tag);
        expect(
          Schema.is(Toggle)(Option.getOrThrow(got)),
          "a class input is the class's value",
        ).toBe(tag === "toggle");
      }

      const shown = ProgramView.props(
        view,
        {
          data: Option.some({ columns: [], drawn: DateTime.makeUnsafe(0) }),
          waiting: [],
          refusal: Option.none(),
        },
        () => undefined,
      );
      const hintOf = Option.getOrThrow(shown).hint;
      const tagAt = KEYED_TAGS[dropped] ?? "refresh";

      expect(hintOf(tagAt), `the hint of ${tagAt}`).toBe(rows[tagAt][0] ?? null);
    }),
  check(200),
);
