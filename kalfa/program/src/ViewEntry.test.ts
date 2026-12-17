// V6: how a page reads an entry of a pane's output stream. It runs in memory on every pull request: the made-up board of
// `ViewPrograms.test-support.ts`, whose output has a `DateTimeUtc`, so its JSON form is not its value.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Result, Schema } from "effect";

import * as ProgramView from "./view.ts";
import {
  Board,
  board,
  boardJson,
  boards,
  check,
  deliveryIds,
  pick,
} from "./ViewPrograms.test-support.ts";

const view = ProgramView.define(board, { render: () => null });

/** (e) The kinds of output entry body a page may hear. */
const KINDS = [
  "shown",
  "unfit",
  "bad-answers",
  "refused",
  "bad-refused",
  "unknown-tag",
  "null",
] as const;

type Kind = (typeof KINDS)[number];

/** (e) One drawn body of each kind, from a drawn board, delivery ids and error tag. */
const bodies = Arbitrary.all({
  kind: pick(KINDS),
  value: boards,
  answers: Arbitrary.array(deliveryIds, { minLength: 0, maxLength: 4 }),
  one: deliveryIds,
  error: pick(["HostUnavailable", "NotFound", "Conflict"] as const),
}).pipe(
  Arbitrary.map((drawn) => {
    const bodyOf: Record<Kind, unknown> = {
      shown: { _tag: "shown", answers: drawn.answers, value: boardJson(drawn.value) },
      unfit: {
        _tag: "shown",
        answers: drawn.answers,
        value: { columns: "none", drawn: "not a date" },
      },
      "bad-answers": {
        _tag: "shown",
        answers: [...drawn.answers, "has a space"],
        value: boardJson(drawn.value),
      },
      refused: { _tag: "refused", answers: drawn.one, error: drawn.error },
      "bad-refused": { _tag: "refused", answers: `${drawn.one} with a space`, error: drawn.error },
      "unknown-tag": { _tag: "drawn", answers: drawn.answers, value: boardJson(drawn.value) },
      null: null,
    };

    return { ...drawn, body: bodyOf[drawn.kind] };
  }),
);

// V6. Plant: decode `value` with `Schema.Json`, and the shown line is red (the date stays text); accept an `answers` item without the
// `DeliveryId` check, and the bad-answers line is red; accept a `refused` whose `answers` is any text, and the bad-refused line is red; fill
// `data` with `Schema.Unknown`, and the data lines are red.
it.effect.prop(
  "V6 property: for every drawn output entry body, `decodeEntry` of a `shown` whose value is a board's JSON form gives that board, a `refused` gives itself, and a `shown` whose value the outputs schema refuses, an `answers` item that is no delivery id, a `refused` whose `answers` is no delivery id, an unknown tag and `null` each give a failure; `view.data` is the outputs' JSON codec, both ways",
  { drawn: bodies },
  ({ drawn }) =>
    Effect.sync(() => {
      const read = ProgramView.decodeEntry(view)(drawn.body);

      if (drawn.kind === "shown") {
        const heard = Result.getOrThrow(read);

        expect(heard._tag, "a shown entry").toBe("shown");
        expect(
          heard._tag === "shown" && Schema.is(Board)(heard.value),
          "the value is a board, its date a date",
        ).toBe(true);
        expect(
          heard._tag === "shown" && boardJson(heard.value),
          "the value is the board drawn",
        ).toEqual(boardJson(drawn.value));
        expect(heard.answers, "the ids it answers").toEqual(drawn.answers);
      } else if (drawn.kind === "refused") {
        expect(Result.getOrThrow(read), "a refused entry is itself").toEqual(drawn.body);
      } else {
        expect(Result.isFailure(read), `${drawn.kind}: a failure`).toBe(true);
      }

      expect(
        Schema.encodeSync(view.data)(drawn.value),
        "data encodes a board to its JSON form",
      ).toEqual(boardJson(drawn.value));
      expect(
        boardJson(Schema.decodeUnknownSync(view.data)(boardJson(drawn.value))),
        "data decodes the JSON form back",
      ).toEqual(boardJson(drawn.value));
    }),
  check(100),
);
