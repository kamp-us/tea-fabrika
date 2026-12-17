// Ticket 2853, fabrika/: a step's phase has one source. A real runner, mailbox, checkpoint and in-memory
// SQLite (the world of RunnerWorld.test-support.ts, with the door's append on), and the trusted step
// hook watching every supervised step. Saved letters are seeded and accepted before the open, so the
// open's catch-up folds them; new letters go through `runner.msg`, which steps a new letter fresh and,
// once the inbox holds it, folds it as accepted (`Runner.ts`, the catch-up after the append).
// Ticket 2929 adds L1: a saved letter's fold that answers `refused`, as a worker's program may, fails
// the open with the saved letter's crash word, not the fresh step's.
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import { Effect, Result, Schema } from "effect";
import * as Arr from "effect/Array";

import { LedgerError } from "../ledger/Ledger.ts";
import { Activity } from "../processes/Process.ts";
import { ProgramDown } from "./Program.ts";
import { delivery, letterId, OWNER, world } from "./RunnerWorld.test-support.ts";
import type { Before } from "./StepFault.ts";

/** A body of 0 to 64 characters. */
const Body = Schema.String.check(Schema.isMaxLength(64));

/** Generator (a): 1 to 6 saved letters. Generator (b): 0 to 6 new letters. */
const letters = {
  saved: Schema.Array(Body).check(Schema.isMinLength(1), Schema.isMaxLength(6)),
  fresh: Schema.Array(Body).check(Schema.isMaxLength(6)),
};

const Classes = { TypeError, RangeError, URIError } as const;

/** Generator (c): where the hook dies, by side and index, and with which error class. */
const death = Schema.Struct({
  side: Schema.Literals(["nowhere", "saved", "fresh"]),
  index: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 })),
  error: Schema.Literals(["TypeError", "RangeError", "URIError"]),
});

const options = {
  arbitrary: { seed: 119120, runs: runsFor({ fast: 5, full: 30 }), concurrency: 1 },
  timeout: 120_000,
};

/** The state a process ends in after a crash in `phase` that captured `error`. */
const ended = (phase: "step" | "saved_letter", error: string) =>
  expect.objectContaining({ _tag: "ended", reason: { _tag: "crashed", phase, error } });

type Seen = { readonly letter: string; readonly phase: Before["phase"] };

/** The saved and new letters' ids: saved first, then new, each numbered once. */
const ids = (saved: ReadonlyArray<string>, fresh: ReadonlyArray<string>) => ({
  saved: Arr.map(saved, (_, i) => letterId(i + 1)),
  fresh: Arr.map(fresh, (_, i) => letterId(saved.length + i + 1)),
});

it.effect.prop(
  "T2853 L4: the step hook sees every saved letter with phase saved, then each new letter with phase fresh and, once accepted, saved, in order, one call per step",
  letters,
  ({ saved, fresh }) =>
    Effect.gen(function* () {
      const seen: Array<Seen> = [];
      const w = yield* world({
        append: "send",
        before: (input) =>
          Effect.sync(() => seen.push({ letter: input.letter, phase: input.phase })),
      });
      const id = ids(saved, fresh);
      const placed = yield* Effect.forEach(saved, (b, i) =>
        w.seed(delivery(letterId(i + 1), i + 1, b, OWNER)),
      );
      const runner = yield* w.open(placed);

      for (const [i, b] of fresh.entries()) {
        const n = saved.length + i + 1;
        const answer = yield* runner.msg(delivery(letterId(n), n, b, OWNER));
        expect(answer._tag, `new letter ${n} is accepted`).toBe("accepted");
      }

      expect(seen).toEqual([
        ...Arr.map(id.saved, (letter) => ({ letter, phase: "saved" })),
        ...Arr.flatMap(id.fresh, (letter) => [
          { letter, phase: "fresh" },
          { letter, phase: "saved" },
        ]),
      ]);
    }),
  options,
);

it.effect.prop(
  "T2853 L5: a hook that dies on a new letter fails runner.msg with ProgramDown step and its class; on a saved letter it fails the open with ProgramDown saved_letter, and the letter stays in the inbox; the process ends with that phase and class",
  { ...letters, death },
  ({ saved, fresh, death }) =>
    Effect.gen(function* () {
      const id = ids(saved, fresh);
      const side = death.side === "fresh" && fresh.length === 0 ? "nowhere" : death.side;
      const target =
        side === "saved"
          ? id.saved[death.index % saved.length]
          : side === "fresh"
            ? id.fresh[death.index % fresh.length]
            : undefined;
      const w = yield* world({
        append: "send",
        before: (input) =>
          input.letter === target ? Effect.die(new Classes[death.error]("planted")) : Effect.void,
      });
      const placed = yield* Effect.forEach(saved, (b, i) =>
        w.seed(delivery(letterId(i + 1), i + 1, b, OWNER)),
      );

      if (side === "saved") {
        const down = yield* Effect.flip(w.open(placed));
        expect(Schema.is(ProgramDown)(down), "the open fails with ProgramDown").toBe(true);
        expect(down).toMatchObject({ reason: "saved_letter" });
        expect(Schema.is(ProgramDown)(down) && down.errorClass).toBe(death.error);
        expect(yield* w.inbox, "every saved letter is still in the inbox").toEqual(id.saved);
        expect(yield* w.state, "the process ends for its saved letter").toEqual(
          ended("saved_letter", death.error),
        );

        return;
      }

      const runner = yield* w.open(placed);

      for (const [i, b] of fresh.entries()) {
        const n = saved.length + i + 1;
        const answer = yield* Effect.result(runner.msg(delivery(letterId(n), n, b, OWNER)));

        if (letterId(n) !== target) {
          expect(answer, `new letter ${n} is accepted`).toMatchObject({
            _tag: "Success",
            success: { _tag: "accepted" },
          });
          continue;
        }

        expect(answer._tag, `new letter ${n} fails`).toBe("Failure");
        const down = answer._tag === "Failure" ? answer.failure : undefined;
        expect(Schema.is(ProgramDown)(down), "runner.msg fails with ProgramDown").toBe(true);
        expect(down).toMatchObject({ reason: "step" });
        expect(Schema.is(ProgramDown)(down) && down.errorClass).toBe(death.error);
        expect(yield* w.state, "the process ends for its new letter").toEqual(
          ended("step", death.error),
        );

        return;
      }

      expect(side, "no hook died, so every letter was accepted").toBe("nowhere");
    }),
  options,
);

it.effect.prop(
  "T2929 L1: a saved letter whose fold answers refused fails the open with ProgramDown saved_letter, never step",
  {
    saved: letters.saved,
    index: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 })),
  },
  ({ saved, index }) =>
    Effect.gen(function* () {
      const w = yield* world({ refuseFold: index % saved.length });
      const placed = yield* Effect.forEach(saved, (b, i) =>
        w.seed(delivery(letterId(i + 1), i + 1, b, OWNER)),
      );
      const down = yield* Effect.flip(w.open(placed));

      expect(Schema.is(ProgramDown)(down), "the open fails with ProgramDown").toBe(true);
      expect(down).toMatchObject({ reason: "saved_letter" });
    }),
  options,
);

it.effect(
  "scenario: T3033 L1: a failed stepping activity write leaves the saved journal idle when msg fails",
  () =>
    Effect.gen(function* () {
      const decodeStepping = Schema.decodeUnknownResult(
        Schema.fromJsonString(Activity.cases.stepping),
      );
      let armed = false;
      let hits = 0;
      const w = yield* world({
        append: "send",
        wrap: (sql) => ({
          ...sql,
          exec: (query, ...params) => {
            if (
              armed &&
              query.startsWith("INSERT INTO process_activity (") &&
              Result.isSuccess(decodeStepping(params[1]))
            ) {
              armed = false;
              hits++;
              throw new Error("SQLITE_IOERR");
            }

            return sql.exec(query, ...params);
          },
        }),
      });
      const runner = yield* w.open([]);
      armed = true;

      const failed = yield* Effect.flip(runner.msg(delivery(letterId(1), 1, "first", OWNER)));
      const journal = yield* w.savedJournal;

      expect(hits, "the stepping activity write failed once").toBe(1);
      expect(failed).toBeInstanceOf(LedgerError);
      expect(failed).toMatchObject({ reason: "storage" });
      expect(journal, "saved journal at the failed return").toBe("idle");
    }),
);
