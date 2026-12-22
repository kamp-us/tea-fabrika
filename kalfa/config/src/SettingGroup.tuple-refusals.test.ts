// Ticket 3044 (.kalfa/quests/tuple-refusals-PLAN.md).
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect, Exit, Schema } from "effect";

import { Setting, SettingGroup } from "./index.ts";
import { filePlace, Reach, startOn } from "./SettingGroup.edit.test-support.ts";

const check = { arbitrary: { runs: runsFor({ fast: 25, full: 100 }), size: 100 } };

const Word = Schema.String.check(Schema.isPattern(/^[a-z]{2,6}$/u));

const TupleDraw = Schema.Struct({
  app: Word,
  table: Word,
  key: Word,
  padding: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 })),
});

type TupleDraw = typeof TupleDraw.Type;

const tupleSetting = <C extends Schema.Codec<any, unknown>>(
  draw: TupleDraw,
  schema: Setting.PlainSchema<C>,
): Setting.Any =>
  Setting.make(`${draw.table}.${draw.key}`, schema).pipe(Setting.withDescription("A setting."));

const numbers = (count: number) => `[${Array.from({ length: count }, (_, n) => n + 1).join(", ")}]`;

const atLeast = (count: number) =>
  `a valid value. Expected a value with a length of at least ${count}.`;

// ---------------------------------------------------------------------------------------------
// RF12 and RF13, tuple length refusals name the bound declared by the tuple
// ---------------------------------------------------------------------------------------------

interface TupleCase<Id extends string> {
  readonly id: Id;
  readonly setting: Setting.Any;
  readonly raw: string;
  readonly tail: string;
  readonly accepted?: ReadonlyArray<string>;
}

const checkTupleCases = Effect.fnUntraced(function* <Id extends string>(
  draw: TupleDraw,
  ids: ReadonlyArray<Id>,
  cases: ReadonlyArray<TupleCase<Id>>,
) {
  const reach = new Reach<Id>(ids);

  const { app, table, key, padding } = draw;
  const name = `${table}.${key}`;
  const repoName = `.${app}/${app}.toml`;
  const keyLine = padding + 2;

  for (const one of cases) {
    const settings = [one.setting];
    const group = SettingGroup.make(app, ...settings);
    const start = (raw: string) =>
      startOn(group, app, { repo: `${"# note\n".repeat(padding)}[${table}]\n${key} = ${raw}\n` });
    const exit = yield* start(one.raw);
    const label = `(${one.id})`;

    if (Exit.isSuccess(exit)) {
      return expect.fail(`${label} the start should fail`);
    }

    expect(exit.cause.reasons, `${label} one failure and no defect`).toHaveLength(1);
    const first = exit.cause.reasons[0];

    if (first?._tag !== "Fail" || !Schema.is(SettingGroup.SettingsError)(first.error)) {
      return expect.fail(`${label} the start should fail with a SettingsError`);
    }

    const found = first.error;
    expect(found.reason, `${label} the reason`).toBe("invalid");
    expect(found.place, `${label} the place is the repo file at the key's line`).toEqual(
      filePlace("repo", repoName, keyLine),
    );
    expect(found.message, `${label} the message`).toBe(
      `${repoName}, line ${keyLine}: ${name} is not ${one.tail}\n  ${app} did not start.`,
    );

    for (const raw of one.accepted ?? []) {
      const accepted = yield* start(raw);

      expect(accepted._tag, `${label} a complete tuple starts: ${raw}`).toBe("Success");
    }
    reach.mark(one.id);
  }

  reach.done();
});

const atMost = (count: number) =>
  `a valid value. Expected a value with a length of at most ${count}.`;

// Ticket 3044 (.kalfa/quests/tuple-refusals-PLAN.md). Count every fixed position, including optional ones, but keep
// the first issue's own sentence if it is about an item rather than the tuple length.
it.effect.prop(
  "RF12 a tuple with extra items gives its upper bound",
  {
    draw: TupleDraw,
    max: Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 4 })),
    extra: Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 3 })),
    inner: Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 4 })),
  },
  ({ draw, max, extra, inner }) => {
    const optional = [Schema.Finite, Schema.optionalKey(Schema.Finite)];

    return checkTupleCases(
      draw,
      ["x0", "x1", "x2", "x3", "x4", "x5"],
      [
        { id: "x0", setting: tupleSetting(draw, Schema.Tuple([])), raw: "[1]", tail: atMost(0) },
        {
          id: "x1",
          setting: tupleSetting(
            draw,
            Schema.Tuple(Array.from({ length: max }, () => Schema.Finite)),
          ),
          raw: JSON.stringify([
            ...Array.from({ length: max }, (_, n) => n + 1),
            ...Array.from({ length: extra }, () => "sample"),
          ]),
          tail: atMost(max),
        },
        {
          id: "x2",
          setting: tupleSetting(draw, Schema.Tuple(optional)),
          raw: "[1, 2, 3]",
          tail: atMost(2),
          accepted: ["[1, 2]"],
        },
        {
          id: "x3",
          setting: tupleSetting(draw, Schema.Array(Schema.Struct({ alpha: Schema.Finite }))),
          raw: "[{ alpha = 1, beta = 2 }]",
          tail: "a valid value. Expected a table with no other keys.",
        },
        {
          id: "x4",
          setting: tupleSetting(draw, Schema.Tuple([Schema.Finite])),
          raw: '["sample", 2]',
          tail: "a valid value. Expected number.",
        },
        {
          id: "x5",
          setting: tupleSetting(
            draw,
            Schema.Array(Schema.Tuple(Array.from({ length: inner }, () => Schema.Finite))),
          ),
          raw: `[${numbers(inner + 1)}]`,
          tail: atMost(inner),
        },
      ],
    );
  },
  check,
);

it.effect.prop(
  "RF13 a tuple too short counts the required items after its rest",
  {
    draw: TupleDraw,
    head: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 })),
    tail: Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 4 })),
  },
  ({ draw, head, tail }) => {
    const full = Array.from({ length: head + tail }, (_, n) => n + 1);

    return checkTupleCases(
      draw,
      ["t1", "t2"],
      [
        {
          id: "t1",
          setting: tupleSetting(
            draw,
            Schema.TupleWithRest(Schema.Tuple([]), [Schema.String, Schema.Finite]),
          ),
          raw: "[]",
          tail: atLeast(1),
        },
        {
          id: "t2",
          setting: tupleSetting(
            draw,
            Schema.TupleWithRest(Schema.Tuple(Array.from({ length: head }, () => Schema.Finite)), [
              Schema.String,
              ...Array.from({ length: tail }, () => Schema.Finite),
            ]),
          ),
          raw: numbers(head + tail - 2),
          tail: atLeast(head + tail),
          accepted: [
            JSON.stringify(full),
            JSON.stringify([...full.slice(0, head), "sample", "paper", ...full.slice(head)]),
          ],
        },
      ],
    );
  },
  check,
);
