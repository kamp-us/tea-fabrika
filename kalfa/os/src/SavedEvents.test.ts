import { expect, it } from "@effect/vitest";
import { type Entry, Position, type Transaction } from "@kalfa/ledger";
import { Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Arbitrary, Effect, Option, Schema } from "effect";
import { TestClock } from "effect/testing";

import { delivery } from "./node.test-support.ts";
import { savedEvents } from "./SavedEvents.ts";
import {
  Act,
  message,
  send,
  setup,
  stream,
  success,
  unapplied,
} from "./ScriptOrder.test-support.ts";
import { read } from "./Send.test-support.ts";
import { still } from "./Still.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

/** A deferred use that a step asked for, with the token its answer names. */
const readRequest = Schema.decodeUnknownOption(
  Schema.Struct({
    record: Schema.Struct({
      msg: Schema.Struct({
        _tag: Schema.Literal("requested"),
        id: Schema.String,
        token: Schema.Struct({ tool: Schema.String, id: Schema.String }),
      }),
    }),
  }),
);
const result = { _tag: "success", value: null };
/** The same rows, where the step with this id began from a state its process never had. Its command still matches its answer. */
const strange = (rows: readonly Entry[], step: string): readonly Entry[] =>
  rows.map((row) => ({
    ...row,
    body: JSON.parse(JSON.stringify(row.body), (_, value) =>
      value?._tag === "step" && value.id === step ? { ...value, states: { lost: 1 } } : value,
    ),
  }));

// Plants: leave out the second read; let it pass an answer that holds an event; trust it for a process that is over; or look for an open
// answer only after the last row that applies something.
for (const act of [undefined, ...Act.literals])
  it.effect.prop(
    `the saved events of a process are those of its publications, for every part of its journal and every bound, while it lives and once it is over (${act ?? "words alone"})`,
    {
      ...draws,
      // How many events each step says. The first two are a loud step and a quiet one, in either order. The length
      // of the journal is what this law costs, so a journal with acts has no other steps.
      more: Arbitrary.schema(
        Schema.Array(Schema.Literals([0, 1, 2])).check(Schema.isMaxLength(act ? 0 : 2)),
      ),
      // The quiet step does the act. It saves messages that are applied after the step's answer is saved. The loud one can do it too.
      both: Arbitrary.schema(Schema.Boolean),
    },
    ({ more, both, ...draw }) =>
      Effect.gen(function* () {
        const f = yield* setup(draw, [send]);
        const counts = [...(draw.order ? [1, 0] : [0, 1]), ...more];
        const steps = new Map<string, ReturnType<typeof message>>();
        const doing = (count: number, i: number) => (act && i < 2 && (both || !count) ? [act] : []);
        for (const [i, count] of counts.entries()) {
          const [key, head, acts] = ["step" + i, "c" + (draw.word + i), doing(count, i)] as const;
          steps.set(key, message("report", head, count, acts));
          yield* f.publish(0, key, head, count, "report", acts);
        }
        const child = f.children[0]!;
        const journal = stream(child);
        const { version, program } = f.plan.children[0]!;
        const { name } = Program.binding(program);
        // The timers fire, and every deferred use gets its answer. Each starts a step of its own.
        yield* TestClock.adjust("1 second");
        yield* still;
        for (const { body } of yield* read(f.ledger, journal))
          for (const { record } of Option.toArray(readRequest(body))) {
            const { id, token } = record.msg;
            const asked = yield* f.p
              .bind(name, version, delivery(id), steps.get(id)!)
              .pipe(Effect.provideService(ProcessLedger.Recipient, child.id));
            const reply = { _tag: "@later", data: { _tag: "tool_answer", token, result } };
            expect(yield* f.run(asked.answer("answer:" + token.id, reply))).toBe(true);
          }
        yield* still;
        const source = { name: child.name, id: child.id, owner: f.to.id, version, program };
        const seen = { none: 0, quiet: 0, some: 0, behind: 0 };
        const compare = Effect.fnUntraced(function* (rows: readonly Entry[], what: string) {
          const places = rows.map(({ position }) => position);
          const bounds = [undefined, ...places, Position.make(places.at(-1)! + 1)];
          for (let cut = 1; cut <= rows.length; cut++) {
            const part = rows.slice(0, cut);
            const last = part.at(-1)!;
            const open = unapplied(part).flatMap(({ body, position }) =>
              Schema.is(success)(body) ? [{ position, ...body.record.msg.value }] : [],
            );
            // The engine applies in the order it saved, and saves no step's answer while the one before it is open.
            expect(open.length).toBeLessThanOrEqual(1);
            const quiet = open.length > 0 && !open[0]!.events?.length;
            if (quiet && last.position > open[0]!.position) seen.behind++;
            const answers = yield* f.ledger.transaction((tx) => {
              const held: Pick<Transaction, "read"> = {
                read: (name, after, options) =>
                  name === journal
                    ? {
                        entries: part.filter(({ revision }) => revision > after),
                        next: Option.none(),
                      }
                    : tx.read(name, after, options),
              };
              return bounds.map((before) => ({
                before,
                saved: savedEvents(held, source, before),
                shown: ProcessLedger.publications({ ...tx, ...held }, source, before),
              }));
            });
            for (const { before, ...both } of answers) {
              const shown = Option.map(yield* both.shown, ({ events }) => events);
              expect(yield* both.saved, `${what}, ${cut} rows, before ${before}`).toEqual(shown);
              if (Option.isNone(shown)) seen.none++;
              else if (quiet) seen.quiet++;
              else seen.some++;
            }
          }
        });
        const rows = yield* read(f.ledger, journal);
        const own = counts.flatMap(doing).filter((one) => one !== "tool");
        expect(
          rows.flatMap(({ body }) =>
            Schema.is(success)(body) && !steps.has(body.record.msg.cmd.id) ? [body] : [],
          ),
        ).toHaveLength(own.length);
        yield* compare(rows, "alive");
        const { behind, ...answers } = seen;
        expect(Math.min(...Object.values(answers))).toBeGreaterThan(0);
        expect(behind > 0).toBe(act !== undefined);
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
