import { expect, it } from "@effect/vitest";
import { Ledger, StorageFailed } from "@kalfa/ledger";
import { Program, State, Tool } from "@kalfa/program";
import { Effect, Exit, Redacted, Schema, Stream } from "effect";

import { inputs, rows, runs, services, setup } from "./Program.test-support.ts";

// Fail only the receipt. The child already exists, and Program can replay the same key.
const outage = new StorageFailed({ cause: Redacted.make("receipt") });
const broken = (book: Ledger["Service"]) => {
  let writes = 0;
  return Ledger.of({
    ...book,
    transaction: (step) => (++writes === 2 ? Effect.fail(outage) : book.transaction(step)),
  });
};

const trigger = Schema.TaggedStruct("trigger", {});
const status = State.make("status", { schema: Schema.String, defaultValue: () => "fresh" });

for (const [branch, title] of [
  ["names", "a different tool for each outcome"],
  ["parameters", "one tool with different arguments"],
  ["deferred", "a deferred handoff"],
] as const) {
  it.effect.prop(
    "H3 only the recovered summon can report its outcome through " + title,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const { book, request, summonInStep } = yield* setup(draw);
        const seen: string[] = [];
        const effects: string[] = [];
        const answers: string[] = [];
        const report = (name: string) =>
          Tool.make(name, {
            parameters: Schema.String,
            success: Schema.String,
            execute: (value, key) =>
              Effect.sync(() => {
                effects.push([name, value, key].join("/"));
                return value;
              }),
          });
        const notify = Tool.deferred("notify", {
          parameters: Schema.String,
          execute: (value, key) =>
            Effect.sync(() => {
              effects.push(["notify", value, key].join("/"));
            }),
        });
        const host = Program.make("host").pipe(
          Program.inputs(Schema.Union([trigger, notify.answer]), function* (event) {
            if (event._tag !== "trigger") return;
            expect(yield* status).toBe("fresh");
            const result = yield* Effect.result(summonInStep(request));
            const outcome = result._tag === "Success" ? "started" : "failed";
            seen.push(outcome);
            yield* status.set(outcome);
            if (branch === "deferred") {
              yield* notify(outcome);
              return;
            }
            const record = report(branch === "names" ? "report-" + outcome : "report");
            answers.push(yield* record(outcome));
            if (outcome === "failed") return yield* Effect.die("cut after reporting");
          }),
        );
        const delivery = Program.DeliveryId.make("line" + draw.n);
        const send = host()(Stream.make(Program.deliver(trigger.make({}), { id: delivery }))).pipe(
          Stream.runDrain,
          Effect.provideService(Ledger, broken(book)),
        );
        expect(Exit.isFailure(yield* Effect.exit(send))).toBe(true);
        expect(seen).toEqual([]);
        expect(effects).toEqual([]);
        expect(answers).toEqual([]);
        expect(yield* rows("agents/summons")).toHaveLength(0);
        yield* host()(Stream.empty).pipe(Stream.runDrain);
        expect(seen).toEqual(["started"]);
        const name =
          branch === "names" ? "report-started" : branch === "deferred" ? "notify" : "report";
        expect(effects).toEqual([name + "/started/tool-2:" + delivery]);
        expect(answers).toEqual(branch === "deferred" ? [] : ["started"]);
        expect(yield* rows("agents/summons")).toHaveLength(1);
      }).pipe(Effect.provide(services)),
    runs,
  );
}
