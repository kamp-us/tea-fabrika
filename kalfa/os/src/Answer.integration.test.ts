import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Effect, Stream } from "effect";

import { answers, asks } from "./Answer.test-support.ts";
import { disk, fileOf, seed } from "./node.test-support.ts";
import { saves, stream } from "./ScriptOrder.test-support.ts";
import { read } from "./Send.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

it.effect.prop(
  "Q9 an answer saved on SQLite just before the host stops goes in once when it opens again, and what waited follows it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* answers(draw, {
        files: {
          land: asks.replace(
            "@checks: changes -> changed",
            "@checks: changes -> @builder.fix { notes: notes }",
          ),
        },
      });
      const { to, calls } = f;
      const fix = '@t7 fix --notes "rename the flag"';
      yield* f.report(to, 1, "failed", "c4");
      yield* f.report(to, 1, "changes", "c4", "late");
      yield* f.quiet;
      yield* f.close;
      const file = yield* fileOf;
      // Rows get new positions in the file. The host indexes the steps again from them when it opens.
      yield* seed(file, {
        ...f.ledger,
        streams: (prefix) => Stream.filter(f.ledger.streams(prefix), (s) => s !== "os/children"),
      });
      /** The same person at the file itself, while no host runs its jobs. */
      const beside = <A, E, R>(
        use: (ada: typeof f.ada, rows: ReturnType<typeof read>) => Effect.Effect<A, E, R>,
      ) =>
        Effect.gen(function* () {
          const ledger = yield* disk(file);
          return yield* use(yield* f.as([f.host], ledger), read(ledger, "os/question-answers"));
        }).pipe(Effect.scoped);
      const asked = yield* beside((ada, rows) =>
        Effect.gen(function* () {
          // This message comes before the answer, and nobody saved it as one.
          const early = { _tag: "fix", data: { notes: "early" } };
          expect((yield* ada.submit(to, "early", early))._tag).toBe("accepted");
          const asked = yield* ada.question(fix);
          expect(asked.details).toContain("Then builder also gets 1 held message: checks changes.");
          expect((yield* ada.answer(fix, asked.id))._tag).toBe("accepted");
          expect(yield* rows).toHaveLength(1);
          return asked;
        }),
      );
      expect(calls).toEqual([]);
      for (let opens = 0; opens < 2; opens++) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* f.runs(yield* disk(file));
            yield* f.settle(
              Effect.sync(() => calls.length),
              (n) => n >= 2,
              "both messages",
            );
            for (let i = 0; i < 5; i++) yield* f.tick;
          }),
        );
        expect(calls).toEqual(["rename the flag", "late"]);
      }
      yield* beside((ada, rows) =>
        Effect.gen(function* () {
          expect(yield* ada.answer(fix, asked.id)).toMatchObject({
            fault: { explanation: f.owner + " answered @t7 fix for c4. Your notes weren't sent." },
          });
          expect(yield* rows).toHaveLength(1);
        }),
      );
      const ledger = yield* disk(file);
      const last = saves(yield* read(ledger, stream(to))).at(-1)?.state;
      expect(last).toMatchObject({ questions: [] });
      expect(last).not.toHaveProperty("held");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);
