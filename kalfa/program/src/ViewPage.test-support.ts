// What the page laws share: (f) a page's life, a drawn list of moves that each pick from what is possible at their point (send a press, hear a
// `shown` listing some of the waiting presses, other pages' ids and a timer's id, hear a `refused` of a waiting press, a settled one or another
// page's, hear the last entry again), and a plain model of what the page then knows, read from the whole history, with no fold of its own.
import { Arbitrary, DateTime, Option, Schema } from "effect";

import { DeliveryId } from "./Step.ts";
import type * as ProgramView from "./view.ts";
import {
  between,
  type Board,
  BoardInputs,
  boards,
  board,
  pick,
  Toggle,
} from "./ViewPrograms.test-support.ts";

/** What the board's page presses. */
type Input = ProgramView.Pressable<typeof board>;

/** One press of the board's page. */
type Press = ProgramView.Press<Input>;

/** The board's page. */
export type Page = ProgramView.Page<Input, Board>;

/** One entry the page hears. */
type Heard = ProgramView.Heard<Board>;

const encodeInput = Schema.encodeSync(Schema.toCodecJson(BoardInputs));

/** The inputs a drawn press sends: one with no field, one made by a class, one with an `Int` and one with a `DateTimeUtc`. */
const INPUTS: ReadonlyArray<Input> = [
  { _tag: "refresh" },
  new Toggle({}),
  { _tag: "open", issue: 7 },
  { _tag: "snooze", until: DateTime.makeUnsafe(86_400_000) },
];

/** (f) One drawn move, before it is read against the page's point. */
type Drawn =
  | { readonly kind: "send"; readonly input: number }
  | {
      readonly kind: "shown";
      readonly mask: number;
      readonly others: number;
      readonly timer: boolean;
      readonly value: Board;
    }
  | {
      readonly kind: "refused";
      readonly target: "waiting" | "settled" | "other";
      readonly index: number;
      readonly error: string;
    }
  | { readonly kind: "again" };

const drawnMove: Arbitrary.Arbitrary<Drawn> = Arbitrary.all({
  kind: pick(["send", "send", "shown", "refused", "refused", "again"] as const),
  input: between(0, INPUTS.length - 1),
  mask: between(0, 15),
  others: between(0, 2),
  timer: pick([false, true] as const),
  value: boards,
  target: pick(["waiting", "waiting", "settled", "other"] as const),
  index: between(0, 7),
  error: pick(["HostUnavailable", "NotFound", "Conflict"] as const),
}).pipe(
  Arbitrary.map((drawn): Drawn => {
    switch (drawn.kind) {
      case "send":
        return { kind: "send", input: drawn.input };
      case "shown":
        return {
          kind: "shown",
          mask: drawn.mask,
          others: drawn.others,
          timer: drawn.timer,
          value: drawn.value,
        };
      case "refused":
        return { kind: "refused", target: drawn.target, index: drawn.index, error: drawn.error };
      case "again":
        return { kind: "again" };
    }
  }),
);

/** (f) A page's life: 1 to 30 drawn moves. */
export const lives = Arbitrary.array(drawnMove, { minLength: 1, maxLength: 30 });

/** One move as the page meets it: a press it sends, or an entry it hears. */
export type Move =
  | { readonly kind: "sent"; readonly press: Press }
  | { readonly kind: "heard"; readonly entry: Heard };

const id = (text: string): DeliveryId => DeliveryId.make(text);

/** The presses still waiting after `moves`, by the plan's set rule: every sent press no heard entry listed or named. */
export const modelWaiting = (moves: ReadonlyArray<Move>): ReadonlyArray<Press> => {
  const answered = new Set<string>(
    moves.flatMap((move) =>
      move.kind === "heard"
        ? move.entry._tag === "shown"
          ? move.entry.answers
          : [move.entry.answers]
        : [],
    ),
  );

  return moves.flatMap((move) =>
    move.kind === "sent" && !answered.has(move.press.id) ? [move.press] : [],
  );
};

/**
 * The refusal after `moves`: the newest heard `refused` that named a press then waiting, unless a press was sent after it, or a heard `shown`
 * after it listed a press then waiting.
 */
export const modelRefusal = (
  moves: ReadonlyArray<Move>,
): Option.Option<{ readonly press: Press; readonly error: string }> => {
  const waitingAt = (n: number) =>
    new Set(modelWaiting(moves.slice(0, n)).map((press) => press.id));
  let newest: { readonly at: number; readonly press: Press; readonly error: string } | undefined;

  moves.forEach((move, at) => {
    if (move.kind === "heard" && move.entry._tag === "refused") {
      const named = move.entry.answers;
      const press = modelWaiting(moves.slice(0, at)).find((one) => one.id === named);

      if (press !== undefined) {
        newest = { at, press, error: move.entry.error };
      }
    }
  });

  if (newest === undefined) {
    return Option.none();
  }

  const since = newest.at;
  const cleared = moves.some((move, at) => {
    if (at <= since) {
      return false;
    }

    if (move.kind === "sent") {
      return true;
    }

    const before = waitingAt(at);

    return move.entry._tag === "shown" && move.entry.answers.some((listed) => before.has(listed));
  });

  return cleared ? Option.none() : Option.some({ press: newest.press, error: newest.error });
};

/** The data after `moves`: the value of the newest heard `shown`, or none. */
export const modelData = (moves: ReadonlyArray<Move>): Option.Option<Board> => {
  const shown = moves.flatMap((move) =>
    move.kind === "heard" && move.entry._tag === "shown" ? [move.entry.value] : [],
  );

  return Option.fromNullishOr(shown.at(-1));
};

/**
 * Reads each drawn move against the page's point, as `modelWaiting` sees it: a send mints the next id `p-<n>`; a `shown` lists the waiting
 * presses its mask picks, `o-<k>` ids of other pages and maybe a timer's id; a `refused` names a waiting press, a settled one or another
 * page's, falling back to another page's when there is none; `again` repeats the last entry heard, or sends when none was.
 */
export const movesOf = (drawn: ReadonlyArray<Drawn>): ReadonlyArray<Move> => {
  const moves: Array<Move> = [];
  let sentCount = 0;
  let last: Heard | undefined;

  const send = (input: number) => {
    const chosen = INPUTS[input] ?? { _tag: "refresh" };
    const press: Press = { id: id(`p-${sentCount}`), input: chosen, body: encodeInput(chosen) };

    sentCount += 1;
    moves.push({ kind: "sent", press });
  };

  const hear = (entry: Heard) => {
    last = entry;
    moves.push({ kind: "heard", entry });
  };

  for (const move of drawn) {
    const waiting = modelWaiting(moves);

    if (move.kind === "send") {
      send(move.input);
    } else if (move.kind === "again") {
      if (last === undefined) {
        send(0);
      } else {
        hear(last);
      }
    } else if (move.kind === "shown") {
      const mine = waiting.filter((_, n) => (move.mask & (1 << n)) !== 0).map((press) => press.id);
      const others = Array.from({ length: move.others }, (_, k) => id(`o-${k}`));

      hear({
        _tag: "shown",
        answers: [...others, ...mine, ...(move.timer ? [id("timer:r-1")] : [])],
        value: move.value,
      });
    } else {
      const settled = moves.flatMap((one) =>
        one.kind === "sent" && !waiting.includes(one.press) ? [one.press.id] : [],
      );
      const pool =
        move.target === "waiting"
          ? waiting.map((press) => press.id)
          : move.target === "settled"
            ? settled
            : [];
      const named = pool[move.index % Math.max(pool.length, 1)] ?? id(`o-${move.index}`);

      hear({ _tag: "refused", answers: named, error: move.error });
    }
  }

  return moves;
};
