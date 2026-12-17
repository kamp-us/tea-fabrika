// X1: the one place an exit reason is made, a pure function over how a run ended and whether a terminate asked it to stop. It runs in memory on
// every pull request, over every kind of end the plan names.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Cause, Effect, Exit, Schema } from "effect";

import { classifyExit } from "./internal/exit.ts";
import { pick } from "./laws/support.test-support.ts";

/** Text no reason may hold: every drawn error's message holds it. */
const MARKER = "marker-of-the-message";

/** A drawn class name, as a class is named: a capital, then letters and digits. */
const className = Arbitrary.all({
  first: pick([..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"]),
  rest: Arbitrary.array(pick([..."abcdefghijklmnopqrstuvwxyz0123456789"]), { maxLength: 10 }),
}).pipe(Arbitrary.map(({ first, rest }) => `${first}${rest.join("")}`));

/** An `Error` subclass named `name`, made with a message that holds the marker. */
const thrownOf = (name: string, extra: string): Error => {
  const Made = class extends Error {};

  Object.defineProperty(Made.prototype, "name", { value: name });

  return new Made(`${MARKER} ${extra}`);
};

/** A thrown value that is no `Error`, by its kind. */
const OTHERS = {
  string: () => `${MARKER} as text`,
  number: () => 42,
  object: () => ({ message: MARKER }),
} as const;

/** The typed error a run can fail with: a schema-made tagged error, named by its tag. */
class Typed extends Schema.TaggedError<Typed, { readonly brand: unique symbol }>()("Typed", {
  message: Schema.String,
}) {}

/** How a run ended (plan (g)). */
const KINDS = [
  "success",
  "dieError",
  "dieOther",
  "fail",
  "interrupt",
  "dieAndInterrupt",
  "failAndDie",
] as const;

type Kind = (typeof KINDS)[number];

/** The run's end of `kind`, and the reason the plan's table gives it. */
const drawExit = (
  kind: Kind,
  drawn: { readonly name: string; readonly other: keyof typeof OTHERS; readonly extra: string },
  asked: boolean,
): { readonly exit: Exit.Exit<unknown, unknown>; readonly want: unknown } => {
  const error = thrownOf(drawn.name, drawn.extra);

  switch (kind) {
    case "success":
      return { exit: Exit.void, want: { _tag: asked ? "shutdown" : "normal" } };
    case "dieError":
      return { exit: Exit.die(error), want: { _tag: "defect", class: drawn.name } };
    case "dieOther":
      return {
        exit: Exit.die(OTHERS[drawn.other]()),
        want: { _tag: "defect", class: drawn.other },
      };
    case "fail":
      return {
        exit: Exit.fail(new Typed({ message: MARKER })),
        want: { _tag: "defect", class: "Typed" },
      };
    case "interrupt":
      return { exit: Exit.failCause(Cause.interrupt(1)), want: { _tag: "killed" } };
    case "dieAndInterrupt":
      return {
        exit: Exit.failCause(Cause.combine(Cause.interrupt(1), Cause.die(error))),
        want: { _tag: "defect", class: drawn.name },
      };
    case "failAndDie":
      return {
        exit: Exit.failCause(
          Cause.combine(Cause.fail(new Typed({ message: MARKER })), Cause.die(error)),
        ),
        want: { _tag: "defect", class: drawn.name },
      };
  }
};

// X1. Plant: put `String(error)` in `class`, and the marker line is red; map a die beside an interrupt to `killed`, and that kind is red; ignore
// `asked`, and the success kind is red.
it.effect.prop(
  "X1 property: the exit reason follows the plan's table for every end: a run that ended well is `shutdown` when a terminate asked and `normal` when not; a die anywhere, beside an interrupt or a typed error too, is `defect` with the first die's class; a typed error alone is `defect` with its class; interrupts alone are `killed`; and no reason's JSON holds the message",
  {
    kind: pick(KINDS),
    name: className,
    other: pick(["string", "number", "object"] as const),
    extra: Arbitrary.schema(Schema.String.check(Schema.isMaxLength(20))),
    asked: pick([true, false]),
  },
  ({ kind, name, other, extra, asked }) =>
    Effect.sync(() => {
      const { exit, want } = drawExit(kind, { name, other, extra }, asked);
      const reason = classifyExit(exit, asked);

      expect(reason, `${kind}, asked ${asked}`).toEqual(want);
      expect(JSON.stringify(reason).includes(MARKER), "no reason holds the message").toBe(false);
    }),
  { arbitrary: { runs: 200, seed: 213801 } },
);
