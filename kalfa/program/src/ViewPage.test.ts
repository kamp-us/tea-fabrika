// V10 to V12, V15 and V16: what one page knows of one pane, folded from what it sends and hears, a new press, and the props a page renders.
// They run in memory on every pull request: a drawn life (f) of the made-up board's page, held against a plain model read from the whole
// history, and a WebCrypto whose random bytes the law knows.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Option, Schema } from "effect";
import { WebCrypto } from "effect/crypto";

import { byteDraws, knownCrypto, uuidFrom } from "./Step.test-support.ts";
import * as ProgramView from "./view.ts";
import {
  type Page,
  lives,
  modelData,
  modelRefusal,
  modelWaiting,
  type Move,
  movesOf,
} from "./ViewPage.test-support.ts";
import { board, BoardInputs, boardJson, check, pick } from "./ViewPrograms.test-support.ts";

/** Every page along a life: the page after each move, the first page before any. */
const pagesOf = (moves: ReadonlyArray<Move>): ReadonlyArray<Page> =>
  moves.reduce<Array<Page>>(
    (pages, move) => {
      const before = pages[pages.length - 1] ?? ProgramView.page();

      return [
        ...pages,
        move.kind === "sent"
          ? ProgramView.sent(before, move.press)
          : ProgramView.heard(before, move.entry),
      ];
    },
    [ProgramView.page()],
  );

/** The page at each point, with the moves up to it. */
const pointsOf = (moves: ReadonlyArray<Move>) =>
  pagesOf(moves)
    .slice(1)
    .map((page, n) => ({
      page,
      before: moves.slice(0, n),
      upTo: moves.slice(0, n + 1),
      move: moves[n],
    }));

// V10. Plant: a `shown` empties `waiting`, and the line is red when a shown lists none of the waiting presses; a `refused` removes nothing,
// and the line is red after any refused of a waiting press.
it.effect.prop(
  "V10 property: after every point of every drawn page life, `waiting` is this page's sent presses, in send order, minus every one a heard `shown` listed or a heard `refused` named",
  { life: lives },
  ({ life }) =>
    Effect.sync(() => {
      for (const { page, upTo } of pointsOf(movesOf(life))) {
        expect(page.waiting, JSON.stringify(upTo)).toEqual(modelWaiting(upTo));
      }
    }),
  check(200),
);

// V11. Plant: set `refusal` on any `refused`, and the other-page line is red; never clear it on `sent`, and the send line is red; clear it on
// every `shown`, and a shown that lists no waiting press is red.
it.effect.prop(
  "V11 property: after every point of every drawn page life, `refusal` is the newest heard `refused` that named a press then waiting on this page, unless this page sent again or a heard `shown` listed one of its waiting presses after it; a `refused` of another page's id, or of a press already settled, never sets it",
  { life: lives },
  ({ life }) =>
    Effect.sync(() => {
      for (const { page, upTo } of pointsOf(movesOf(life))) {
        expect(page.refusal, JSON.stringify(upTo)).toEqual(modelRefusal(upTo));
      }
    }),
  check(200),
);

// V12. Plant: a `refused` clears `data`, and the data line is red; set `refusal` even when the named press is not waiting, and the twice line
// is red on a refused heard again after a new `sent`.
it.effect.prop(
  "V12 property: after every point of every drawn page life, `data` is the value of the newest heard `shown`, none before the first, and no `refused` changes it; hearing any entry again right after gives the same page",
  { life: lives },
  ({ life }) =>
    Effect.sync(() => {
      for (const { page, upTo, move } of pointsOf(movesOf(life))) {
        expect(Option.map(page.data, boardJson), "the newest shown's value").toEqual(
          Option.map(modelData(upTo), boardJson),
        );

        if (move?.kind === "heard") {
          expect(ProgramView.heard(page, move.entry), "heard twice is heard once").toEqual(page);
        }
      }
    }),
  check(200),
);

const view = ProgramView.define(board, { render: (props) => props });

const worded = ProgramView.define(board, {
  render: (props) => props,
  refused: (press, error) => `${press._tag} was refused: ${error.length}`,
});

// V16. Plant: hand render the raw `Press` objects, and the waiting line is red; use the default words even when the view gives `refused`,
// and the words line is red.
it.effect.prop(
  "V16 property: at every point of every drawn page life, `props` is none until the page has data; then its `data` is the page's, its `waiting` the inputs of the page's waiting presses, and its `refusal` the page's press input and error with the view's `refused` words, or `Refused: <error>` when the view gives none",
  { life: lives, wordy: pick([false, true] as const) },
  ({ life, wordy }) =>
    Effect.sync(() => {
      const chosen = wordy ? worded : view;
      const press = () => undefined;

      for (const { page } of pointsOf(movesOf(life))) {
        const props = ProgramView.props(chosen, page, press);

        if (Option.isNone(page.data)) {
          expect(props, "none before the first shown").toEqual(Option.none());
          continue;
        }

        const got = Option.getOrThrow(props);

        expect(got.data, "the page's data").toBe(page.data.value);
        expect(got.press, "the press it was handed").toBe(press);
        expect(got.waiting, "the waiting inputs").toEqual(page.waiting.map((one) => one.input));
        expect(got.refusal, "the refusal, worded").toEqual(
          Option.map(page.refusal, (refusal) => ({
            press: refusal.press.input,
            error: refusal.error,
            words: wordy
              ? `${refusal.press.input._tag} was refused: ${refusal.error.length}`
              : `Refused: ${refusal.error}`,
          })),
        );
      }
    }),
  check(200),
);

const encodeInput = Schema.encodeSync(Schema.toCodecJson(BoardInputs));

// V15. Plant: mint from a module-wide counter shaped as a UUID, and the id line is red; call `crypto.randomUUID()` outside the reference,
// and the id line is red; keep the raw input as the body, and the body line is red on a `snooze` (its date stays a date); keep each view's parts
// in a table keyed by the view object, and a spread copy dies.
it.effect.prop(
  "V15 property: for every drawn input of the board, every drawn run of random bytes, and the view or a spread copy of it, `press(view, input)` under `WebCrypto.layer` of those bytes has the UUID made from them as its id, the input itself, and the input's JSON form as its body",
  {
    inputs: Arbitrary.array(Arbitrary.schema(BoardInputs), { minLength: 1, maxLength: 20 }),
    chunks: byteDraws,
    copied: pick([false, true] as const),
  },
  ({ inputs, chunks, copied }) =>
    Effect.gen(function* () {
      const pressing = copied ? { ...view } : view;
      const pressable = inputs.slice(0, chunks.length);
      const pressed = yield* Effect.forEach(pressable, (input) =>
        ProgramView.press(pressing, input),
      ).pipe(Effect.provide(WebCrypto.layer(knownCrypto(chunks))));

      expect(
        pressed.map((one) => one.id),
        "each id is the UUID of the next random bytes",
      ).toEqual(chunks.slice(0, pressable.length).map(uuidFrom));
      expect(
        pressed.map((one) => one.input),
        "the inputs",
      ).toEqual(pressable);
      expect(
        pressed.map((one) => one.body),
        "each body is its input's JSON form",
      ).toEqual(pressable.map((input) => encodeInput(input)));
    }),
  check(100),
);
