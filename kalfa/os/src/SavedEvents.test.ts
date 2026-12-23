import { expect, it } from "@effect/vitest";
import { type Entry, Position, type Transaction } from "@kalfa/ledger";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Arbitrary, Effect, Option, Schema } from "effect";

import { savedEvents } from "./SavedEvents.ts";
import { send, setup, stream, success } from "./ScriptOrder.test-support.ts";
import { read } from "./Send.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

/** The same rows, where the step with this id began from a state its process never had. Its command still matches its answer. */
const strange = (rows: readonly Entry[], step: string): readonly Entry[] =>
  rows.map((row) => ({
    ...row,
    body: JSON.parse(JSON.stringify(row.body), (_, value) =>
      value?._tag === "step" && value.id === step ? { ...value, states: { lost: 1 } } : value,
    ),
  }));

// Plants: leave out the second read; let it pass an answer that holds an event; or trust it for a process that is over.
it.effect.prop(
  "the saved events of a process are those of its publications, for every part of its journal and every bound, while it lives and once it is over",
  {
    ...draws,
    // How many events each step says. The first two are a loud step and a quiet one, in either order.
    more: Arbitrary.schema(Schema.Array(Schema.Literals([0, 1, 2])).check(Schema.isMaxLength(2))),
  },
  ({ more, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* setup(draw, [send]);
      const counts = [...(draw.order ? [1, 0] : [0, 1]), ...more];
      for (const [i, count] of counts.entries())
        yield* f.publish(0, "step" + i, "c" + (draw.word + i), count);
      const child = f.children[0]!;
      const journal = stream(child);
      const { version, program } = f.plan.children[0]!;
      const source = { name: child.name, id: child.id, owner: f.to.id, version, program };
      const seen = { none: 0, quiet: 0, some: 0 };
      const compare = Effect.fnUntraced(function* (rows: readonly Entry[], what: string) {
        const places = rows.map(({ position }) => position);
        const bounds = [undefined, ...places, Position.make(places.at(-1)! + 1)];
        for (let cut = 1; cut <= rows.length; cut++) {
          const part = rows.slice(0, cut);
          const last = part.at(-1)!;
          const open = Schema.is(success)(last.body) ? last.body.record.msg.value : undefined;
          for (const before of bounds) {
            const both = yield* f.ledger.transaction((tx) => {
              const held: Pick<Transaction, "read"> = {
                read: (name, after, options) =>
                  name === journal
                    ? {
                        entries: part.filter(({ revision }) => revision > after),
                        next: Option.none(),
                      }
                    : tx.read(name, after, options),
              };
              return {
                saved: savedEvents(held, source, before),
                shown: ProcessLedger.publications({ ...tx, ...held }, source, before),
              };
            });
            const shown = Option.map(yield* both.shown, ({ events }) => events);
            expect(yield* both.saved, `${what}, ${cut} rows, before ${before}`).toEqual(shown);
            if (Option.isNone(shown)) seen.none++;
            else if (open && !open.events?.length) seen.quiet++;
            else seen.some++;
          }
        }
      });
      const rows = yield* read(f.ledger, journal);
      yield* compare(rows, "alive");
      expect(Math.min(seen.none, seen.quiet, seen.some)).toBeGreaterThan(0);
      // The script ends, and its steps with it.
      yield* f.publish(1, "stop", "c", 1, "cancel");
      yield* f.submit("hears-it");
      yield* Effect.repeat(read(f.ledger, ProcessLedger.streamOf(child.name)), {
        until: (facts) => facts.some(({ type }) => type === "released"),
      });
      const whole = yield* read(f.ledger, journal);
      yield* compare(whole, "over");
      const { none } = seen;
      yield* compare(
        strange(whole, "step" + counts.indexOf(0)),
        "over, with an answer that does not fit",
      );
      expect(seen.none).toBeGreaterThan(none);
    }).pipe(Effect.scoped),
  depth,
);
